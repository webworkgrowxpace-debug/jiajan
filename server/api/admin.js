import express from 'express'
import { isValidPincode } from '../../src/lib/shipping.js'
import { cut, text, whole } from '../common.js'
import { allProducts, forgetProducts, shippingSettings } from '../catalog.js'
import { query, transaction, value } from '../db.js'
import { Reply, stop } from '../http.js'
import { isEmailConfigured } from '../mailer.js'
import {
  STATUSES, alertOwner, askForReview, catchUp, orderById, orderFromRow, orderOut, readyToPickup, reviewWaUrl, setStatus,
} from '../orders.js'
import { currentUser } from '../session.js'
import { whatsAppUsage } from '../limits.js'
import { settings } from '../settings.js'
import { IMAGE_TYPES, forgetUploads, imageType, uploadName, uploadUrl } from '../uploads.js'
import { isWhatsAppConfigured } from '../whatsapp.js'

export async function onlyAdmin(req, res, next) {
  const user = await currentUser(req)
  if (user?.role !== 'admin') stop(403, 'Admin access required.')
  next()
}

/** A photo travels inside the JSON, so only the admin page takes such a large body. */
export const adminBody = express.json({ limit: '9mb' })

const PAGE = 100

/** Orders for the admin table, 100 at a time, newest first. The counts are always over all orders. */
async function listOrders(asked) {
  const where = ['1 = 1']
  const params = []
  const search = text(asked.q)
  const before = whole(asked.before)
  if (STATUSES.includes(asked.status)) {
    where.push('status = ?')
    params.push(asked.status)
  }
  if (search) {
    const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`
    const columns = ['order_number', 'customer_name', 'phone', 'pin', 'awb_code']
    where.push(`(${columns.map((column) => `${column} LIKE ?`).join(' OR ')})`)
    params.push(...columns.map(() => like))
  }
  if (before > 0) {
    where.push('id < ?')
    params.push(before)
  }
  const [rows, counts, revenue] = await Promise.all([
    query(`SELECT * FROM orders WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT ${PAGE + 1}`, params),
    query('SELECT status, COUNT(*) AS n FROM orders GROUP BY status'),
    value("SELECT COALESCE(SUM(COALESCE(grand_total, subtotal)), 0) FROM orders WHERE status <> 'cancelled' AND payment_status IN ('paid', 'cod_confirmed')"),
  ])
  return {
    orders: rows.slice(0, PAGE).map((r) => orderOut(orderFromRow(r), true)),
    moreOrders: rows.length > PAGE,
    orderStats: {
      total: counts.reduce((sum, c) => sum + c.n, 0),
      byStatus: Object.fromEntries(counts.map((c) => [c.status, c.n])),
      revenue: Number(revenue),
    },
  }
}

export async function getAdmin(req) {
  const orders = await listOrders(req.query)
  if (req.query.view === 'orders') return orders
  forgetProducts()
  const [products, rules] = await Promise.all([allProducts(), shippingSettings()])
  catchUp({ now: true })
  return {
    ...orders,
    products,
    shippingSettings: rules,
    integrations: {
      razorpay: Boolean(settings.RAZORPAY_KEY_ID && settings.RAZORPAY_KEY_SECRET),
      shiprocket: Boolean(settings.SHIPROCKET_EMAIL && settings.SHIPROCKET_PASSWORD),
      whatsapp: isWhatsAppConfigured(settings),
      whatsappTemplate: Boolean(settings.WHATSAPP_ORDER_TEMPLATE),
      whatsappUsage: await whatsAppUsage(),
      ownerWhatsApp: settings.OWNER_WHATSAPP_NUMBER || '917558888422',
      email: isEmailConfigured(settings),
    },
  }
}

export async function postAdmin(req) {
  const action = Object.hasOwn(ACTIONS, text(req.body.action)) ? ACTIONS[req.body.action] : null
  if (!action) stop(400, 'Unknown admin action.')
  try {
    return await action(req.body)
  } catch (err) {
    if (err instanceof Reply) throw err
    console.error('JiaJan admin:', err)
    return stop(500, `Admin operation failed: ${err.message}`)
  } finally {
    forgetProducts()
  }
}

// ---------------------------------------------------------------- what was typed

const slugOf = (raw) => text(raw).toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '')
const lines = (list) => JSON.stringify(Array.isArray(list) ? list.map(text).filter(Boolean) : [])

/** An empty or unreadable price means "price on request", never free. */
function price(raw) {
  const n = text(raw) === '' ? NaN : Math.round(Number(raw))
  return Number.isFinite(n) && n >= 0 ? n : null
}

const size = (raw, otherwise) => Math.min(999, Math.max(0.5, Number(raw) || otherwise))
const grams = (raw, otherwise) => Math.max(1, whole(raw) || otherwise)

const findProduct = async (slug) => (await value('SELECT id FROM products WHERE slug = ?', [slug])) ?? stop(404, 'Product not found.')

const ACTIONS = {
  // ---------------------------------------------------------------- products

  async 'save-variants-bulk'({ variants }) {
    if (!Array.isArray(variants)) stop(400, 'Invalid variants list.')
    await transaction(async (run) => {
      for (const v of variants) {
        await run(
          `UPDATE product_variants SET weight_label = ?, price = ?, weight_grams = ?, length_cm = ?, breadth_cm = ?, height_cm = ?, in_stock = ? WHERE sku = ?`,
          [text(v.weight) || '100 g', price(v.price), grams(v.weightGrams, 150), size(v.length, 10), size(v.breadth, 8), size(v.height, 5), v.inStock ? 1 : 0, text(v.sku)],
        )
      }
    })
    return { ok: true, updated: variants.length }
  },

  async 'save-product'({ product: p }) {
    const slug = slugOf(p?.slug)
    if (!slug) stop(400, 'Product data required.')
    if (!text(p.name)) stop(400, 'Product name is required.')
    const id = await findProduct(slug)
    await transaction(async (run) => {
      await run(
        `UPDATE products SET name = ?, short_name = ?, range_id = ?, type = ?, tagline = ?, about = ?, color = ?, bg_color = ?,
                plants_json = ?, claims_json = ?, details_json = ?, is_active = ? WHERE id = ?`,
        [
          text(p.name), text(p.short) || null, text(p.range) || 'soap', text(p.type) || 'Herbal Bar', text(p.tagline), text(p.about) || null,
          text(p.color) || '#5E3523', text(p.media?.bg) || '#F6EFED', lines(p.plants), lines(p.claims),
          JSON.stringify(Array.isArray(p.details) ? p.details : []), p.isActive ? 1 : 0, id,
        ],
      )
      for (const [i, v] of (Array.isArray(p.variants) ? p.variants : []).entries()) {
        const sku = slugOf(v.sku)
        if (!sku) continue
        await run(
          `INSERT INTO product_variants (sku, product_id, weight_label, price, view_id, weight_grams, length_cm, breadth_cm, height_cm, in_stock, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE weight_label = VALUES(weight_label), price = VALUES(price), view_id = VALUES(view_id), weight_grams = VALUES(weight_grams),
             length_cm = VALUES(length_cm), breadth_cm = VALUES(breadth_cm), height_cm = VALUES(height_cm), in_stock = VALUES(in_stock), sort_order = VALUES(sort_order)`,
          [
            sku, id, text(v.weight) || '100 g', price(v.price), text(v.view) || null, grams(v.shipping?.weightGrams, 150),
            size(v.shipping?.length, 10), size(v.shipping?.breadth, 8), size(v.shipping?.height, 5), v.inStock ? 1 : 0, i + 1,
          ],
        )
      }
    })
    return { ok: true }
  },

  async 'create-product'({ product: p }) {
    const name = text(p?.name)
    if (!name) stop(400, 'Product name is required.')
    const slug = slugOf(p.slug || name).slice(0, 60)
    if (!slug) stop(400, 'Please use English letters or numbers in the product name.')
    const range = text(p.range) || 'soap'
    try {
      await transaction(async (run) => {
        const { insertId } = await run(
          `INSERT INTO products (slug, name, kind, range_id, type, tagline, about, color, bg_color, plants_json, claims_json, details_json, is_active, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', ?, 1, 999)`,
          [
            slug, name, range === 'lips' ? 'tint' : range, range, text(p.type) || 'Herbal Bar', text(p.tagline), text(p.about) || null,
            text(p.color) || '#5E3523', text(p.bgColor) || '#F6EFED', JSON.stringify([['Made', 'Handmade at home']]),
          ],
        )
        await run(
          `INSERT INTO product_variants (sku, product_id, weight_label, price, weight_grams, length_cm, breadth_cm, height_cm, in_stock, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`,
          [`${range}-${slug}`, insertId, text(p.weight) || '100 g', price(p.price), grams(p.weightGrams, 115), size(p.length, 8.5), size(p.breadth, 6.5), size(p.height, 3)],
        )
      })
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') stop(400, 'A product with this name already exists.')
      throw err
    }
    return new Reply(201, { ok: true, slug })
  },

  /** Placed orders keep their own copy of the names and prices, so they do not change. */
  async 'delete-product'({ slug }) {
    const id = await findProduct(slugOf(slug))
    const photos = await transaction(async (run) => {
      const media = await run('SELECT url_960, url_480 FROM product_media WHERE product_id = ?', [id])
      const names = [...new Set(media.flatMap((m) => [uploadName(m.url_960), uploadName(m.url_480)]).filter(Boolean))]
      for (const name of names) await run('DELETE FROM uploads WHERE name = ?', [name])
      await run('DELETE FROM products WHERE id = ?', [id]) // its sizes and photos go with it
      return names
    })
    await forgetUploads(photos)
    return { ok: true }
  },

  async 'delete-size'({ slug, sku }) {
    const id = await findProduct(slugOf(slug))
    const photos = await transaction(async (run) => {
      await run('SELECT id FROM products WHERE id = ? FOR UPDATE', [id]) // two sizes deleted together cannot both be the last but one
      const sizes = await run('SELECT sku, view_id FROM product_variants WHERE product_id = ?', [id])
      const gone = sizes.find((v) => v.sku === text(sku)) ?? stop(404, 'Size not found.')
      if (sizes.length === 1) stop(400, 'This is the only size. Delete the whole product instead.')
      await run('DELETE FROM product_variants WHERE sku = ?', [gone.sku])
      // A photo that shows only this size goes too, unless it is the main photo.
      if (!gone.view_id || sizes.some((v) => v !== gone && v.view_id === gone.view_id)) return []
      const [photo] = await run('SELECT id, url_960 FROM product_media WHERE product_id = ? AND view_id = ? AND is_main = 0', [id, gone.view_id])
      if (!photo) return []
      await run('DELETE FROM product_media WHERE id = ?', [photo.id])
      const name = uploadName(photo.url_960)
      if (name) await run('DELETE FROM uploads WHERE name = ?', [name])
      return name ? [name] : []
    })
    await forgetUploads(photos)
    return { ok: true }
  },

  async 'upload-image-base64'(body) {
    const slug = slugOf(body.slug)
    const view = text(body.viewId || 'front').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40)
    const [, data] = /^data:image\/(?:jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(typeof body.dataUrl === 'string' ? body.dataUrl : '') || []
    const bytes = Buffer.from(data || '', 'base64')
    const mime = imageType(bytes)
    if (!slug || !view || !mime) stop(400, 'Only JPG, PNG, or WebP images are allowed.')
    if (bytes.length > 6 * 1024 * 1024) stop(400, 'Image must be under 6 MB.')
    const productId = await findProduct(slug)

    const name = `jiajan-${slug}-${view}-${Date.now().toString(36)}.${IMAGE_TYPES[mime]}`
    const url = uploadUrl(name)
    const isMain = body.isMain ? 1 : 0
    await transaction(async (run) => {
      const [old] = await run('SELECT url_960 FROM product_media WHERE product_id = ? AND view_id = ?', [productId, view])
      await run('INSERT INTO uploads (name, mime, data) VALUES (?, ?, ?)', [name, mime, bytes])
      if (isMain) await run('UPDATE product_media SET is_main = 0 WHERE product_id = ?', [productId])
      await run(
        `INSERT INTO product_media (product_id, view_id, label, url_960, url_480, is_main, sort_order) VALUES (?, ?, ?, ?, ?, ?, 99)
         ON DUPLICATE KEY UPDATE label = VALUES(label), url_960 = VALUES(url_960), url_480 = VALUES(url_480), is_main = VALUES(is_main)`,
        [productId, view, cut(text(body.label) || 'Photo', 80), url, url, isMain],
      )
      if (uploadName(old?.url_960)) await run('DELETE FROM uploads WHERE name = ?', [uploadName(old.url_960)])
    })
    return { ok: true, url }
  },

  // ---------------------------------------------------------------- orders

  async 'update-order-status'({ id, status }) {
    if (!STATUSES.includes(status)) stop(400, 'Invalid status.')
    const done = await setStatus(whole(id), status)
    if (!done) stop(404, 'Order not found.')
    return { ok: true, reviewWhatsapp: done.whatsapp, reviewWaUrl: done.waUrl }
  },

  async 'send-review-whatsapp'({ id }) {
    const order = await orderById(whole(id))
    if (!order) stop(404, 'Order not found.')
    const { links, sent } = await askForReview(order)
    return {
      ok: true,
      sent: sent.ok,
      unconfigured: Boolean(sent.unconfigured),
      skipped: Boolean(sent.skipped),
      error: sent.error ?? null,
      reviewWaUrl: reviewWaUrl(order, links),
      reviewLinks: links,
    }
  },

  async 'ready-to-pickup'({ id }) {
    try {
      return await readyToPickup(whole(id))
    } catch (err) {
      if (err instanceof Reply) throw err
      if (err.code === 'SHIPROCKET_NOT_CONFIGURED') {
        stop(503, 'Add SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD to the server settings to notify Shiprocket for pickup.', { unconfigured: true })
      }
      return stop(502, err.message)
    }
  },

  async 'resend-whatsapp'({ id }) {
    const order = await orderById(whole(id))
    if (!order) stop(404, 'Order not found.')
    const sent = await alertOwner(order)
    if (!sent.ok) stop(sent.unconfigured ? 503 : 502, sent.error || 'Could not send WhatsApp notification.')
    return { ok: true, messageId: sent.messageId }
  },

  // ---------------------------------------------------------------- delivery settings

  async 'save-shipping-settings'({ settings: s = {} }) {
    const pin = text(s.pickupPincode ?? '683550')
    if (!isValidPincode(pin)) stop(400, 'Pickup PIN must be 6 digits.')
    await query(
      `INSERT INTO shipping_settings (id, pickup_pincode, packaging_tare_grams, free_shipping_threshold, courier_mode, cod_enabled) VALUES (1, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE pickup_pincode = VALUES(pickup_pincode), packaging_tare_grams = VALUES(packaging_tare_grams),
         free_shipping_threshold = VALUES(free_shipping_threshold), courier_mode = VALUES(courier_mode), cod_enabled = VALUES(cod_enabled)`,
      [pin, Math.max(0, whole(s.packagingTareGrams ?? 60)), Math.max(0, whole(s.freeShippingThreshold)), s.courierMode === 'recommended' ? 'recommended' : 'cheapest', s.codEnabled ? 1 : 0],
    )
    return { ok: true }
  },
}
