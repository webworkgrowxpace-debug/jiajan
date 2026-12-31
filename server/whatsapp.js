// Messages through Meta's WhatsApp Cloud API: the owner's "Ready to Pick Up" alert, order updates and login codes.
// With an approved template a message arrives at any time; without one only within 24 hours of the person's last message.

import { cut, isMobile } from './common.js'

const ownerNumber = (env) => (env.OWNER_WHATSAPP_NUMBER || '917558888422').replace(/\D/g, '')
export const canSendWhatsApp = (env) => Boolean(env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID)
const UNCONFIGURED = { ok: false, unconfigured: true, error: 'Add WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID and OWNER_WHATSAPP_NUMBER to the server settings.' }

export const isWhatsAppConfigured = (env) => canSendWhatsApp(env) && Boolean(env.OWNER_WHATSAPP_NUMBER)

// The live server counts messages in the database. On a PC nothing is counted.
let counter = { take: async () => true, giveBack: async () => {} }
export const setMessageCounter = (other) => { counter = other }

async function send(env, to, message) {
  if (!canSendWhatsApp(env)) return UNCONFIGURED
  // No count, no message: if counting fails nothing is sent, so the limit always holds.
  try {
    if (!(await counter.take())) return { ok: false, limitReached: true, error: 'The WhatsApp messages of this month are used up. It starts again on the 1st.' }
  } catch (err) {
    return { ok: false, error: `Could not check the monthly WhatsApp limit: ${err.message}` }
  }
  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to, ...message }),
      signal: AbortSignal.timeout(10_000),
    })
    const data = (await res.json().catch(() => null)) || {}
    if (!res.ok) {
      await counter.giveBack()
      return { ok: false, status: res.status, error: data.error?.message || `Meta WhatsApp API error (HTTP ${res.status})` }
    }
    return { ok: true, messageId: data.messages?.[0]?.id || null }
  } catch (err) {
    return { ok: false, error: `WhatsApp request failed: ${err.message}` }
  }
}

const plain = (body, preview = true) => ({ type: 'text', text: { preview_url: preview, body } })

const template = (name, values, button = null) => ({
  type: 'template',
  template: {
    name,
    language: { code: 'en' },
    components: [
      { type: 'body', parameters: values.map((value) => ({ type: 'text', text: value })) },
      ...(button ? [{ type: 'button', index: '0', ...button }] : []),
    ],
  },
})

/** Meta refuses template text with line breaks or long gaps. */
const oneLine = (value, max = 400) => cut(String(value ?? '').replace(/\s+/g, ' ').trim(), max) || '-'

const totalOf = (order) => `Rs.${order.grandTotal ?? order.subtotal ?? 0}`

export async function sendOwnerOrderAlert(env, order) {
  if (!isWhatsAppConfigured(env)) return UNCONFIGURED
  const items = (order.items || []).map((it) => `${it.name} (${it.weight}) x${it.qty}`).join(', ')
  const payment = order.paymentMode === 'cod'
    ? 'Cash on Delivery (COD)'
    : `PAID via Razorpay${order.razorpayPaymentId ? ` (${order.razorpayPaymentId})` : ''}`
  const address = `${[order.address, order.town].filter(Boolean).join(', ')} - PIN ${order.pin}`
  const button = `READY_PICKUP:${order.orderNumber}`

  if (env.WHATSAPP_ORDER_TEMPLATE) {
    return send(env, ownerNumber(env), template(
      env.WHATSAPP_ORDER_TEMPLATE,
      [order.orderNumber, oneLine(`${order.customerName} (${order.phone || 'No phone'})`), oneLine(address), oneLine(items, 300), `${totalOf(order)} · ${payment}`],
      { sub_type: 'quick_reply', parameters: [{ type: 'payload', payload: button }] },
    ))
  }
  const lines = [
    `Order #${order.orderNumber}`,
    `Payment: ${payment}`,
    `Total: ${totalOf(order)} (Parcel: ${order.appliedWeightKg} kg)`,
    `Customer: ${order.customerName}${order.phone ? ` · ${order.phone}` : ''}`,
    `Address: ${address}`,
    `Items: ${items}`,
    order.courierName && `Courier: ${order.courierName}`,
    order.giftTag && `Gift tag: ${order.giftTag}`,
    order.note && `Note: ${order.note}`,
  ]
  return send(env, ownerNumber(env), {
    recipient_type: 'individual',
    type: 'interactive',
    interactive: {
      type: 'button',
      header: { type: 'text', text: 'New JiaJan Order Confirmed' },
      body: { text: cut(lines.filter(Boolean).join('\n'), 1000) },
      footer: { text: 'Pack the parcel & tap below to notify Shiprocket' },
      action: { buttons: [{ type: 'reply', reply: { id: button, title: 'Ready to Pick Up' } }] },
    },
  })
}

export async function sendOwnerText(env, body) {
  return isWhatsAppConfigured(env) ? send(env, ownerNumber(env), plain(body)) : UNCONFIGURED
}

export function sendWhatsAppLoginOtp(env, phone, otp) {
  return send(env, `91${phone}`, env.WHATSAPP_OTP_TEMPLATE
    ? template(env.WHATSAPP_OTP_TEMPLATE, [otp], { sub_type: 'url', parameters: [{ type: 'text', text: otp }] })
    : plain(`Your JiaJan OTP is *${otp}*. Valid for 5 minutes. Do not share this code with anyone.`, false))
}

const customerNumber = (order) => {
  const digits = String(order.phone || '').replace(/\D/g, '').slice(-10)
  return isMobile(digits) ? `91${digits}` : null
}

function deliveredMessage(order, orderUrl, reviewLinks) {
  return [
    `Hi ${order.customerName || 'Customer'}, your JiaJan order #${order.orderNumber} has been delivered! 🌿✨`,
    '',
    'We hope you love your handmade herbal care from Perumbavoor. Could you take 30 seconds to share a quick verified review?',
    ...(reviewLinks.length > 0 ? [
      '',
      ...reviewLinks.flatMap((link) => [`⭐ Review ${link.name}:`, link.url]),
      '',
      '(Open the link, then sign in or make an account to post your review.)',
    ] : []),
    `Order receipt: ${orderUrl}`,
  ].join('\n')
}

/** A wa.me link with the review message, for when the owner sends it by hand. */
export function deliveredReviewWaUrl(order, orderUrl, reviewLinks = []) {
  const to = customerNumber(order)
  return to && `https://wa.me/${to}?text=${encodeURIComponent(deliveredMessage(order, orderUrl, reviewLinks))}`
}

/** Tells the customer about their order: 'confirmed', 'ready_to_pickup', 'shipped' or 'delivered'. */
export async function sendCustomerOrderWhatsApp(env, order, orderUrl, event = 'confirmed', reviewLinks = []) {
  const waUrl = event === 'delivered' ? deliveredReviewWaUrl(order, orderUrl, reviewLinks) : null
  if (!canSendWhatsApp(env)) return { ...UNCONFIGURED, waUrl }
  const to = customerNumber(order)
  if (!to) return { ok: false, skipped: true }
  const name = order.customerName || 'Customer'
  const number = order.orderNumber

  if (event === 'ready_to_pickup' || event === 'shipped') {
    const courier = order.courierName || 'Courier Partner'
    const awb = order.awbCode || 'Pending'
    return send(env, to, env.WHATSAPP_CUSTOMER_SHIPPED_TEMPLATE
      ? template(env.WHATSAPP_CUSTOMER_SHIPPED_TEMPLATE, [oneLine(name, 120), number, courier, awb, orderUrl])
      : plain(`Hi ${name}, your JiaJan order #${number} is ${event === 'shipped' ? 'on its way to you!' : 'packed and scheduled for pickup!'}\nCourier: ${courier}\nAWB Tracking: ${awb}\nTrack order: ${orderUrl}`))
  }

  if (event === 'delivered') {
    const sent = await send(env, to, env.WHATSAPP_CUSTOMER_REVIEW_TEMPLATE
      ? template(env.WHATSAPP_CUSTOMER_REVIEW_TEMPLATE, [oneLine(name, 120), number, reviewLinks[0]?.url || orderUrl])
      : plain(deliveredMessage(order, orderUrl, reviewLinks)))
    return { ...sent, waUrl }
  }

  const payment = order.paymentMode === 'cod' ? 'Cash on Delivery' : 'Paid via Razorpay'
  return send(env, to, env.WHATSAPP_CUSTOMER_ORDER_TEMPLATE
    ? template(env.WHATSAPP_CUSTOMER_ORDER_TEMPLATE, [oneLine(name, 120), number, `${totalOf(order)} (${payment})`, orderUrl])
    : plain(`Hi ${name}, thank you for your JiaJan order #${number}!\nTotal: ${totalOf(order)} (${payment})\nWe will pack it fresh and update you as soon as pickup is scheduled.\nView order details: ${orderUrl}`))
}

/** Order numbers whose "Ready to Pick Up" button the shop owner pressed. Presses by anybody else are left out. */
export function pressedPickupButtons(env, payload) {
  const owner = ownerNumber(env).slice(-10)
  const list = (value) => (Array.isArray(value) ? value : [])
  return list(payload?.entry)
    .flatMap((entry) => list(entry?.changes))
    .flatMap((change) => list(change?.value?.messages))
    .filter((message) => String(message?.from || '').replace(/\D/g, '').endsWith(owner))
    .map((message) => String((message.type === 'button' ? message.button?.payload : message.interactive?.button_reply?.id) || ''))
    .filter((id) => id.startsWith('READY_PICKUP:'))
    .map((id) => id.slice('READY_PICKUP:'.length).trim())
    .filter(Boolean)
}
