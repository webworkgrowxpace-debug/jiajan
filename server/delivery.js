// The bag, the delivery fee and the courier. The bag screen and the checkout both ask here, so the fee shown is the fee charged.

import { calculateParcelMetrics } from '../src/lib/shipping.js'
import { sha256, sleep, whole } from './common.js'
import { fromJson, query, row, value } from './db.js'
import { stop } from './http.js'
import { settings } from './settings.js'
import { createCourier } from './shiprocket.js'

export const courier = createCourier(settings, {
  async load() {
    const kept = await row('SELECT token, expires_at FROM shiprocket_tokens WHERE id = 1')
    return kept && { token: kept.token, expiresAt: Date.parse(`${kept.expires_at.replace(' ', 'T')}Z`) }
  },
  save: ({ token, expiresAt }) => query(
    'INSERT INTO shiprocket_tokens (id, token, expires_at) VALUES (1, ?, ?) ON DUPLICATE KEY UPDATE token = VALUES(token), expires_at = VALUES(expires_at)',
    [token, new Date(expiresAt).toISOString().slice(0, 19).replace('T', ' ')],
  ),
})

/** Checks the bag against the database and works out weight and box. Prices from the browser are never used. */
export async function readCart(items, tareGrams, { needPrices = true } = {}) {
  if (!Array.isArray(items) || items.length === 0) stop(400, 'Your bag is empty.')
  const wanted = new Map()
  for (const item of items) {
    const sku = typeof item?.sku === 'string' ? item.sku : ''
    const qty = whole(item?.qty)
    if (!sku || qty < 1) stop(400, 'One item in your bag has no quantity. Please remove it and add it again.')
    wanted.set(sku, (wanted.get(sku) || 0) + qty)
  }
  if (wanted.size > 100 || Math.max(...wanted.values()) > 50) {
    stop(400, 'You can order up to 50 of one product online. For more, please message JiaJan on WhatsApp.')
  }

  const found = new Map((await query(
    `SELECT v.*, p.name, p.slug, p.is_active FROM product_variants v JOIN products p ON p.id = v.product_id
     WHERE v.sku IN (${Array(wanted.size).fill('?').join(', ')})`,
    [...wanted.keys()],
  )).map((v) => [v.sku, v]))

  const snapshot = []
  const boxes = []
  let subtotal = 0
  for (const [sku, qty] of wanted) {
    const v = found.get(sku)
    const refuse = (why) => stop(400, `${v ? `${v.name} (${v.weight_label})` : 'A product in your bag'} ${why} Please remove it from your bag.`, { sku })
    if (!v?.is_active) refuse('is no longer sold.')
    if (!v.in_stock) refuse('is out of stock now.')
    if (v.price === null && needPrices) refuse('does not have an online price yet.')
    const price = v.price ?? 0
    subtotal += price * qty
    boxes.push({ qty, shipping: { weightGrams: v.weight_grams, length: v.length_cm, breadth: v.breadth_cm, height: v.height_cm } })
    snapshot.push({ sku: v.sku, slug: v.slug, name: v.name, weight: v.weight_label, qty, price, weightGrams: v.weight_grams })
  }
  return { snapshot, subtotal, metrics: calculateParcelMetrics(boxes, { tareGrams }) }
}

const FRESH_MINUTES = 3 * 60
const LAST_RESORT_MINUTES = 7 * 24 * 60
const asking = new Map()

/**
 * The same PIN, weight and payment type is asked from Shiprocket once in three hours, however many people ask.
 * The box size is not part of the question, because the weight already covers it.
 * When Shiprocket is down, the last known fee (up to a week old) keeps the shop open.
 */
function courierRate(params) {
  const key = sha256([params.pickupPostcode, params.deliveryPostcode, params.weight.toFixed(1), params.cod ? 'cod' : 'prepaid', params.courierMode].join('|'))
  if (!asking.has(key)) asking.set(key, lookUpRate(key, params).finally(() => asking.delete(key)))
  return asking.get(key)
}

async function lookUpRate(key, params) {
  const remembered = async (minutes) => {
    const json = await value(`SELECT fee_json FROM courier_rates WHERE rate_key = ? AND fetched_at > NOW() - INTERVAL ${minutes} MINUTE`, [key])
    return json && fromJson(json, null)
  }
  const known = await remembered(FRESH_MINUTES)
  if (known) return known

  const started = Date.now()
  let quote
  try {
    quote = await courier.rate(params)
  } catch (err) {
    if (err.code === 'SHIPROCKET_NOT_CONFIGURED') throw err
    const old = await remembered(LAST_RESORT_MINUTES)
    if (old) return old
    // 429 is Shiprocket's own limit on questions. Asking again at once makes it worse; the browser waits and asks later.
    if (err.status === 429 || Date.now() - started > 3000) throw err
    await sleep(500 + Math.random() * 700)
    quote = await courier.rate(params)
  }
  if (quote.serviceable) {
    await query('REPLACE INTO courier_rates (rate_key, fee_json, fetched_at) VALUES (?, ?, NOW())', [key, JSON.stringify(quote)])
    if (Math.random() < 0.01) await query('DELETE FROM courier_rates WHERE fetched_at < NOW() - INTERVAL 8 DAY')
  }
  return quote
}

export async function quoteDelivery(cart, rules, pin, cod) {
  const { dimensions, appliedWeightKg } = cart.metrics
  const ask = (withCod) => courierRate({
    pickupPostcode: rules.pickupPincode,
    deliveryPostcode: pin,
    weight: appliedWeightKg,
    cod: withCod,
    ...dimensions,
    courierMode: rules.courierMode,
  })
  const quote = await ask(cod)
  if (!quote.serviceable) {
    // Many places have a courier for paid parcels but not for cash on delivery.
    const prepaidAvailable = cod && (await ask(false)).serviceable
    return {
      serviceable: false,
      prepaidAvailable,
      message: prepaidAvailable
        ? `Cash on Delivery is not available to PIN ${pin}. Please choose Pay Online, we do deliver there.`
        : `Sorry, no courier delivers to PIN ${pin} right now. Please check the PIN or try another address.`,
    }
  }
  const freeApplied = rules.freeShippingThreshold > 0 && cart.subtotal >= rules.freeShippingThreshold
  return { ...quote, fee: freeApplied ? 0 : quote.rate, freeApplied }
}
