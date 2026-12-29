import { hmac, sameSecret, text } from '../common.js'
import { value } from '../db.js'
import { Reply, stop } from '../http.js'
import { catchUp, markPaid, readyToPickup } from '../orders.js'
import { settings } from '../settings.js'
import { pressedPickupButtons, sendOwnerText } from '../whatsapp.js'

// The signature covers the exact bytes that were sent, so these two read the body as it came.
const rawBody = (req) => (Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0))

function parse(raw) {
  try {
    return JSON.parse(raw.toString('utf8'))
  } catch {
    return null
  }
}

/** Razorpay calls this when money arrives, also when the customer closed the browser too early. */
export async function razorpayWebhook(req) {
  const secret = settings.RAZORPAY_WEBHOOK_SECRET
  if (!secret) stop(500, 'RAZORPAY_WEBHOOK_SECRET is not configured.')
  const raw = rawBody(req)
  if (!sameSecret(hmac(secret, raw), text(req.headers['x-razorpay-signature']))) stop(403, 'Invalid Razorpay webhook signature.')
  const event = parse(raw)
  if (event?.event === 'payment.captured') {
    const payment = event.payload?.payment?.entity
    if (await markPaid(text(payment?.order_id), text(payment?.id))) catchUp({ now: true })
  }
  return { ok: true }
}

/** Meta checks this address once, when it is entered in the WhatsApp settings. */
export function whatsappHandshake(req, res) {
  const token = text(req.query['hub.verify_token'])
  const isMeta = req.query['hub.mode'] === 'subscribe' && token && sameSecret(settings.WHATSAPP_VERIFY_TOKEN || 'jiajan_wa_verify_2026', token)
  res.status(isMeta ? 200 : 403).type('text/plain').send(isMeta ? text(req.query['hub.challenge']) : 'Forbidden')
}

/** The owner pressed "Ready to Pick Up" in WhatsApp. */
export async function whatsappWebhook(req) {
  // Only Meta may press this button for us: without the app secret anybody could book a real courier pickup.
  if (!settings.WHATSAPP_APP_SECRET) {
    console.error('JiaJan WhatsApp webhook: set WHATSAPP_APP_SECRET to use the "Ready to Pick Up" button.')
    stop(403, 'WHATSAPP_APP_SECRET is not configured.')
  }
  const raw = rawBody(req)
  if (!sameSecret(`sha256=${hmac(settings.WHATSAPP_APP_SECRET, raw)}`, text(req.headers['x-hub-signature-256']))) stop(403, 'Invalid webhook signature.')

  const handled = []
  for (const orderNumber of pressedPickupButtons(settings, parse(raw))) {
    try {
      const id = await value('SELECT id FROM orders WHERE order_number = ?', [orderNumber])
      if (!id) await sendOwnerText(settings, `Order ${orderNumber} was not found in JiaJan database.`)
      else handled.push(await readyToPickup(id))
    } catch (err) {
      if (err instanceof Reply) throw err // the database is full or down: Meta sends the press again later
      await sendOwnerText(settings, `Could not schedule Shiprocket pickup for #${orderNumber}:\n${err.message}\nYou can retry from JiaJan Admin -> Orders.`)
      handled.push({ orderNumber, error: err.message })
    }
  }
  return { ok: true, handled }
}
