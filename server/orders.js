// What happens to an order after it is placed: paid -> messages -> courier -> delivered -> review.
// Checkout, the webhooks, the order page, admin and reviews all use these steps, so they can never disagree.

import { limit, phone10, receiptToken, sameSecret } from './common.js'
import { fromJson, query, row, value, withLock } from './db.js'
import { courier } from './delivery.js'
import { sendCustomerOrderEmail } from './mailer.js'
import { receivedPayment } from './razorpay.js'
import { settings } from './settings.js'
import { statusFromCourier } from './shiprocket.js'
import { orderLink, siteUrl } from './site.js'
import { deliveredReviewWaUrl, sendCustomerOrderWhatsApp, sendOwnerOrderAlert, sendOwnerText } from './whatsapp.js'

export const STATUSES = ['pending', 'confirmed', 'ready_to_pickup', 'shipped', 'delivered', 'cancelled']

const log = (what) => (err) => { console.error(`JiaJan ${what}:`, err.message) }

// ---------------------------------------------------------------- reading orders

/** Database time as a full timestamp, so that every phone shows the right time. */
export const isoTime = (stored) => (stored ? `${stored.replace(' ', 'T')}+05:30` : null)

export function orderFromRow(r) {
  return {
    id: r.id,
    userId: r.user_id,
    orderNumber: r.order_number,
    customerName: r.customer_name,
    email: r.email,
    phone: r.phone,
    address: r.address,
    town: r.town,
    state: r.state,
    pin: r.pin,
    giftTag: r.gift_tag,
    note: r.note,
    items: fromJson(r.items_json),
    subtotal: r.subtotal,
    unpricedCount: r.unpriced_count,
    shippingFee: r.shipping_fee,
    courierCompanyId: r.courier_company_id,
    courierName: r.courier_name,
    estimatedEtd: r.estimated_etd,
    appliedWeightKg: Number(r.applied_weight_kg),
    parcelLengthCm: Number(r.parcel_length_cm),
    parcelBreadthCm: Number(r.parcel_breadth_cm),
    parcelHeightCm: Number(r.parcel_height_cm),
    paymentMode: r.payment_mode,
    paymentStatus: r.payment_status,
    razorpayOrderId: r.razorpay_order_id,
    razorpayPaymentId: r.razorpay_payment_id,
    whatsappNotifiedAt: isoTime(r.whatsapp_notified_at),
    shiprocketOrderId: r.shiprocket_order_id,
    shiprocketShipmentId: r.shiprocket_shipment_id,
    awbCode: r.awb_code,
    pickupStatus: r.pickup_status,
    pickupScheduledDate: r.pickup_scheduled_date,
    labelUrl: r.label_url,
    grandTotal: r.grand_total,
    status: r.status,
    createdAt: isoTime(r.created_at),
  }
}

const NEVER_SHOWN = ['userId', 'courierCompanyId', 'parcelLengthCm', 'parcelBreadthCm', 'parcelHeightCm']
const ADMIN_ONLY = ['labelUrl', 'whatsappNotifiedAt', 'shiprocketOrderId', 'shiprocketShipmentId']

/** One order as the website shows it. */
export function orderOut(order, admin = false) {
  const out = { ...order, receiptToken: receiptToken(settings, order.orderNumber) }
  for (const key of admin ? NEVER_SHOWN : [...NEVER_SHOWN, ...ADMIN_ONLY]) delete out[key]
  return out
}

export async function findOrder(where, params) {
  const found = await row(`SELECT * FROM orders WHERE ${where} LIMIT 1`, params)
  return found && orderFromRow(found)
}

export const orderById = (id) => findOrder('id = ?', [id])

export const isReceiptToken = (number, token) => Boolean(number && token) && sameSecret(receiptToken(settings, number), token)

/** The order behind a private receipt link, or null when the link is wrong. */
export const orderByReceipt = async (number, token) => (isReceiptToken(number, token) ? findOrder('order_number = ?', [number]) : null)

/**
 * Which orders belong to this customer: the ones placed while signed in, and the ones sent to a mobile number they
 * have proven with a WhatsApp code. A number or email that was only typed in proves nothing.
 */
export function ownOrders(user) {
  const phone = user.phone_verified_at ? phone10(user.phone) : ''
  return phone.length === 10
    ? { where: '(user_id = ? OR phone IN (?, ?, ?))', params: [user.id, phone, `91${phone}`, `+91${phone}`] }
    : { where: 'user_id = ?', params: [user.id] }
}

// ---------------------------------------------------------------- payment

/** Payment arrived. Safe to call twice, from the browser and from Razorpay's webhook at the same moment. */
export async function markPaid(razorpayOrderId, paymentId, signature = null) {
  const id = razorpayOrderId && await value('SELECT id FROM orders WHERE razorpay_order_id = ? LIMIT 1', [razorpayOrderId])
  if (!id) return null
  // Only a waiting order moves to confirmed: a late payment never pulls back a cancelled or delivered one.
  await query(
    `UPDATE orders SET payment_status = 'paid', razorpay_payment_id = ?, razorpay_signature = COALESCE(?, razorpay_signature),
            status = IF(status = 'pending', 'confirmed', status)
     WHERE id = ? AND payment_status <> 'paid'`,
    [paymentId, signature, id],
  )
  return orderById(id)
}

/** Asks Razorpay if the money for an order is there, and marks the order. Gives the paid order, or null. */
export async function findPayment(razorpayOrderId) {
  const paymentId = await receivedPayment(settings, razorpayOrderId)
  return paymentId ? markPaid(razorpayOrderId, paymentId) : null
}

const askAgainAt = new Map() // Razorpay order id -> when to ask about it again
let checkingPayments = false
let nextPaymentCheck = 0

/**
 * Finds payments the site was not told about: the customer paid in a UPI app and the shop page was closed meanwhile.
 * New orders are asked about once a minute, older ones twice an hour, for three days.
 */
async function checkPayments() {
  if (checkingPayments || Date.now() < nextPaymentCheck || !settings.RAZORPAY_KEY_ID || !settings.RAZORPAY_KEY_SECRET) return
  checkingPayments = true
  try {
    const waiting = await query(
      `SELECT razorpay_order_id AS id, created_at > NOW() - INTERVAL 30 MINUTE AS is_new FROM orders
       WHERE payment_mode = 'prepaid' AND payment_status = 'pending' AND razorpay_order_id IS NOT NULL
       AND created_at > NOW() - INTERVAL 3 DAY ORDER BY id DESC LIMIT 500`,
    )
    const ids = new Set(waiting.map((o) => o.id))
    for (const id of askAgainAt.keys()) if (!ids.has(id)) askAgainAt.delete(id)

    const due = waiting.filter((o) => Date.now() >= (askAgainAt.get(o.id) ?? 0)).slice(0, 20)
    for (const { id, is_new: isNew } of due) {
      if (closing) return
      askAgainAt.set(id, Date.now() + (isNew ? 50_000 : 30 * 60_000))
      try {
        if (await findPayment(id)) await sendConfirmations()
      } catch (err) {
        // Razorpay is down or too busy: the next round tries again. Any other answer is about this one order only.
        if (!err.status || err.status === 401 || err.status === 429 || err.status >= 500) throw err
        askAgainAt.set(id, Infinity)
        console.error(`JiaJan payment check for ${id}:`, err.message)
      }
    }
  } finally {
    checkingPayments = false
    nextPaymentCheck = Date.now() + 10_000 // a rush of orders must not become a rush of questions
  }
}

// ---------------------------------------------------------------- messages

export async function alertOwner(order) {
  const sent = await sendOwnerOrderAlert(settings, order)
  if (sent.ok) await query('UPDATE orders SET whatsapp_msg_id = ?, whatsapp_notified_at = NOW() WHERE id = ?', [sent.messageId, order.id])
  return sent
}

async function tellCustomer(order, event, reviewLinks = []) {
  const link = orderLink(order.orderNumber)
  const [whatsapp, email] = await Promise.all([
    sendCustomerOrderWhatsApp(settings, order, link, event, reviewLinks),
    sendCustomerOrderEmail(settings, order, link, event, reviewLinks),
  ])
  for (const [way, sent] of Object.entries({ whatsapp, email })) {
    if (!sent.ok && !sent.skipped && !sent.unconfigured) console.error(`JiaJan ${way} for #${order.orderNumber}:`, sent.error)
  }
  return whatsapp
}

async function sendConfirmation(order) {
  if (order.status === 'cancelled') {
    await sendOwnerText(settings, `Payment of Rs.${order.grandTotal} came in for #${order.orderNumber}, but this order is CANCELLED.\nPlease refund it in Razorpay (${order.razorpayPaymentId}) or set the order back to Confirmed in Admin.`)
    return
  }
  await Promise.all([alertOwner(order), tellCustomer(order, 'confirmed')])
}

/** The next order whose "order confirmed" messages nobody has sent. Taking it marks it, so nothing is sent twice. */
async function takeUnconfirmed() {
  while (!closing) {
    const waiting = await query(
      `SELECT id FROM orders WHERE confirmation_sent_at IS NULL AND payment_status IN ('paid', 'cod_confirmed')
       AND updated_at > NOW() - INTERVAL 2 DAY ORDER BY id LIMIT 8`,
    )
    if (waiting.length === 0) return null
    for (const { id } of waiting) {
      const { affectedRows } = await query('UPDATE orders SET confirmation_sent_at = NOW() WHERE id = ? AND confirmation_sent_at IS NULL', [id])
      if (affectedRows === 1) return orderById(id)
    }
  }
  return null
}

let sending = false
let moreToSend = false

/** Sends all waiting messages, eight orders at a time, so that a rush of orders cannot block the shop. */
async function sendConfirmations() {
  moreToSend = true
  if (sending) return
  sending = true
  try {
    while (moreToSend) {
      moreToSend = false
      await Promise.all(Array.from({ length: 8 }, async () => {
        for (let order = await takeUnconfirmed(); order; order = await takeUnconfirmed()) {
          await sendConfirmation(order).catch(log(`messages for #${order.orderNumber}`))
        }
      }))
    }
  } finally {
    sending = false
  }
}

/** Private review links for the products in an order. They work for guests too, once they sign in or register. */
export async function reviewLinks(order) {
  if (order.items.length === 0) return []
  const slugs = new Map((await query('SELECT v.sku, p.slug FROM product_variants v JOIN products p ON p.id = v.product_id')).map((r) => [r.sku, r.slug]))
  const proof = new URLSearchParams({ order: order.orderNumber, token: receiptToken(settings, order.orderNumber) })
  const links = new Map()
  for (const item of order.items) {
    const slug = slugs.get(item.sku) || item.slug
    if (slug && !links.has(slug)) {
      links.set(slug, { slug, name: item.name || slug, url: `${siteUrl()}/product/${encodeURIComponent(slug)}?${proof}#reviews` })
    }
  }
  return [...links.values()]
}

export const reviewWaUrl = (order, links) => deliveredReviewWaUrl(order, orderLink(order.orderNumber), links)

export async function askForReview(order) {
  const links = await reviewLinks(order)
  const sent = await sendCustomerOrderWhatsApp(settings, order, orderLink(order.orderNumber), 'delivered', links)
  return { links, sent }
}

/** Moves an order to a new status and tells the customer once. */
export async function setStatus(id, status) {
  const { affectedRows } = await query('UPDATE orders SET status = ? WHERE id = ? AND status <> ?', [status, id, status])
  const order = await orderById(id)
  if (!order) return null
  const links = status === 'delivered' ? await reviewLinks(order) : []
  const tell = affectedRows === 1 && (status === 'shipped' || status === 'delivered')
  return {
    order,
    whatsapp: tell ? await tellCustomer(order, status, links) : null,
    waUrl: status === 'delivered' ? reviewWaUrl(order, links) : null,
  }
}

// ---------------------------------------------------------------- courier

/** Asks the courier where a parcel is, and moves the order along when it was picked up or delivered. */
export async function trackOrder(order) {
  await query('UPDATE orders SET tracked_at = NOW(), updated_at = updated_at WHERE id = ?', [order.id])
  const tracking = await courier.track(order.awbCode).catch(() => ({ available: false }))
  const next = statusFromCourier(order.status, tracking.currentStatus)
  if (next) await setStatus(order.id, next)
  return tracking
}

let checking = false

/** Checks parcels that are on their way. Each one is asked about at most once in three hours. */
async function checkParcels() {
  if (checking) return
  checking = true
  try {
    const parcels = await query(
      `SELECT * FROM orders WHERE status IN ('ready_to_pickup', 'shipped') AND awb_code IS NOT NULL
       AND (tracked_at IS NULL OR tracked_at < NOW() - INTERVAL 3 HOUR) ORDER BY tracked_at LIMIT 15`,
    )
    for (const parcel of parcels) {
      if (closing) return
      await trackOrder(orderFromRow(parcel))
    }
  } finally {
    checking = false
  }
}

let lastLook = 0
let closing = false
const jobs = new Set()

function inBackground(what, job) {
  const run = job().catch(log(what)).finally(() => jobs.delete(run))
  jobs.add(run)
}

/**
 * Work that no customer waits for: messages that are still unsent, payments nobody told us about and parcels on their way.
 * Runs after every order, once a minute, and with visits, because the host stops the server when nobody visits.
 */
export function catchUp({ now = false } = {}) {
  if (!now && Date.now() - lastLook < 30_000) return
  lastLook = Date.now()
  inBackground('messages', sendConfirmations)
  inBackground('payment check', checkPayments)
  inBackground('parcel check', checkParcels)
}

/** Before the server stops: finish the messages that are being sent, and start no new ones. The next start sends the rest. */
export async function finishJobs() {
  closing = true
  await Promise.all(jobs)
}

// Each booking keeps a database connection to itself, so only a few run at once.
const booking = limit(3)

/** Books the courier for one order. Tapping the button twice, or in WhatsApp and Admin together, books one parcel. */
export async function readyToPickup(orderId) {
  let order
  let booked
  let already
  const gotTurn = await booking(() => withLock(`pickup_${orderId}`, 30, async () => {
    order = await orderById(orderId)
    if (!order) throw new Error('Order not found.')
    if (order.status === 'cancelled') throw new Error('This order is cancelled, so no pickup was booked.')
    if (order.paymentMode === 'prepaid' && order.paymentStatus !== 'paid') throw new Error('The customer has not paid for this order yet, so no pickup was booked.')
    already = order.pickupStatus === 'scheduled' && Boolean(order.awbCode)
    booked = await courier.book(order, (changes) => saveBooking(orderId, changes))
  }))
  if (!gotTurn) throw new Error('This parcel is being booked right now. Please check again in a minute.')

  await sendOwnerText(settings, [
    already ? 'Pickup is ALREADY scheduled.' : 'Pickup Scheduled with Delivery Partner!',
    `Order: #${order.orderNumber}`,
    `Courier: ${booked.courierName || 'Assigned'}`,
    `AWB Tracking: ${booked.awbCode}`,
    `Pickup Date: ${booked.pickupScheduledDate || 'Next available slot'}`,
    booked.labelUrl && `Shipping Label PDF: ${booked.labelUrl}`,
  ].filter(Boolean).join('\n'))
  if (!already) await tellCustomer(await orderById(orderId), 'ready_to_pickup')
  return { ...booked, alreadyScheduled: already }
}

const BOOKING_COLUMNS = {
  shiprocketOrderId: 'shiprocket_order_id',
  shiprocketShipmentId: 'shiprocket_shipment_id',
  awbCode: 'awb_code',
  courierName: 'courier_name',
  pickupStatus: 'pickup_status',
  pickupScheduledDate: 'pickup_scheduled_date',
  labelUrl: 'label_url',
  status: 'status',
}

function saveBooking(orderId, changes) {
  const keys = Object.keys(changes)
  return query(
    `UPDATE orders SET ${keys.map((key) => `${BOOKING_COLUMNS[key]} = ?`).join(', ')} WHERE id = ?`,
    [...keys.map((key) => changes[key] ?? null), orderId],
  )
}
