import { isValidPincode } from '../../src/lib/shipping.js'
import { text } from '../common.js'
import { allProducts, shippingSettings } from '../catalog.js'
import { quoteDelivery, readCart } from '../delivery.js'
import { Reply, stop } from '../http.js'
import { catchUp } from '../orders.js'

export async function getProducts() {
  const [products, rules] = await Promise.all([allProducts(), shippingSettings()])
  const { pickupPincode, packagingTareGrams, freeShippingThreshold, codEnabled } = rules
  catchUp()
  return {
    products: products.filter((p) => p.isActive),
    shippingSettings: { pickupPincode, packagingTareGrams, freeShippingThreshold, codEnabled },
  }
}

export async function postShippingRate(req) {
  const { deliveryPostcode, items, cod } = req.body
  const pin = text(deliveryPostcode)
  if (!isValidPincode(pin)) stop(400, 'Please enter a valid 6-digit Indian PIN code.')
  const rules = await shippingSettings()
  const cart = await readCart(items, rules.packagingTareGrams, { needPrices: false })
  let quote
  try {
    quote = await quoteDelivery(cart, rules, pin, rules.codEnabled && Boolean(cod))
  } catch (err) {
    if (err instanceof Reply) throw err
    if (err.code === 'SHIPROCKET_NOT_CONFIGURED') {
      throw new Reply(503, { serviceable: null, unconfigured: true, message: 'Shiprocket API credentials are not configured yet on the server.' })
    }
    console.error('JiaJan courier fee:', err.message)
    throw new Reply(err.status === 429 ? 503 : 502, {
      serviceable: null,
      busy: true,
      error: 'Could not get the delivery fee from the courier just now. Please try again in a minute.',
    })
  }
  if (!quote.serviceable) return { ...quote, ...cart.metrics }
  return {
    serviceable: true,
    rate: quote.fee,
    baseRate: quote.rate,
    freeShippingApplied: quote.freeApplied,
    freeShippingThreshold: rules.freeShippingThreshold,
    courierName: quote.courierName,
    etd: quote.etd,
    estimatedDays: quote.estimatedDays,
    codEnabled: rules.codEnabled,
    ...cart.metrics,
  }
}
