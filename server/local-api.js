// The API for `npm run dev`: the same answers as the live server (app.js), but the data is one file, data/local-db.json,
// so nobody needs MySQL to work on the website.

import crypto from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { ALL_PRODUCTS } from '../src/data/catalog.js'
import { calculateParcelMetrics, isValidPincode } from '../src/lib/shipping.js'
import {
  checkPassword, cut, hashPassword, hmac, isAdminEmail, isEmail, isMobile, isPhoneAccountEmail, newOrderNumber, phone10, phoneAccountEmail, receiptToken, sameSecret, stateFor, text,
} from './common.js'
import { isEmailConfigured, sendCustomerOrderEmail, sendSignupCode } from './mailer.js'
import { createRazorpayOrder } from './razorpay.js'
import { createCourier, statusFromCourier } from './shiprocket.js'
import {
  deliveredReviewWaUrl, isWhatsAppConfigured, pressedPickupButtons, sendCustomerOrderWhatsApp, sendOwnerOrderAlert, sendOwnerText, sendWhatsAppLoginOtp,
} from './whatsapp.js'

function buildSiteOrigin(env, req) {
  const configured = (env.SITE_URL || '').replace(/\/+$/, '')
  return configured || `http://${req.headers.host || 'localhost:5190'}`
}

function buildOrderUrl(env, req, orderNumber) {
  const base = buildSiteOrigin(env, req)
  const tok = receiptToken(env, orderNumber)
  return `${base}/order/${encodeURIComponent(orderNumber)}?token=${encodeURIComponent(tok)}`
}

const DB_PATH = 'data/local-db.json'
const COOKIE_NAME = 'jiajan_dev_sid'
const devOtpStore = new Map()

/** Sends a code to a number or an email. Without WhatsApp or a mailbox in .env, the page shows the code itself (devOtp). */
async function sendCode(to, { name, minutes }, send) {
  const now = Date.now()
  const before = devOtpStore.get(to)
  if (before && now - before.sentAt < 60_000) {
    const wait = Math.ceil((60_000 - (now - before.sentAt)) / 1000)
    return { status: 429, body: { error: `Please wait ${wait}s before requesting another OTP.`, retryAfter: wait } }
  }
  const recentSends = (before?.recentSends || []).filter((t) => now - t < 3600_000)
  if (recentSends.length >= 3) return { status: 429, body: { error: `Too many OTP requests for this ${name}. Please try again in an hour.` } }

  const otp = String(crypto.randomInt(1_000_000)).padStart(6, '0')
  const sent = await send(otp)
  if (!sent.ok && !sent.unconfigured) return { status: 502, body: { error: sent.error || 'Could not send the OTP.' } }
  devOtpStore.set(to, { otpHash: await hashPassword(otp), attempts: 0, sentAt: now, expiresAt: now + minutes * 60_000, recentSends: [...recentSends, now] })
  return { body: { cooldownSeconds: 60, expiresInSeconds: minutes * 60, ...(sent.ok ? {} : { devMode: true, devOtp: otp }) } }
}

/** What is wrong with the typed code, or null when it is right. It works once. */
async function codeProblem(to, otp, where) {
  const rec = devOtpStore.get(to)
  if (!rec || Date.now() > rec.expiresAt) {
    devOtpStore.delete(to)
    return { status: 400, body: { error: 'OTP expired or not found. Please request a new OTP.' } }
  }
  if (rec.attempts >= 5) {
    devOtpStore.delete(to)
    return { status: 429, body: { error: 'Too many incorrect attempts. Please request a new OTP.' } }
  }
  if (!(await checkPassword(otp, rec.otpHash))) {
    rec.attempts++
    return { status: 401, body: { error: `Incorrect OTP. Please check ${where} and try again.` } }
  }
  devOtpStore.delete(to)
  return null
}

/** Orders placed while signed in, or sent to a number this customer has proven with a WhatsApp code. */
function isOwnOrder(user, order) {
  if (!user) return false
  if (order.userId === user.id) return true
  const mine = user.phoneVerifiedAt ? phone10(user.phone) : ''
  return mine.length === 10 && phone10(order.phone) === mine
}

function orderByReceipt(env, db, number, token) {
  if (!number || !token || !sameSecret(token, receiptToken(env, number))) return null
  return db.orders.find((o) => o.orderNumber === number) || null
}

/** One order as the website shows it: courier label and message ids are for the admin only. */
function orderOut(env, order, admin = false) {
  const out = { ...order, receiptToken: receiptToken(env, order.orderNumber) }
  delete out.requestId
  if (!admin) {
    for (const key of ['labelUrl', 'whatsappMsgId', 'whatsappNotifiedAt', 'shiprocketOrderId', 'shiprocketShipmentId']) delete out[key]
  }
  return out
}

function reviewLinksFor(env, req, db, order) {
  const skuMap = buildSkuLookup(db)
  const proof = new URLSearchParams({ order: order.orderNumber, token: receiptToken(env, order.orderNumber) })
  const links = new Map()
  for (const it of order.items || []) {
    const slug = skuMap.get(it.sku)?.product.slug || it.slug
    if (slug && !links.has(slug)) {
      links.set(slug, { slug, name: it.name || slug, url: `${buildSiteOrigin(env, req)}/product/${encodeURIComponent(slug)}?${proof}#reviews` })
    }
  }
  return [...links.values()]
}

/** Owner and customer messages for a new order, once per order. */
async function sendConfirmations(env, req, db, order) {
  if (order.confirmationSentAt) return
  order.confirmationSentAt = new Date().toISOString()
  const owner = await sendOwnerOrderAlert(env, order).catch(() => ({ ok: false }))
  if (owner.ok) {
    order.whatsappMsgId = owner.messageId || null
    order.whatsappNotifiedAt = new Date().toISOString()
  }
  const url = buildOrderUrl(env, req, order.orderNumber)
  await sendCustomerOrderWhatsApp(env, order, url, 'confirmed').catch(() => {})
  await sendCustomerOrderEmail(env, order, url, 'confirmed').catch(() => {})
  saveDb(db)
}

/** Payment arrived. A late payment never pulls back a cancelled or delivered order. */
function markPaid(db, razorpayOrderId, paymentId) {
  const order = razorpayOrderId ? db.orders.find((o) => o.razorpayOrderId === razorpayOrderId) : null
  if (!order) return null
  if (order.paymentStatus !== 'paid') {
    order.paymentStatus = 'paid'
    order.razorpayPaymentId = paymentId || order.razorpayPaymentId
    if (order.status === 'pending') order.status = 'confirmed'
    saveDb(db)
  }
  return order
}

/** Sets the status and tells the customer once when it becomes shipped or delivered. */
async function setOrderStatus(env, req, db, order, status) {
  const changed = order.status !== status
  order.status = status
  saveDb(db)
  const result = { reviewWhatsapp: null, reviewWaUrl: null }
  if (status !== 'shipped' && status !== 'delivered') return result
  const url = buildOrderUrl(env, req, order.orderNumber)
  const links = status === 'delivered' ? reviewLinksFor(env, req, db, order) : []
  if (status === 'delivered') result.reviewWaUrl = deliveredReviewWaUrl(order, url, links)
  if (changed) {
    result.reviewWhatsapp = await sendCustomerOrderWhatsApp(env, order, url, status, links).catch(() => null)
    await sendCustomerOrderEmail(env, order, url, status, links).catch(() => {})
  }
  return result
}

/** Books the courier once. Unpaid online orders and cancelled ones are refused. */
async function readyToPickup(env, courier, req, db, order) {
  if (order.status === 'cancelled') throw new Error('This order is cancelled, so no pickup was booked.')
  if (order.paymentMode === 'prepaid' && order.paymentStatus !== 'paid') throw new Error('The customer has not paid for this order yet, so no pickup was booked.')
  const already = order.pickupStatus === 'scheduled' && Boolean(order.awbCode)
  const dispatch = await courier.book(order, (changes) => {
    Object.assign(order, changes)
    saveDb(db)
  })
  await sendOwnerText(
    env,
    `${already ? 'Pickup is ALREADY scheduled.' : 'Pickup Scheduled with Delivery Partner!'}\nOrder: #${order.orderNumber}\nCourier: ${dispatch.courierName}\nAWB: ${dispatch.awbCode}\nPickup Date: ${dispatch.pickupScheduledDate}${dispatch.labelUrl ? `\nLabel PDF: ${dispatch.labelUrl}` : ''}`,
  ).catch(() => {})
  if (!already) {
    const url = buildOrderUrl(env, req, order.orderNumber)
    await sendCustomerOrderWhatsApp(env, order, url, 'ready_to_pickup').catch(() => {})
    await sendCustomerOrderEmail(env, order, url, 'ready_to_pickup').catch(() => {})
  }
  return { ...dispatch, alreadyScheduled: already }
}

async function createInitialDb(env) {
  const adminEmail = (env.ADMIN_EMAIL || 'admin@jiajan.in').toLowerCase()
  const adminPassword = (env.ADMIN_PASSWORD || 'admin123')

  const products = ALL_PRODUCTS.map((p, idx) => ({
    id: idx + 1,
    slug: p.slug,
    name: p.name,
    short: p.short || null,
    kind: p.kind,
    range: p.range,
    type: p.type,
    tagline: p.tagline || '',
    about: p.about || null,
    color: p.color || '#5E3523',
    isActive: p.isActive,
    sortOrder: idx + 1,
    plants: p.plants || [],
    claims: p.claims || [],
    details: p.details || [],
    variants: p.variants.map((v) => ({
      sku: v.sku,
      weight: v.weight,
      price: v.price,
      view: v.view || null,
      inStock: v.inStock !== false,
      shipping: { ...v.shipping },
    })),
    media: {
      bg: p.media?.bg || p.color || '#F6EFED',
      main: p.media?.main || null,
      cutout: p.media?.cutout || null,
      film: Boolean(p.media?.film),
      views: (p.media?.views || []).map((vw) => ({
        id: vw.id,
        label: vw.label,
        url960: `/media/products/${p.slug}/jiajan-${p.slug}-${vw.id}-960.webp`,
        url480: `/media/products/${p.slug}/jiajan-${p.slug}-${vw.id}-480.webp`,
      })),
    },
  }))

  return {
    nextProductId: products.length + 1,
    nextUserId: 2,
    nextOrderId: 1,
    products,
    users: [
      {
        id: 1,
        email: adminEmail,
        passwordHash: await hashPassword(adminPassword),
        role: 'admin',
        fullName: 'JiaJan Admin',
        phone: '7558888422',
        address: 'Thottungal House, Chelamattom, Okkal P.O.',
        town: 'Perumbavoor',
        pin: '683550',
        createdAt: new Date().toISOString(),
      },
    ],
    orders: [],
    reviews: [],
    shippingSettings: {
      pickupPincode: (env.PICKUP_PINCODE || '683550'),
      packagingTareGrams: Number(env.PACKAGING_TARE_GRAMS || 60),
      freeShippingThreshold: Number(env.FREE_SHIPPING_THRESHOLD || 0),
      courierMode: 'cheapest',
      codEnabled: true,
    },
  }
}

async function loadDb(env) {
  if (!existsSync(DB_PATH)) {
    mkdirSync('data', { recursive: true })
    const initial = await createInitialDb(env)
    writeFileSync(DB_PATH, JSON.stringify(initial, null, 2), 'utf8')
    return initial
  }
  return JSON.parse(readFileSync(DB_PATH, 'utf8'))
}

function saveDb(db) {
  mkdirSync('data', { recursive: true })
  writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf8')
}

function parseCookies(req) {
  const out = {}
  const header = req.headers.cookie || ''
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k) out[k] = decodeURIComponent(v.join('='))
  }
  return out
}

function ensureUserAddresses(u) {
  if (!Array.isArray(u.addresses)) {
    u.addresses = []
    if (u.town && isValidPincode(u.pin)) {
      u.addresses.push({
        id: 1,
        label: 'Home',
        fullName: u.fullName || 'Customer',
        phone: phone10(u.phone || ''),
        address: u.address || u.town,
        town: u.town,
        state: stateFor('', u.pin),
        pin: u.pin,
        isDefault: true,
      })
    }
  }
  return u.addresses
}

function syncDefaultAddress(u) {
  const list = ensureUserAddresses(u)
  if (list.length === 0) {
    Object.assign(u, { address: '', town: '', pin: '' })
    return
  }
  let def = list.find((a) => a.isDefault)
  if (!def) {
    def = list[0]
    def.isDefault = true
  }
  // The account keeps its own name and number: a delivery address can be a friend's, and the account's number can open it.
  u.address = def.address
  u.town = def.town
  u.pin = def.pin
}

function publicUser(u) {
  if (!u) return null
  const addresses = [...ensureUserAddresses(u)].sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)) || b.id - a.id)
  return {
    id: u.id,
    email: isPhoneAccountEmail(u.email) ? '' : u.email,
    role: u.role,
    fullName: u.fullName || '',
    phone: u.phone || '',
    phoneVerified: Boolean(u.phoneVerifiedAt),
    address: u.address || '',
    town: u.town || '',
    pin: u.pin || '',
    addresses,
  }
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (chunk) => { chunks.push(chunk) })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

async function readJson(req) {
  const raw = await readRawBody(req)
  if (!raw.trim()) return {}
  return JSON.parse(raw)
}

function validateCustomerDetails(body) {
  const pin = text(body.pin)
  const data = {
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
  if (data.name.length < 2) return { error: 'Please enter your full name.' }
  if (!isMobile(data.phone)) return { error: 'Please enter a valid 10-digit mobile number for courier updates.' }
  if (data.address.length < 5) return { error: 'Please enter your house/street delivery address.' }
  if (data.town.length < 2) return { error: 'Please enter your town or city.' }
  if (!isValidPincode(pin)) return { error: 'Please enter a valid 6-digit PIN code.' }
  if (data.email && !isEmail(data.email)) return { error: 'Please enter a valid email address.' }
  for (const [key, label, max] of [['name', 'name', 120], ['address', 'address', 500], ['town', 'town', 120], ['state', 'state', 80], ['gift', 'gift tag', 160], ['note', 'delivery note', 500]]) {
    if (data[key].length > max) return { error: `Your ${label} is too long. Please keep it under ${max} letters.` }
  }
  return { data }
}

/** Checks the bag against the catalog and works out weight and box. Prices from the browser are never used. */
function readCart(db, items, needPrices = true) {
  if (!Array.isArray(items) || items.length === 0) return { error: 'Your bag is empty.', status: 400 }
  const wanted = new Map()
  for (const it of items) {
    const qty = Math.trunc(Number(it?.qty) || 0)
    if (!it?.sku || qty < 1) return { error: 'One item in your bag has no quantity. Please remove it and add it again.', status: 400 }
    wanted.set(it.sku, (wanted.get(it.sku) || 0) + qty)
  }
  if (wanted.size > 100 || Math.max(...wanted.values()) > 50) {
    return { error: 'You can order up to 50 of one product online. For more, please message JiaJan on WhatsApp.', status: 400 }
  }
  const skuMap = buildSkuLookup(db)
  const snapshot = []
  let subtotal = 0
  for (const [sku, qty] of wanted) {
    const hit = skuMap.get(sku)
    const label = hit ? `${hit.product.name} (${hit.variant.weight})` : 'A product in your bag'
    const stop = (why) => ({ error: `${label} ${why} Please remove it from your bag.`, sku, status: 400 })
    if (!hit || !hit.product.isActive) return stop('is no longer sold.')
    if (hit.variant.inStock === false) return stop('is out of stock now.')
    const unpriced = hit.variant.price === null || hit.variant.price === undefined
    if (unpriced && needPrices) return stop('does not have an online price yet.')
    const price = unpriced ? 0 : Math.round(Number(hit.variant.price))
    subtotal += price * qty
    snapshot.push({ sku, slug: hit.product.slug, name: hit.product.name, weight: hit.variant.weight, qty, price, weightGrams: hit.variant.shipping.weightGrams })
  }
  const metrics = calculateParcelMetrics(
    snapshot.map((it) => ({ qty: it.qty, shipping: skuMap.get(it.sku).variant.shipping })),
    { tareGrams: db.shippingSettings.packagingTareGrams },
  )
  return { data: { snapshot, subtotal, metrics } }
}

/** Delivery fee for this bag and PIN. The bag screen and the checkout both ask here. */
async function quoteDelivery(courier, db, cart, pin, cod) {
  const settings = db.shippingSettings
  const ask = (withCod) => courier.rate({
    pickupPostcode: settings.pickupPincode,
    deliveryPostcode: pin,
    weight: cart.metrics.appliedWeightKg,
    cod: withCod,
    length: cart.metrics.dimensions.length,
    breadth: cart.metrics.dimensions.breadth,
    height: cart.metrics.dimensions.height,
    courierMode: settings.courierMode,
  })
  const q = await ask(cod)
  if (!q.serviceable) {
    const prepaidAvailable = cod && (await ask(false)).serviceable
    return {
      serviceable: false,
      prepaidAvailable,
      message: prepaidAvailable
        ? `Cash on Delivery is not available to PIN ${pin}. Please choose Pay Online, we do deliver there.`
        : `Sorry, no courier delivers to PIN ${pin} right now. Please check the PIN or try another address.`,
    }
  }
  const freeApplied = settings.freeShippingThreshold > 0 && cart.subtotal >= settings.freeShippingThreshold
  return { ...q, fee: freeApplied ? 0 : q.rate, freeApplied }
}

function sendJson(res, payload, status = 200, extraHeaders = {}) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v)
  res.end(JSON.stringify(payload))
}

function getSessionUser(req, db) {
  const sid = parseCookies(req)[COOKIE_NAME]
  const userId = sid && db.sessions ? db.sessions[sid] : null
  if (!userId) return null
  return db.users.find((u) => u.id === userId) || null
}

function setSessionCookie(db, userId) {
  const sid = crypto.randomBytes(24).toString('hex')
  if (!db.sessions || typeof db.sessions !== 'object') db.sessions = {}
  db.sessions[sid] = userId
  saveDb(db)
  return `${COOKIE_NAME}=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${365 * 86400}`
}

/** An account made only by a WhatsApp code, with nothing saved in it. */
const isEmptyPhoneAccount = (db, user) => isPhoneAccountEmail(user.email) && !user.addresses?.length
  && ![...(db.orders || []), ...(db.reviews || [])].some((x) => x.userId === user.id)

/** The account a WhatsApp code opens: the one that proved this number, else the oldest one registered with it. */
function accountFor(db, phone) {
  const all = db.users.filter((u) => phone10(u.phone) === phone || u.email === phoneAccountEmail(phone)).sort((a, b) => a.id - b.id)
  const proven = all.find((u) => u.phoneVerifiedAt && phone10(u.phone) === phone)
  const typed = all.filter((u) => !u.phoneVerifiedAt)
  const registered = typed.find((u) => u.role !== 'admin') ?? typed[0]
  if (!proven) return registered ?? all[0] ?? null
  // Before, the code made a second, empty account next to the registered one. Then the registered one opens.
  return registered && registered.id < proven.id && isEmptyPhoneAccount(db, proven) ? registered : proven
}

const HAS_ACCOUNT = 'You already have an account with this email or mobile number. Please sign in, or choose "Continue as guest".'

/** "Register & save" at checkout: only checks. The account is made together with the order. */
function newAccountDetails(env, db, user, body, cust) {
  if (user || !body.createAccount) return {}
  const password = String(body.accountPassword || '')
  if (password && password.length < 6) return { error: 'Password must be at least 6 characters.', status: 400 }
  const email = cust.email || phoneAccountEmail(cust.phone)
  if (isAdminEmail(env, email)) return { error: 'This email is kept for the shop owner. Please use another email or continue as guest.', status: 409 }
  if (db.users.some((u) => u.email === email || phone10(u.phone) === cust.phone)) return { error: HAS_ACCOUNT, status: 409 }
  return { account: { email, password: password || crypto.randomBytes(24).toString('hex') } }
}

async function createAccount(db, account, cust) {
  const user = {
    id: db.nextUserId++,
    email: account.email,
    passwordHash: await hashPassword(account.password),
    role: 'customer',
    fullName: cust.name,
    phone: cust.phone,
    address: cust.address,
    town: cust.town,
    pin: cust.pin,
    addresses: [{ id: 1, label: 'Home', fullName: cust.name, phone: cust.phone, address: cust.address, town: cust.town, state: cust.state, pin: cust.pin, isDefault: true }],
    createdAt: new Date().toISOString(),
  }
  db.users.push(user)
  return user
}

function buildSkuLookup(db) {
  const map = new Map()
  for (const p of db.products) {
    for (const v of p.variants) {
      map.set(v.sku, { product: p, variant: v })
    }
  }
  return map
}

export function createLocalApiMiddleware(env) {
  const handle = createHandler(env)
  // The data is one file, so requests that can change it take turns.
  let last = Promise.resolve()
  return (req, res, next) => {
    const pathname = (req.url || '').split('?')[0]
    if (!pathname.startsWith('/api/') || pathname === '/api/products' || pathname === '/api/shipping-rate') return handle(req, res, next)
    last = last.then(() => handle(req, res, next)).catch(() => {})
    return last
  }
}

function createHandler(env) {
  const courier = createCourier(env)
  return async (req, res, next) => {
    const pathname = (req.url || '').split('?')[0]
    if (!pathname.startsWith('/api/')) return next()

    try {
      const db = await loadDb(env)

      // 1. GET /api/products
      if (pathname === '/api/products' && req.method === 'GET') {
        return sendJson(res, {
          products: db.products.filter((p) => p.isActive),
          shippingSettings: {
            pickupPincode: db.shippingSettings.pickupPincode,
            packagingTareGrams: db.shippingSettings.packagingTareGrams,
            freeShippingThreshold: db.shippingSettings.freeShippingThreshold,
            codEnabled: db.shippingSettings.codEnabled,
          },
        })
      }

      // 2. POST /api/shipping-rate
      if (pathname === '/api/shipping-rate' && req.method === 'POST') {
        const body = await readJson(req)
        const pin = String(body.deliveryPostcode || '').trim()
        if (!isValidPincode(pin)) {
          return sendJson(res, { error: 'Please enter a valid 6-digit Indian PIN code.' }, 400)
        }
        const { data: cart, status, ...problem } = readCart(db, body.items, false)
        if (!cart) return sendJson(res, problem, status)

        const settings = db.shippingSettings
        try {
          const quote = await quoteDelivery(courier, db, cart, pin, Boolean(settings.codEnabled && body.cod))
          if (!quote.serviceable) return sendJson(res, { ...quote, ...cart.metrics })
          return sendJson(res, {
            serviceable: true,
            rate: quote.fee,
            baseRate: quote.rate,
            freeShippingApplied: quote.freeApplied,
            freeShippingThreshold: settings.freeShippingThreshold,
            courierName: quote.courierName,
            etd: quote.etd,
            estimatedDays: quote.estimatedDays,
            ...cart.metrics,
            codEnabled: settings.codEnabled,
          })
        } catch (err) {
          if (err.code === 'SHIPROCKET_NOT_CONFIGURED') {
            return sendJson(res, {
              serviceable: null,
              unconfigured: true,
              message: 'Add SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD in .env to fetch live courier rates.',
            }, 503)
          }
          return sendJson(res, {
            serviceable: null,
            busy: true,
            error: 'Could not get the delivery fee from the courier just now. Please try again in a minute.',
            detail: err.message,
          }, 502)
        }
      }

      // 3. /api/auth
      if (pathname === '/api/auth') {
        if (req.method === 'GET') {
          return sendJson(res, { user: publicUser(getSessionUser(req, db)), otp: { email: true, phone: true } }) // the page shows the code itself when it cannot be sent
        }
        if (req.method !== 'POST') return sendJson(res, { error: 'Method not allowed' }, 405)

        const body = await readJson(req)
        const action = String(body.action || '')

        if (action === 'logout') {
          const sid = parseCookies(req)[COOKIE_NAME]
          if (sid && db.sessions && db.sessions[sid]) {
            delete db.sessions[sid]
            saveDb(db)
          }
          return sendJson(res, { ok: true, user: null }, 200, {
            'Set-Cookie': `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
          })
        }

        if (action === 'signup') {
          const email = String(body.email || '').trim().toLowerCase()
          const password = String(body.password || '')
          const fullName = String(body.fullName || '').trim()
          const phone = phone10(body.phone)
          const address = String(body.address || '').trim()
          const town = String(body.town || '').trim()
          const pin = String(body.pin || '').trim()

          if (!isEmail(email)) return sendJson(res, { error: 'Please enter a valid email address.' }, 400)
          if (password.length < 6) return sendJson(res, { error: 'Password must be at least 6 characters.' }, 400)
          if (fullName.length < 2) return sendJson(res, { error: 'Please enter your name.' }, 400)
          if (phone && !isMobile(phone)) return sendJson(res, { error: 'Please enter a valid 10-digit mobile number, or leave it empty.' }, 400)
          if (pin && !isValidPincode(pin)) return sendJson(res, { error: 'PIN code must be 6 digits.' }, 400)
          if (isAdminEmail(env, email)) return sendJson(res, { error: 'This email is kept for the shop owner.' }, 403)
          if (db.users.some((u) => u.email === email)) return sendJson(res, { error: 'An account with this email already exists.' }, 409)

          const by = body.verifyBy === 'phone' ? 'phone' : 'email'
          if (by === 'phone' && !phone) return sendJson(res, { error: 'Please enter your WhatsApp number. The OTP goes there.' }, 400)
          const holder = phone && db.users.find((u) => u.phoneVerifiedAt && phone10(u.phone) === phone)
          if (holder && !isPhoneAccountEmail(holder.email)) return sendJson(res, { error: 'This mobile number already has an account. Please sign in, or leave the number empty.' }, 409)
          if (holder && by !== 'phone') return sendJson(res, { error: 'This mobile number already has an account. Choose WhatsApp OTP to add your email to it, or leave the number empty.' }, 409)

          const to = by === 'phone' ? phone : email
          const code = String(body.code || '').replace(/\D/g, '')
          if (!code) {
            const sent = by === 'phone'
              ? await sendCode(phone, { name: 'number', minutes: 5 }, (otp) => sendWhatsAppLoginOtp(env, phone, otp))
              : await sendCode(email, { name: 'email', minutes: 10 }, async (otp) => (isEmailConfigured(env) ? sendSignupCode(env, email, otp, 10) : { ok: false, unconfigured: true }))
            return sendJson(res, sent.status ? sent.body : { needsCode: true, by, to, ...sent.body }, sent.status || 202)
          }
          const problem = await codeProblem(to, code, by === 'phone' ? 'WhatsApp' : 'your email')
          if (problem) return sendJson(res, problem.body, problem.status)

          // Until now this person used only the number: that account goes on with the email and password, so its orders and addresses stay.
          let user = by === 'phone' ? holder ?? db.users.find((u) => u.email === phoneAccountEmail(phone) && !u.phoneVerifiedAt) : null
          if (user) {
            for (const [sid, id] of Object.entries(db.sessions || {})) if (id === user.id) delete db.sessions[sid]
          } else {
            user = { id: db.nextUserId++, role: 'customer', createdAt: new Date().toISOString() }
            db.users.push(user)
          }
          Object.assign(user, { email, passwordHash: await hashPassword(password), fullName, phone }, user.town ? {} : { address, town, pin })
          if (by === 'phone') user.phoneVerifiedAt = new Date().toISOString()
          const cookie = setSessionCookie(db, user.id)
          return sendJson(res, { user: publicUser(user) }, 201, { 'Set-Cookie': cookie })
        }

        if (action === 'login') {
          const email = String(body.email || '').trim().toLowerCase()
          const password = String(body.password || '')
          const user = db.users.find((u) => u.email === email)
          if (!user || !(await checkPassword(password, user.passwordHash))) {
            return sendJson(res, { error: 'Incorrect email or password.' }, 401)
          }
          const cookie = setSessionCookie(db, user.id)
          return sendJson(res, { user: publicUser(user) }, 200, { 'Set-Cookie': cookie })
        }

        if (action === 'send-whatsapp-otp') {
          const phone = phone10(body.phone)
          if (!isMobile(phone)) {
            return sendJson(res, { error: 'Please enter a valid 10-digit WhatsApp mobile number.' }, 400)
          }
          const sent = await sendCode(phone, { name: 'number', minutes: 5 }, (otp) => sendWhatsAppLoginOtp(env, phone, otp))
          if (sent.status) return sendJson(res, sent.body, sent.status)
          return sendJson(res, { ok: true, phone, isExistingUser: Boolean(accountFor(db, phone)), ...sent.body })
        }

        if (action === 'verify-whatsapp-otp') {
          const phone = phone10(body.phone)
          const otp = String(body.otp || '').replace(/\D/g, '')
          const fullName = String(body.fullName || '').trim()
          if (!isMobile(phone) || otp.length !== 6) {
            return sendJson(res, { error: 'Enter a valid 10-digit mobile number and 6-digit OTP.' }, 400)
          }
          const problem = await codeProblem(phone, otp, 'WhatsApp')
          if (problem) return sendJson(res, problem.body, problem.status)

          const me = getSessionUser(req, db)
          if (me) {
            const other = db.users.find((u) => u.phoneVerifiedAt && phone10(u.phone) === phone && u.id !== me.id)
            if (other) {
              if (!isEmptyPhoneAccount(db, other)) {
                return sendJson(res, { error: 'This number already has its own account. Sign out, then sign in with WhatsApp to open it.' }, 409)
              }
              other.phone = ''
              delete other.phoneVerifiedAt
            }
            me.phone = phone
            me.phoneVerifiedAt = new Date().toISOString()
            saveDb(db)
            return sendJson(res, { user: publicUser(me) })
          }
          let user = accountFor(db, phone)
          if (user?.role === 'admin' && !user.phoneVerifiedAt) {
            return sendJson(res, { error: "This number is on the shop owner's account. Please sign in with email and password, then confirm this number there once." }, 403)
          }
          // Registered with email: it opens, but its number stays unproven. So whoever typed in a stranger's number never gets that person's guest orders.
          if (!user || (isPhoneAccountEmail(user.email) && !(user.phoneVerifiedAt && phone10(user.phone) === phone))) {
            const email = phoneAccountEmail(phone)
            const passwordHash = await hashPassword(crypto.randomBytes(24).toString('hex'))
            if (user) {
              // Made at checkout but never proven: from now on only the holder of the number gets in.
              user.passwordHash = passwordHash
              for (const [sid, id] of Object.entries(db.sessions || {})) if (id === user.id) delete db.sessions[sid]
            } else {
              user = { id: db.nextUserId++, email, passwordHash, role: 'customer', fullName: '', address: '', town: '', pin: '', createdAt: new Date().toISOString() }
              db.users.push(user)
            }
            user.phone = phone
            user.phoneVerifiedAt = new Date().toISOString()
          }
          if (!user.fullName || user.fullName.startsWith('JiaJan Customer ')) {
            user.fullName = fullName.length >= 2 ? fullName : user.fullName || `JiaJan Customer ${phone.slice(-4)}`
          }

          const cookie = setSessionCookie(db, user.id)
          return sendJson(res, { user: publicUser(user) }, 200, { 'Set-Cookie': cookie })
        }

        if (action === 'save-address') {
          const user = getSessionUser(req, db)
          if (!user) return sendJson(res, { error: 'Please sign in first.' }, 401)
          const label = String(body.label || 'Home').trim() || 'Home'
          const fullName = String(body.fullName || '').trim()
          const phone = phone10(body.phone || '')
          const address = String(body.address || '').trim()
          const town = String(body.town || '').trim()
          const pin = String(body.pin || '').trim()
          const state = stateFor(String(body.state || '').trim(), pin)

          if (fullName.length < 2) return sendJson(res, { error: 'Enter recipient full name.' }, 400)
          if (!isMobile(phone)) return sendJson(res, { error: 'Enter a valid 10-digit mobile number.' }, 400)
          if (address.length < 5) return sendJson(res, { error: 'Enter house / street address.' }, 400)
          if (town.length < 2) return sendJson(res, { error: 'Enter town or city.' }, 400)
          if (!isValidPincode(pin)) return sendJson(res, { error: 'Enter a valid 6-digit PIN code.' }, 400)

          const list = ensureUserAddresses(user)
          const makeDefault = Boolean(body.isDefault) || list.length === 0
          if (makeDefault) list.forEach((a) => { a.isDefault = false })

          const addrId = body.id ? Number(body.id) : null
          const existing = addrId ? list.find((a) => a.id === addrId) : null
          if (existing) {
            existing.label = label
            existing.fullName = fullName
            existing.phone = phone
            existing.address = address
            existing.town = town
            existing.state = state
            existing.pin = pin
            if (makeDefault) existing.isDefault = true
          } else {
            const nextId = list.reduce((m, a) => Math.max(m, a.id), 0) + 1
            list.push({ id: nextId, label, fullName, phone, address, town, state, pin, isDefault: makeDefault })
          }
          syncDefaultAddress(user)
          saveDb(db)
          return sendJson(res, { user: publicUser(user) })
        }

        if (action === 'delete-address') {
          const user = getSessionUser(req, db)
          if (!user) return sendJson(res, { error: 'Please sign in first.' }, 401)
          const addrId = Number(body.id)
          user.addresses = ensureUserAddresses(user).filter((a) => a.id !== addrId)
          syncDefaultAddress(user)
          saveDb(db)
          return sendJson(res, { user: publicUser(user) })
        }

        if (action === 'set-default-address') {
          const user = getSessionUser(req, db)
          if (!user) return sendJson(res, { error: 'Please sign in first.' }, 401)
          const addrId = Number(body.id)
          ensureUserAddresses(user).forEach((a) => { a.isDefault = a.id === addrId })
          syncDefaultAddress(user)
          saveDb(db)
          return sendJson(res, { user: publicUser(user) })
        }

        if (action === 'profile') {
          const user = getSessionUser(req, db)
          if (!user) return sendJson(res, { error: 'Please sign in first.' }, 401)
          const fullName = String(body.fullName || '').trim()
          const pin = String(body.pin || '').trim()
          if (fullName.length < 2) return sendJson(res, { error: 'Enter your name.' }, 400)
          if (pin && !isValidPincode(pin)) return sendJson(res, { error: 'Enter a valid 6-digit PIN code.' }, 400)

          const phone = phone10(body.phone)
          if (phone !== phone10(user.phone) && (user.phoneVerifiedAt || phone)) {
            return sendJson(res, { error: 'To change your number, please confirm the new one with a WhatsApp code.' }, 400)
          }
          user.fullName = fullName
          user.phone = phone
          user.address = String(body.address || '').trim()
          user.town = String(body.town || '').trim()
          user.pin = pin
          saveDb(db)
          return sendJson(res, { user: publicUser(user) })
        }

        return sendJson(res, { error: 'Unknown auth action.' }, 400)
      }

      // 4. /api/orders
      if (pathname === '/api/orders') {
        const user = getSessionUser(req, db)
        if (req.method === 'GET') {
          const reqUrl = new URL(req.url, 'http://localhost')
          const orderParam = (reqUrl.searchParams.get('order') || '').trim()

          if (orderParam) {
            const order = db.orders.find((o) => o.orderNumber === orderParam)
            if (!order) return sendJson(res, { error: 'Order not found.' }, 404)

            const isAdmin = user?.role === 'admin'
            const hasLink = Boolean(orderByReceipt(env, db, orderParam, (reqUrl.searchParams.get('token') || '').trim()))
            const isOwner = isOwnOrder(user, order)
            if (!isAdmin && !isOwner && !hasLink) {
              return sendJson(res, { error: 'Please sign in to view this order.' }, 403)
            }

            let tracking = null
            if (reqUrl.searchParams.get('track') && order.awbCode) {
              tracking = await courier.track(order.awbCode).catch(() => ({ available: false }))
              const next = statusFromCourier(order.status, tracking.currentStatus)
              if (next) await setOrderStatus(env, req, db, order, next)
            }
            return sendJson(res, {
              order: orderOut(env, order, isAdmin),
              tracking,
              canAdmin: isAdmin,
              canClaim: Boolean(user && !isAdmin && hasLink && !order.userId && !isOwner),
            })
          }

          if (!user) return sendJson(res, { error: 'Please sign in to view your orders.' }, 401)
          const own = db.orders.filter((o) => isOwnOrder(user, o)).reverse().slice(0, 50)
          return sendJson(res, { orders: own.map((o) => orderOut(env, o, user.role === 'admin')) })
        }
        if (req.method !== 'POST') return sendJson(res, { error: 'Method not allowed' }, 405)

        // Puts a guest order into the signed-in customer's account.
        const body = await readJson(req)
        if (body.action !== 'claim') return sendJson(res, { error: 'Unknown action.' }, 400)
        if (!user) return sendJson(res, { error: 'Please sign in first.' }, 401)
        const order = orderByReceipt(env, db, String(body.order || '').trim(), String(body.token || '').trim())
        if (!order) return sendJson(res, { error: 'This order link is not valid.' }, 403)
        if (order.userId && order.userId !== user.id) return sendJson(res, { error: 'This order is already in another account.' }, 409)
        order.userId = user.id
        saveDb(db)
        return sendJson(res, { ok: true, order: orderOut(env, order, user.role === 'admin') })
      }

      // 4b. /api/checkout (Razorpay Prepaid + Cash on Delivery + Owner WhatsApp Alert)
      if (pathname === '/api/checkout') {
        if (req.method !== 'POST') return sendJson(res, { error: 'Method not allowed' }, 405)
        const user = getSessionUser(req, db)
        const body = await readJson(req)
        const action = String(body.action || '')

        if (action === 'place-cod-order' || action === 'create-razorpay-order') {
          const isCod = action === 'place-cod-order'
          const settings = db.shippingSettings
          const { data: cust, error: custError } = validateCustomerDetails(body)
          if (custError) return sendJson(res, { error: custError }, 400)

          const paymentStart = (order, registered = false) => ({
            ok: true,
            orderNumber: order.orderNumber,
            razorpayOrderId: order.razorpayOrderId,
            amountPaise: order.grandTotal * 100,
            currency: 'INR',
            keyId: env.RAZORPAY_KEY_ID,
            subtotal: order.subtotal,
            shippingFee: order.shippingFee,
            grandTotal: order.grandTotal,
            courierName: order.courierName,
            etd: order.estimatedEtd,
            registered,
          })

          // The same request again, after a lost connection or a double tap: answer with the first order.
          const requestId = /^[A-Za-z0-9-]{12,64}$/.test(String(body.requestId || '')) ? String(body.requestId) : null
          const first = requestId && db.orders.find((o) => o.requestId === requestId)
          if (first) {
            if (first.status === 'cancelled') return sendJson(res, { error: 'This order was cancelled. Please order again.', startAgain: true }, 409)
            if (first.paymentMode === 'prepaid' && first.paymentStatus !== 'paid') return sendJson(res, paymentStart(first))
            return sendJson(res, { ok: true, alreadyDone: true, order: orderOut(env, first) })
          }

          if (isCod && !settings.codEnabled) {
            return sendJson(res, { error: 'Cash on Delivery is currently disabled. Please pay online via Razorpay.' }, 400)
          }
          const reg = newAccountDetails(env, db, user, body, cust)
          if (reg.error) return sendJson(res, { error: reg.error }, reg.status)
          const { data: cart, status: cartStatus, ...problem } = readCart(db, body.items)
          if (!cart) return sendJson(res, problem, cartStatus)
          if (cart.subtotal <= 0) return sendJson(res, { error: 'No valid priced items in your bag.' }, 400)

          let quote
          try {
            quote = await quoteDelivery(courier, db, cart, cust.pin, isCod)
          } catch (err) {
            if (err.code !== 'SHIPROCKET_NOT_CONFIGURED') {
              return sendJson(res, { error: 'We could not get the delivery fee from the courier just now. Your bag is safe, please try again in a minute.', busy: true }, 502)
            }
            quote = { serviceable: true, fee: 0, courierName: 'Standard Courier' }
          }
          if (!quote.serviceable) return sendJson(res, { error: quote.message, prepaidAvailable: quote.prepaidAvailable }, 400)

          const grandTotal = cart.subtotal + quote.fee
          if (body.expectedTotal !== undefined && Number(body.expectedTotal) !== grandTotal) {
            return sendJson(res, {
              error: `The total is now Rs.${grandTotal} (delivery Rs.${quote.fee}). Please check it and confirm again.`,
              totalChanged: true,
              subtotal: cart.subtotal,
              shippingFee: quote.fee,
              grandTotal,
            }, 409)
          }

          const orderNumber = newOrderNumber()
          let razorpayOrderId = null
          if (!isCod) {
            try {
              razorpayOrderId = await createRazorpayOrder(env, grandTotal * 100, orderNumber, { order_number: orderNumber, customer_name: cust.name, pin: cust.pin })
            } catch (err) {
              if (err.code === 'RAZORPAY_NOT_CONFIGURED') {
                return sendJson(res, {
                  unconfigured: true,
                  error: 'Razorpay API keys are not configured yet. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in .env (or use Cash on Delivery).',
                }, 503)
              }
              return sendJson(res, { error: `Online payment could not be started just now. Nothing was charged. Please try again in a minute${settings.codEnabled ? ', or choose Cash on Delivery.' : '.'}` }, 502)
            }
          }

          const buyer = reg.account ? await createAccount(db, reg.account, cust) : user
          const order = {
            id: db.nextOrderId++,
            orderNumber,
            requestId,
            userId: buyer ? buyer.id : null,
            customerName: cust.name,
            email: cust.email,
            phone: cust.phone,
            address: cust.address,
            town: cust.town,
            state: cust.state,
            pin: cust.pin,
            giftTag: cust.gift,
            note: cust.note,
            items: cart.snapshot,
            subtotal: cart.subtotal,
            unpricedCount: 0,
            shippingFee: quote.fee,
            courierCompanyId: quote.courierCompanyId ?? null,
            courierName: quote.courierName,
            estimatedEtd: quote.etd ?? null,
            appliedWeightKg: cart.metrics.appliedWeightKg,
            parcelLengthCm: cart.metrics.dimensions.length,
            parcelBreadthCm: cart.metrics.dimensions.breadth,
            parcelHeightCm: cart.metrics.dimensions.height,
            paymentMode: isCod ? 'cod' : 'prepaid',
            paymentStatus: isCod ? 'cod_confirmed' : 'pending',
            razorpayOrderId,
            razorpayPaymentId: null,
            whatsappMsgId: null,
            whatsappNotifiedAt: null,
            shiprocketOrderId: null,
            shiprocketShipmentId: null,
            awbCode: null,
            pickupStatus: null,
            pickupScheduledDate: null,
            labelUrl: null,
            grandTotal,
            status: isCod ? 'confirmed' : 'pending',
            createdAt: new Date().toISOString(),
          }
          db.orders.push(order)
          saveDb(db)
          const headers = reg.account ? { 'Set-Cookie': setSessionCookie(db, buyer.id) } : {}
          const registered = Boolean(reg.account)
          if (!isCod) return sendJson(res, paymentStart(order, registered), 200, headers)
          sendJson(res, { ok: true, order: orderOut(env, order), registered }, 201, headers)
          return sendConfirmations(env, req, db, order)
        }

        if (action === 'verify-razorpay-payment') {
          const rzpOrderId = String(body.razorpay_order_id || '').trim()
          const rzpPaymentId = String(body.razorpay_payment_id || '').trim()
          const rzpSignature = String(body.razorpay_signature || '').trim()
          if (!rzpOrderId || !rzpPaymentId || !rzpSignature) {
            return sendJson(res, { error: 'Missing Razorpay payment verification fields.' }, 400)
          }
          const keySecret = env.RAZORPAY_KEY_SECRET
          if (!keySecret) return sendJson(res, { error: 'Razorpay secret is not configured.' }, 500)

          if (!sameSecret(hmac(keySecret, `${rzpOrderId}|${rzpPaymentId}`), rzpSignature)) {
            return sendJson(res, { error: 'Payment signature verification failed. Please contact JiaJan if money was deducted.' }, 400)
          }

          // The signature covers Razorpay's own order id, so that id alone decides which order was paid.
          const order = markPaid(db, rzpOrderId, rzpPaymentId)
          if (!order) return sendJson(res, { error: 'Order record not found.' }, 404)
          sendJson(res, { ok: true, order: orderOut(env, order) })
          if (order.status !== 'cancelled') await sendConfirmations(env, req, db, order)
          return undefined
        }

        return sendJson(res, { error: 'Unknown checkout action.' }, 400)
      }

      // 4c. /api/whatsapp-webhook (Meta verification + "Ready to Pick Up" button handler)
      if (pathname === '/api/whatsapp-webhook') {
        if (req.method === 'GET') {
          const reqUrl = new URL(req.url, 'http://localhost')
          const expected = env.WHATSAPP_VERIFY_TOKEN || 'jiajan_wa_verify_2026'
          if (reqUrl.searchParams.get('hub.mode') === 'subscribe' && reqUrl.searchParams.get('hub.verify_token') === expected) {
            res.statusCode = 200
            res.setHeader('Content-Type', 'text/plain; charset=utf-8')
            return res.end(reqUrl.searchParams.get('hub.challenge') || '')
          }
          res.statusCode = 403
          return res.end('Forbidden')
        }
        if (req.method !== 'POST') return sendJson(res, { error: 'Method not allowed' }, 405)

        const raw = await readRawBody(req)
        const appSecret = env.WHATSAPP_APP_SECRET
        if (!appSecret) return sendJson(res, { error: 'WHATSAPP_APP_SECRET is not configured.' }, 403)
        const sigHeader = String(req.headers['x-hub-signature-256'] || '')
        if (!sameSecret(sigHeader, `sha256=${hmac(appSecret, raw)}`)) return sendJson(res, { error: 'Invalid webhook signature.' }, 403)

        const handled = []
        for (const orderNumber of pressedPickupButtons(env, JSON.parse(raw || '{}'))) {
          const order = db.orders.find((o) => o.orderNumber === orderNumber)
          if (!order) continue
          try {
            handled.push(await readyToPickup(env, courier, req, db, order))
          } catch (err) {
            await sendOwnerText(env, `Could not schedule Shiprocket pickup for #${orderNumber}: ${err.message}`).catch(() => {})
            handled.push({ orderNumber, error: err.message })
          }
        }
        return sendJson(res, { ok: true, handled })
      }

      // 4d. /api/razorpay-webhook
      if (pathname === '/api/razorpay-webhook') {
        if (req.method !== 'POST') return sendJson(res, { error: 'Method not allowed' }, 405)
        const raw = await readRawBody(req)
        const secret = env.RAZORPAY_WEBHOOK_SECRET
        if (!secret) return sendJson(res, { error: 'RAZORPAY_WEBHOOK_SECRET not configured.' }, 500)
        const sig = String(req.headers['x-razorpay-signature'] || '')
        if (!sameSecret(sig, hmac(secret, raw))) return sendJson(res, { error: 'Invalid webhook signature.' }, 403)
        const event = JSON.parse(raw || '{}')
        if (event.event === 'payment.captured') {
          const payment = event?.payload?.payment?.entity || {}
          const order = markPaid(db, payment.order_id, payment.id)
          if (order && order.status !== 'cancelled') await sendConfirmations(env, req, db, order)
        }
        return sendJson(res, { ok: true })
      }

      // 5. /api/admin
      if (pathname === '/api/admin') {
        const user = getSessionUser(req, db)
        if (!user || user.role !== 'admin') {
          return sendJson(res, { error: 'Admin access required.' }, 403)
        }
        if (req.method === 'GET') {
          const params = new URL(req.url, 'http://localhost').searchParams
          const status = params.get('status') || ''
          const search = (params.get('q') || '').trim().toLowerCase()
          const before = Number(params.get('before') || 0)
          const found = db.orders.filter((o) => (
            (!status || o.status === status)
            && (!before || o.id < before)
            && (!search || [o.orderNumber, o.customerName, o.phone, o.pin, o.awbCode].some((v) => String(v || '').toLowerCase().includes(search)))
          )).reverse()
          const byStatus = {}
          for (const o of db.orders) byStatus[o.status] = (byStatus[o.status] || 0) + 1
          const list = {
            orders: found.slice(0, 100).map((o) => orderOut(env, o, true)),
            moreOrders: found.length > 100,
            orderStats: {
              total: db.orders.length,
              byStatus,
              revenue: db.orders
                .filter((o) => o.status !== 'cancelled' && ['paid', 'cod_confirmed'].includes(o.paymentStatus))
                .reduce((sum, o) => sum + Number(o.grandTotal ?? o.subtotal ?? 0), 0),
            },
          }
          if (params.get('view') === 'orders') return sendJson(res, list)
          return sendJson(res, {
            ...list,
            products: db.products,
            shippingSettings: db.shippingSettings,
            integrations: {
              razorpay: Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET),
              shiprocket: Boolean(env.SHIPROCKET_EMAIL && env.SHIPROCKET_PASSWORD),
              whatsapp: isWhatsAppConfigured(env),
              whatsappTemplate: Boolean(env.WHATSAPP_ORDER_TEMPLATE),
              ownerWhatsApp: (env.OWNER_WHATSAPP_NUMBER || '917558888422'),
              email: isEmailConfigured(env),
            },
          })
        }
        if (req.method !== 'POST') return sendJson(res, { error: 'Method not allowed' }, 405)

        const body = await readJson(req)
        const action = String(body.action || '')

        if (action === 'save-variants-bulk') {
          const rows = Array.isArray(body.variants) ? body.variants : []
          const skuMap = buildSkuLookup(db)
          let updated = 0
          for (const r of rows) {
            const hit = skuMap.get(r.sku)
            if (!hit) continue
            hit.variant.weight = String(r.weight || hit.variant.weight).trim()
            hit.variant.price = (r.price === '' || r.price === null || r.price === undefined) ? null : Math.max(0, Math.round(Number(r.price)))
            hit.variant.inStock = Boolean(r.inStock)
            hit.variant.shipping = {
              weightGrams: Math.max(1, Math.round(Number(r.weightGrams) || 150)),
              length: Math.max(0.5, Number(r.length) || 10),
              breadth: Math.max(0.5, Number(r.breadth) || 8),
              height: Math.max(0.5, Number(r.height) || 5),
            }
            updated++
          }
          saveDb(db)
          return sendJson(res, { ok: true, updated })
        }

        if (action === 'save-product') {
          const p = body.product
          const existing = db.products.find((x) => x.slug === p?.slug)
          if (!existing) return sendJson(res, { error: 'Product not found.' }, 404)
          existing.name = String(p.name || existing.name).trim()
          existing.short = String(p.short || '').trim() || null
          existing.range = String(p.range || existing.range)
          existing.type = String(p.type || existing.type).trim()
          existing.tagline = String(p.tagline || '').trim()
          existing.about = String(p.about || '').trim() || null
          existing.color = String(p.color || existing.color)
          existing.isActive = Boolean(p.isActive)
          existing.plants = Array.isArray(p.plants) ? p.plants.filter(Boolean) : existing.plants
          existing.claims = Array.isArray(p.claims) ? p.claims.filter(Boolean) : existing.claims
          existing.details = Array.isArray(p.details) ? p.details : existing.details
          if (p.media?.bg) existing.media.bg = p.media.bg
          if (Array.isArray(p.variants)) {
            existing.variants = p.variants.map((v) => ({
              sku: String(v.sku).trim(),
              weight: String(v.weight || '100 g').trim(),
              price: (v.price === '' || v.price === null || v.price === undefined) ? null : Math.max(0, Math.round(Number(v.price))),
              view: v.view || null,
              inStock: v.inStock !== false,
              shipping: {
                weightGrams: Math.max(1, Math.round(Number(v.shipping?.weightGrams) || 150)),
                length: Math.max(0.5, Number(v.shipping?.length) || 10),
                breadth: Math.max(0.5, Number(v.shipping?.breadth) || 8),
                height: Math.max(0.5, Number(v.shipping?.height) || 5),
              },
            }))
          }
          saveDb(db)
          return sendJson(res, { ok: true })
        }

        if (action === 'delete-product' || action === 'delete-size') {
          const product = db.products.find((x) => x.slug === body.slug)
          if (!product) return sendJson(res, { error: 'Product not found.' }, 404)
          if (action === 'delete-product') db.products = db.products.filter((x) => x !== product)
          else {
            const gone = product.variants.find((v) => v.sku === body.sku)
            if (!gone) return sendJson(res, { error: 'Size not found.' }, 404)
            if (product.variants.length === 1) return sendJson(res, { error: 'This is the only size. Delete the whole product instead.' }, 400)
            product.variants = product.variants.filter((v) => v !== gone)
            if (gone.view && gone.view !== product.media.main && !product.variants.some((v) => v.view === gone.view)) {
              product.media.views = product.media.views.filter((m) => m.id !== gone.view)
            }
          }
          saveDb(db)
          return sendJson(res, { ok: true })
        }

        if (action === 'create-product') {
          const p = body.product || {}
          const name = String(p.name || '').trim()
          if (!name) return sendJson(res, { error: 'Product name is required.' }, 400)
          const slug = String(p.slug || name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
          if (!slug || db.products.some((x) => x.slug === slug)) {
            return sendJson(res, { error: 'Slug already exists or is invalid.' }, 400)
          }
          const range = String(p.range || 'soap')
          const newProd = {
            id: db.nextProductId++,
            slug,
            name,
            short: null,
            kind: range === 'lips' ? 'tint' : range,
            range,
            type: String(p.type || 'Herbal Bar').trim(),
            tagline: String(p.tagline || '').trim(),
            about: String(p.about || '').trim() || null,
            color: String(p.color || '#5E3523'),
            isActive: true,
            sortOrder: db.products.length + 1,
            plants: [],
            claims: [],
            details: [['Made', 'Handmade at home']],
            variants: [
              {
                sku: `${range}-${slug}`,
                weight: String(p.weight || '100 g').trim(),
                price: (p.price === '' || p.price === null || p.price === undefined) ? null : Math.max(0, Math.round(Number(p.price))),
                view: null,
                inStock: true,
                shipping: {
                  weightGrams: Math.max(1, Math.round(Number(p.weightGrams) || 115)),
                  length: Math.max(0.5, Number(p.length) || 8.5),
                  breadth: Math.max(0.5, Number(p.breadth) || 6.5),
                  height: Math.max(0.5, Number(p.height) || 3.0),
                },
              },
            ],
            media: { bg: String(p.bgColor || '#F6EFED'), main: null, cutout: null, film: false, views: [] },
          }
          db.products.push(newProd)
          saveDb(db)
          return sendJson(res, { ok: true, slug }, 201)
        }

        if (action === 'upload-image-base64') {
          const slug = String(body.slug || '').replace(/[^a-z0-9-]/g, '')
          const viewId = String(body.viewId || 'front').replace(/[^a-z0-9_-]/g, '')
          const label = String(body.label || 'Photo').trim() || 'Photo'
          const dataUrl = String(body.dataUrl || '')
          const isMain = Boolean(body.isMain)
          const prod = db.products.find((x) => x.slug === slug)
          if (!prod) return sendJson(res, { error: 'Product not found.' }, 404)
          const match = dataUrl.match(/^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/)
          if (!match) return sendJson(res, { error: 'Only JPG, PNG, or WebP images are allowed.' }, 400)
          const ext = match[1] === 'jpeg' ? 'jpg' : match[1]
          const buf = Buffer.from(match[2], 'base64')
          if (buf.length > 6 * 1024 * 1024) return sendJson(res, { error: 'Image must be under 6 MB.' }, 400)

          const dir = `public/media/products/${slug}`
          mkdirSync(dir, { recursive: true })
          const filename = `jiajan-${slug}-${viewId}-${Date.now()}.${ext}`
          writeFileSync(`${dir}/${filename}`, buf)
          const url = `/media/products/${slug}/${filename}`

          const existingView = prod.media.views.find((v) => v.id === viewId)
          if (existingView) {
            existingView.label = label
            existingView.url960 = url
            existingView.url480 = url
          } else {
            prod.media.views.push({ id: viewId, label, url960: url, url480: url })
          }
          if (isMain || !prod.media.main) prod.media.main = viewId
          saveDb(db)
          return sendJson(res, { ok: true, url })
        }

        if (action === 'update-order-status') {
          const order = db.orders.find((o) => o.id === Number(body.id))
          if (!order) return sendJson(res, { error: 'Order not found.' }, 404)
          const allowed = ['pending', 'confirmed', 'ready_to_pickup', 'shipped', 'delivered', 'cancelled']
          if (!allowed.includes(body.status)) return sendJson(res, { error: 'Invalid status.' }, 400)
          return sendJson(res, { ok: true, ...(await setOrderStatus(env, req, db, order, body.status)) })
        }

        if (action === 'send-review-whatsapp') {
          const order = db.orders.find((o) => o.id === Number(body.id))
          if (!order) return sendJson(res, { error: 'Order not found.' }, 404)
          const orderUrl = buildOrderUrl(env, req, order.orderNumber)
          const reviewLinks = reviewLinksFor(env, req, db, order)
          const reviewWaUrl = deliveredReviewWaUrl(order, orderUrl, reviewLinks)
          const wa = await sendCustomerOrderWhatsApp(env, order, orderUrl, 'delivered', reviewLinks).catch((err) => ({ ok: false, error: err.message }))
          return sendJson(res, {
            ok: true,
            sent: Boolean(wa?.ok),
            unconfigured: Boolean(wa?.unconfigured),
            skipped: Boolean(wa?.skipped),
            error: wa?.error || null,
            reviewWaUrl,
            reviewLinks,
          })
        }

        if (action === 'ready-to-pickup') {
          const order = db.orders.find((o) => o.id === Number(body.id))
          if (!order) return sendJson(res, { error: 'Order not found.' }, 404)
          try {
            return sendJson(res, await readyToPickup(env, courier, req, db, order))
          } catch (err) {
            if (err.code === 'SHIPROCKET_NOT_CONFIGURED') {
              return sendJson(res, {
                unconfigured: true,
                error: 'Add SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD in .env to notify Shiprocket for pickup.',
              }, 503)
            }
            return sendJson(res, { error: err.message }, 502)
          }
        }

        if (action === 'resend-whatsapp') {
          const order = db.orders.find((o) => o.id === Number(body.id))
          if (!order) return sendJson(res, { error: 'Order not found.' }, 404)
          const wa = await sendOwnerOrderAlert(env, order)
          if (!wa.ok) {
            return sendJson(res, { error: wa.error || 'Could not send WhatsApp notification.' }, wa.unconfigured ? 503 : 502)
          }
          order.whatsappMsgId = wa.messageId || null
          order.whatsappNotifiedAt = new Date().toISOString()
          saveDb(db)
          return sendJson(res, { ok: true, messageId: wa.messageId || null })
        }

        if (action === 'save-shipping-settings') {
          const s = body.settings || {}
          const pin = String(s.pickupPincode || '683550').trim()
          if (!isValidPincode(pin)) return sendJson(res, { error: 'Pickup PIN must be 6 digits.' }, 400)
          db.shippingSettings = {
            pickupPincode: pin,
            packagingTareGrams: Math.max(0, Math.round(Number(s.packagingTareGrams) || 0)),
            freeShippingThreshold: Math.max(0, Math.round(Number(s.freeShippingThreshold) || 0)),
            courierMode: s.courierMode === 'recommended' ? 'recommended' : 'cheapest',
            codEnabled: Boolean(s.codEnabled),
          }
          saveDb(db)
          return sendJson(res, { ok: true })
        }

        return sendJson(res, { error: 'Unknown admin action.' }, 400)
      }

      // Verified buyer product reviews (/api/reviews)
      if (pathname === '/api/reviews') {
        if (!Array.isArray(db.reviews)) db.reviews = []
        const user = getSessionUser(req, db)
        // A delivered order with this product unlocks the review; otherwise the newest one on its way is returned.
        const orderForReview = (slug, receipt) => {
          if (!user) return null
          const skuSet = new Set((db.products.find((p) => p.slug === slug)?.variants || []).map((v) => v.sku))
          const orders = db.orders.filter((o) => isOwnOrder(user, o) || (o === receipt && !o.userId)).reverse()
            .filter((o) => o.status !== 'cancelled' && ['paid', 'cod_confirmed'].includes(o.paymentStatus))
            .filter((o) => (o.items || []).some((it) => it.slug === slug || skuSet.has(it.sku)))
          return orders.find((o) => o.status === 'delivered')
            || orders.find((o) => ['confirmed', 'ready_to_pickup', 'shipped'].includes(o.status))
            || null
        }

        const buildPayload = (slug, receipt) => {
          const list = db.reviews
            .filter((r) => r.productSlug === slug)
            .sort((a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime())
          const reviews = list.map((r) => ({
            id: r.id,
            productSlug: r.productSlug,
            authorName: r.authorName,
            rating: r.rating,
            title: r.title || '',
            body: r.body,
            verified: true,
            createdAt: r.createdAt,
            updatedAt: r.updatedAt || r.createdAt,
            isMine: Boolean(user && r.userId === user.id),
          }))
          const count = reviews.length
          const average = count ? Math.round((reviews.reduce((s, r) => s + r.rating, 0) / count) * 10) / 10 : 0
          const order = orderForReview(slug, receipt)
          const existingReview = reviews.find((r) => r.isMine) || null
          return {
            reviews,
            summary: { count, average },
            eligibility: {
              loggedIn: Boolean(user),
              canReview: order?.status === 'delivered' || Boolean(existingReview),
              onTheWay: Boolean(order) && order.status !== 'delivered',
              hasReviewed: Boolean(existingReview),
              orderNumber: order?.orderNumber || null,
              existingReview,
            },
          }
        }

        if (req.method === 'GET') {
          const reqUrl = new URL(req.url, 'http://localhost')
          const slug = (reqUrl.searchParams.get('product') || '').trim()
          if (!slug) return sendJson(res, { error: 'Product slug is required.' }, 400)
          const receipt = orderByReceipt(env, db, (reqUrl.searchParams.get('order') || '').trim(), (reqUrl.searchParams.get('token') || '').trim())
          return sendJson(res, buildPayload(slug, receipt))
        }

        if (req.method === 'POST') {
          if (!user) return sendJson(res, { error: 'Please sign in to write a review.' }, 401)
          const body = await readJson(req)
          const slug = String(body.productSlug || body.product || '').trim()
          const rating = Math.round(Number(body.rating))
          const title = cut(text(body.title), 140)
          const words = text(body.body)

          if (!slug) return sendJson(res, { error: 'Invalid product.' }, 400)
          if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
            return sendJson(res, { error: 'Please select a star rating between 1 and 5.' }, 400)
          }
          if (words.length < 5 || words.length > 1000) {
            return sendJson(res, { error: 'Please write a review between 5 and 1000 characters.' }, 400)
          }

          const receipt = orderByReceipt(env, db, String(body.order || '').trim(), String(body.token || '').trim())
          const order = orderForReview(slug, receipt)
          const existing = db.reviews.find((r) => r.productSlug === slug && r.userId === user.id)
          if (!existing && !order) {
            return sendJson(res, { error: 'Only customers who have ordered this product can write a review.' }, 403)
          }
          if (!existing && order.status !== 'delivered') {
            return sendJson(res, { error: 'You can write your review as soon as this order is delivered.' }, 403)
          }
          // Reviewing through the private link also puts that guest order into this account.
          if (receipt && !receipt.userId) receipt.userId = user.id

          const now = new Date().toISOString()
          const authorName = String(user.fullName || '').trim() || 'Verified Customer'
          if (existing) {
            existing.rating = rating
            existing.title = title
            existing.body = words
            existing.authorName = authorName
            if (order?.status === 'delivered') Object.assign(existing, { orderId: order.id, orderNumber: order.orderNumber })
            existing.updatedAt = now
          } else {
            const nextId = db.reviews.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1
            db.reviews.push({
              id: nextId,
              productSlug: slug,
              userId: user.id,
              orderId: order.id,
              orderNumber: order.orderNumber,
              authorName,
              rating,
              title,
              body: words,
              createdAt: now,
              updatedAt: now,
            })
          }
          saveDb(db)
          return sendJson(res, { ok: true, ...buildPayload(slug, receipt) })
        }

        return sendJson(res, { error: 'Method not allowed' }, 405)
      }

      return sendJson(res, { error: 'API endpoint not found.' }, 404)
    } catch (err) {
      return sendJson(res, { error: err.message || 'Local dev API error.' }, 500)
    }
  }
}
