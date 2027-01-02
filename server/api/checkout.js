import crypto from 'node:crypto'
import { isValidPincode } from '../../src/lib/shipping.js'
import {
  hashPassword, hmac, isAdminEmail, isEmail, isMobile, newOrderNumber, phone10, phoneAccountEmail, sameSecret, stateFor, text,
} from '../common.js'
import { shippingSettings } from '../catalog.js'
import { transaction, value } from '../db.js'
import { quoteDelivery, readCart } from '../delivery.js'
import { Reply, stop } from '../http.js'
import { catchUp, findOrder, findPayment, markPaid, orderById, orderOut } from '../orders.js'
import { createRazorpayOrder } from '../razorpay.js'
import { currentUser, signIn } from '../session.js'
import { settings } from '../settings.js'

export async function postCheckout(req, res) {
  const action = text(req.body.action)
  if (action === 'place-cod-order') return placeOrder(req, res, true)
  if (action === 'create-razorpay-order') return placeOrder(req, res, false)
  if (action === 'verify-razorpay-payment') return confirmPayment(req.body)
  return stop(400, 'Unknown checkout action.')
}

function readCustomer(body) {
  const pin = text(body.pin)
  const customer = {
    name: text(body.name),
    phone: phone10(body.phone),
    email: text(body.email).toLowerCase(),
    address: text(body.address),
    town: text(body.town),
    state: stateFor(text(body.state), pin),
    pin,
    gift: text(body.gift),
    note: text(body.note),
  }
  if (customer.name.length < 2) stop(400, 'Please enter your full name.')
  if (!isMobile(customer.phone)) stop(400, 'Please enter a valid 10-digit mobile number for courier updates.')
  if (customer.address.length < 5) stop(400, 'Please enter your house/street delivery address.')
  if (customer.town.length < 2) stop(400, 'Please enter your town or city.')
  if (!isValidPincode(pin)) stop(400, 'Please enter a valid 6-digit PIN code.')
  if (customer.email && !isEmail(customer.email)) stop(400, 'Please enter a valid email address.')
  for (const [key, label, max] of [['name', 'name', 120], ['address', 'address', 500], ['town', 'town', 120], ['state', 'state', 80], ['gift', 'gift tag', 160], ['note', 'delivery note', 500]]) {
    if (customer[key].length > max) stop(400, `Your ${label} is too long. Please keep it under ${max} letters.`)
  }
  return customer
}

const HAS_ACCOUNT = 'You already have an account with this email or mobile number. Please sign in, or choose "Continue as guest".'

/** "Register & save" at checkout: only checks. The account itself is made together with the order. */
async function readNewAccount(body, customer) {
  if (!body.createAccount) return null
  const password = typeof body.accountPassword === 'string' ? body.accountPassword : ''
  if (password && password.length < 6) stop(400, 'Password must be at least 6 characters.')
  const email = customer.email || phoneAccountEmail(customer.phone)
  if (isAdminEmail(settings, email)) stop(409, 'This email is kept for the shop owner. Please use another email or continue as guest.')
  if (await value('SELECT 1 FROM users WHERE email = ? OR phone = ? LIMIT 1', [email, customer.phone])) stop(409, HAS_ACCOUNT)
  return { email, hash: await hashPassword(password || crypto.randomBytes(24).toString('hex')) }
}

async function createAccount(run, account, c) {
  const { insertId } = await run(
    "INSERT INTO users (email, password_hash, role, full_name, phone, address, town, pin) VALUES (?, ?, 'customer', ?, ?, ?, ?, ?)",
    [account.email, account.hash, c.name, c.phone, c.address, c.town, c.pin],
  )
  await run(
    "INSERT INTO user_addresses (user_id, label, full_name, phone, address, town, state, pin, is_default) VALUES (?, 'Home', ?, ?, ?, ?, ?, ?, 1)",
    [insertId, c.name, c.phone, c.address, c.town, c.state, c.pin],
  )
  return insertId
}

const orderByRequest = async (requestId) => (requestId ? findOrder('request_id = ?', [requestId]) : null)

/**
 * Saves the order, and the new account if one was asked for, in one go: both or neither.
 * A second tap on "Order" gets the first order back, with isNew = false.
 */
async function saveOrder(columns, account, customer) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const id = await transaction(async (run) => {
        const all = account ? { ...columns, user_id: await createAccount(run, account, customer) } : columns
        const names = Object.keys(all)
        const { insertId } = await run(`INSERT INTO orders (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, Object.values(all))
        return insertId
      })
      return { order: await orderById(id), isNew: true }
    } catch (err) {
      const isDouble = err.code === 'ER_DUP_ENTRY'
      if (isDouble) {
        const first = await orderByRequest(columns.request_id)
        if (first) return { order: first, isNew: false }
        if (/for key '[^']*email/.test(err.message)) stop(409, HAS_ACCOUNT)
      }
      if (attempt >= 5 || !(isDouble || err.code === 'ER_LOCK_DEADLOCK' || err.code === 'ER_LOCK_WAIT_TIMEOUT')) throw err
    }
  }
}

const paymentStart = (order, registered = false) => ({
  ok: true,
  orderNumber: order.orderNumber,
  razorpayOrderId: order.razorpayOrderId,
  amountPaise: order.grandTotal * 100,
  currency: 'INR',
  keyId: settings.RAZORPAY_KEY_ID || '',
  subtotal: order.subtotal,
  shippingFee: order.shippingFee,
  grandTotal: order.grandTotal,
  courierName: order.courierName,
  etd: order.estimatedEtd,
  registered,
})

/** The same request came again, for example after a lost connection or a double tap. */
async function answerWithFirst(order) {
  if (order.status === 'cancelled') stop(409, 'This order was cancelled. Please order again.', { startAgain: true })
  let done = order
  if (order.paymentMode === 'prepaid' && order.paymentStatus !== 'paid') {
    // The money may be there already, when the page was closed right after paying. Nobody should pay twice.
    done = await findPayment(order.razorpayOrderId).catch((err) => { console.error(`JiaJan payment check for #${order.orderNumber}:`, err.message) })
    if (!done) return paymentStart(order)
  }
  catchUp({ now: true })
  return { ok: true, alreadyDone: true, order: orderOut(done) }
}

async function deliveryFor(cart, rules, pin, isCod) {
  let quote
  try {
    quote = await quoteDelivery(cart, rules, pin, isCod)
  } catch (err) {
    if (err instanceof Reply) throw err
    if (err.code === 'SHIPROCKET_NOT_CONFIGURED') return { fee: 0, courierName: 'Standard Courier' }
    console.error('JiaJan courier fee:', err.message)
    stop(err.status === 429 ? 503 : 502, 'We could not get the delivery fee from the courier just now. Your bag is safe, please try again in a minute.', { busy: true })
  }
  if (!quote.serviceable) stop(400, quote.message, { prepaidAvailable: quote.prepaidAvailable })
  return quote
}

async function startPayment(total, orderNumber, customer, codEnabled) {
  try {
    return await createRazorpayOrder(settings, total * 100, orderNumber, { order_number: orderNumber, customer_name: customer.name, pin: customer.pin })
  } catch (err) {
    if (err.code === 'RAZORPAY_NOT_CONFIGURED') {
      stop(503, 'Razorpay API keys are not configured yet. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to the server settings (or use Cash on Delivery).', { unconfigured: true })
    }
    console.error('JiaJan Razorpay:', err.message)
    return stop(502, `Online payment could not be started just now. Nothing was charged. Please try again in a minute${codEnabled ? ', or choose Cash on Delivery.' : '.'}`)
  }
}

async function placeOrder(req, res, isCod) {
  const { body } = req
  const customer = readCustomer(body)
  const requestId = /^[A-Za-z0-9-]{12,64}$/.test(text(body.requestId)) ? text(body.requestId) : null
  const first = await orderByRequest(requestId)
  if (first) return answerWithFirst(first)

  const rules = await shippingSettings()
  if (isCod && !rules.codEnabled) stop(400, 'Cash on Delivery is currently disabled. Please pay online via Razorpay.')
  const me = await currentUser(req)
  const account = me ? null : await readNewAccount(body, customer)
  const cart = await readCart(body.items, rules.packagingTareGrams)
  if (cart.subtotal <= 0) stop(400, 'No valid priced items in your bag.')

  const quote = await deliveryFor(cart, rules, customer.pin, isCod)
  const total = cart.subtotal + quote.fee
  if (body.expectedTotal != null && Number(body.expectedTotal) !== total) {
    stop(409, `The total is now Rs.${total} (delivery Rs.${quote.fee}). Please check it and confirm again.`, {
      totalChanged: true, subtotal: cart.subtotal, shippingFee: quote.fee, grandTotal: total,
    })
  }

  const orderNumber = newOrderNumber()
  const { order, isNew } = await saveOrder({
    order_number: orderNumber,
    request_id: requestId,
    user_id: me?.id ?? null,
    customer_name: customer.name,
    email: customer.email,
    phone: customer.phone,
    address: customer.address,
    town: customer.town,
    state: customer.state,
    pin: customer.pin,
    gift_tag: customer.gift,
    note: customer.note,
    items_json: JSON.stringify(cart.snapshot),
    subtotal: cart.subtotal,
    shipping_fee: quote.fee,
    courier_company_id: quote.courierCompanyId ?? null,
    courier_name: quote.courierName ?? null,
    estimated_etd: quote.etd ?? null,
    applied_weight_kg: cart.metrics.appliedWeightKg,
    parcel_length_cm: cart.metrics.dimensions.length,
    parcel_breadth_cm: cart.metrics.dimensions.breadth,
    parcel_height_cm: cart.metrics.dimensions.height,
    payment_mode: isCod ? 'cod' : 'prepaid',
    payment_status: isCod ? 'cod_confirmed' : 'pending',
    razorpay_order_id: isCod ? null : await startPayment(total, orderNumber, customer, rules.codEnabled),
    grand_total: total,
    status: isCod ? 'confirmed' : 'pending',
  }, account, customer)
  if (!isNew) return answerWithFirst(order)

  const registered = Boolean(account)
  if (registered) await signIn(req, res, order.userId)
  if (!isCod) return paymentStart(order, registered)
  catchUp({ now: true })
  return new Reply(201, { ok: true, order: orderOut(order), registered })
}

async function confirmPayment(body) {
  const orderId = text(body.razorpay_order_id)
  const paymentId = text(body.razorpay_payment_id)
  const signature = text(body.razorpay_signature)
  if (!orderId || !paymentId || !signature) stop(400, 'Missing Razorpay payment verification fields.')
  if (!settings.RAZORPAY_KEY_SECRET) stop(500, 'Razorpay secret is not configured on server.')
  if (!sameSecret(hmac(settings.RAZORPAY_KEY_SECRET, `${orderId}|${paymentId}`), signature)) {
    stop(400, 'Payment signature verification failed. Please contact JiaJan if money was deducted.')
  }
  // The signature covers Razorpay's own order id, so that id alone decides which order was paid.
  const order = await markPaid(orderId, paymentId, signature)
  if (!order) stop(404, 'Order record not found.')
  catchUp({ now: true })
  return { ok: true, order: orderOut(order) }
}
