import { fromJson, query, row } from './db.js'
import { settings } from './settings.js'

const KEEP_MS = 10_000
let kept = null

/** All products, also the hidden ones, in the shape the website uses. Kept for a few seconds, and thrown away on every admin change. */
export function allProducts() {
  if (!kept || kept.until < Date.now()) {
    const loading = load()
    kept = { until: Date.now() + KEEP_MS, products: loading }
    loading.catch(() => { if (kept?.products === loading) kept = null })
  }
  return kept.products
}

export const forgetProducts = () => { kept = null }

async function load() {
  const [products, variants, media] = await Promise.all([
    query('SELECT * FROM products ORDER BY sort_order, id'),
    query('SELECT * FROM product_variants ORDER BY sort_order, sku'),
    query('SELECT * FROM product_media ORDER BY sort_order, id'),
  ])
  const variantsOf = Map.groupBy(variants, (v) => v.product_id)
  const mediaOf = Map.groupBy(media, (m) => m.product_id)
  return products.map((p) => {
    const views = mediaOf.get(p.id) || []
    return {
      id: p.id,
      slug: p.slug,
      name: p.name,
      short: p.short_name || null,
      kind: p.kind,
      range: p.range_id,
      type: p.type,
      tagline: p.tagline,
      about: p.about || null,
      color: p.color,
      isActive: Boolean(p.is_active),
      sortOrder: p.sort_order,
      plants: fromJson(p.plants_json),
      claims: fromJson(p.claims_json),
      details: fromJson(p.details_json),
      variants: (variantsOf.get(p.id) || []).map((v) => ({
        sku: v.sku,
        weight: v.weight_label,
        price: v.price,
        view: v.view_id || null,
        inStock: Boolean(v.in_stock),
        shipping: { weightGrams: v.weight_grams, length: Number(v.length_cm), breadth: Number(v.breadth_cm), height: Number(v.height_cm) },
      })),
      media: {
        bg: p.bg_color,
        main: (views.find((m) => m.is_main) || views[0])?.view_id ?? null,
        cutout: p.cutout_width && p.cutout_height ? { width: p.cutout_width, height: p.cutout_height } : null,
        film: Boolean(p.has_film),
        views: views.map((m) => ({ id: m.view_id, label: m.label, url960: m.url_960, url480: m.url_480 })),
      },
    }
  })
}

export async function shippingSettings() {
  const r = await row('SELECT * FROM shipping_settings WHERE id = 1')
  return {
    pickupPincode: r?.pickup_pincode ?? settings.PICKUP_PINCODE ?? '683550',
    packagingTareGrams: Number(r?.packaging_tare_grams ?? settings.PACKAGING_TARE_GRAMS ?? 60),
    freeShippingThreshold: Number(r?.free_shipping_threshold ?? settings.FREE_SHIPPING_THRESHOLD ?? 0),
    courierMode: r?.courier_mode ?? 'cheapest',
    codEnabled: Boolean(r?.cod_enabled ?? 1),
  }
}
