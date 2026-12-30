// Order emails and sign-up codes to the customer, through the mailbox in SMTP_HOST, SMTP_USER and SMTP_PASS.

import nodemailer from 'nodemailer'
import { escapeHtml as e, isEmail, isPhoneAccountEmail } from './common.js'

export const isEmailConfigured = (env) => Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS)

let transport = null

function mailbox(env) {
  const port = Number(env.SMTP_PORT || 465)
  transport ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    pool: true,
    maxConnections: 2,
    idleTimeout: 30_000,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  })
  return transport
}

function orderHtml(order, orderUrl, headline, intro, reviewLinks) {
  const cell = 'padding:8px 0;border-bottom:1px solid #eadfd9;'
  const rows = (order.items || []).map((it) => `<tr><td style="${cell}">${e(it.name)} (${e(it.weight)}) &times; ${Number(it.qty) || 1}</td><td style="${cell}text-align:right;font-weight:600;">&#8377;${Number(it.price || 0) * Number(it.qty || 1)}</td></tr>`).join('')
  const fee = Number(order.shippingFee ?? 0)
  const total = Number(order.grandTotal ?? Number(order.subtotal || 0) + fee)
  const payment = order.paymentMode === 'cod'
    ? 'Cash on Delivery (COD)'
    : `Paid via Razorpay${order.razorpayPaymentId ? ` (${order.razorpayPaymentId})` : ''}`
  const address = [order.address, order.town, `${order.state || 'Kerala'} - PIN ${order.pin}`].filter(Boolean).join(', ')
  const parcel = order.awbCode
    ? `<div style="background:#e8f5ec;color:#14532d;padding:12px 14px;border-radius:6px;margin:16px 0;font-size:14px;"><strong>Courier:</strong> ${e(order.courierName || 'Shiprocket Courier')} &middot; <strong>AWB:</strong> ${e(order.awbCode)}${order.pickupScheduledDate ? ` &middot; Pickup: ${e(order.pickupScheduledDate)}` : ''}</div>`
    : ''
  const reviews = reviewLinks.length > 0
    ? `<div style="background:#fdf8f0;border:1px solid #e7d5b5;border-radius:8px;padding:16px;margin:18px 0;"><p style="margin:0 0 10px;font-size:14px;font-weight:700;color:#2b1613;">How did you like your JiaJan products? Leave a verified review:</p>${reviewLinks.map((link) => `<p style="margin:6px 0;"><a href="${e(link.url)}" style="color:#5e3523;font-weight:600;text-decoration:underline;">&#9733; Review ${e(link.name)}</a></p>`).join('')}</div>`
    : ''

  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f6efed;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#2b1613;">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e6d8d2;border-radius:10px;padding:28px;">
<p style="margin:0 0 6px;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#7a5a50;">JiaJan Herbal Care · Perumbavoor</p>
<h1 style="margin:0 0 10px;font-size:24px;color:#2b1613;">${e(headline)}</h1>
<p style="margin:0 0 18px;font-size:15px;line-height:1.5;color:#57413b;">${e(intro)}</p>
<p style="margin:0 0 12px;font-size:14px;"><strong>Order #:</strong> ${e(order.orderNumber)}<br><strong>Payment:</strong> ${e(payment)}<br><strong>Deliver to:</strong> ${e(address)}</p>
${parcel}
${reviews}
<table style="width:100%;border-collapse:collapse;font-size:14px;margin:16px 0;">
${rows}
<tr><td style="padding:8px 0;color:#6e564e;">Subtotal</td><td style="padding:8px 0;text-align:right;">&#8377;${Number(order.subtotal || 0)}</td></tr>
<tr><td style="padding:8px 0;color:#6e564e;">Delivery fee</td><td style="padding:8px 0;text-align:right;">${fee === 0 ? 'Free' : `&#8377;${fee}`}</td></tr>
<tr><td style="padding:10px 0;border-top:2px solid #2b1613;font-size:16px;font-weight:700;">Total</td><td style="padding:10px 0;border-top:2px solid #2b1613;text-align:right;font-size:16px;font-weight:700;">&#8377;${total}</td></tr>
</table>
<p style="margin:22px 0 0;"><a href="${e(orderUrl)}" style="display:inline-block;background:#5e3523;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:6px;font-weight:600;font-size:14px;">View Order &amp; Track Parcel</a></p>
<p style="margin:22px 0 0;font-size:12px;color:#8a726a;">Handmade in small batches in Perumbavoor, Kerala. Need help? Reply on WhatsApp +91 75588 88422.</p>
</div></body></html>`
}

const LETTERS = {
  confirmed: (n) => [`Order Confirmed: JiaJan #${n}`, 'Thank you — your order is confirmed!', `we have received your order #${n} and will pack it fresh in Perumbavoor for courier pickup.`],
  ready_to_pickup: (n) => [`Your JiaJan order #${n} is ready for courier pickup!`, 'Your parcel is packed & scheduled for pickup', `your JiaJan order #${n} is packed and our delivery partner will pick it up. Track your parcel live below.`],
  shipped: (n) => [`Your JiaJan order #${n} is on its way!`, 'Your parcel is on its way', `the courier has picked up your JiaJan order #${n}. Track your parcel live below.`],
  delivered: (n) => [`Delivered: Your JiaJan order #${n} — share your review!`, 'Your JiaJan order has been delivered', 'thank you for ordering handmade herbal care from JiaJan! We would love to hear your verified review.'],
}

async function send(env, mail) {
  try {
    await mailbox(env).sendMail({ from: { name: env.MAIL_FROM_NAME || 'JiaJan Herbal Care', address: env.MAIL_FROM || env.SMTP_USER }, ...mail })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err.message }
  }
}

export function sendSignupCode(env, to, code, minutes) {
  return send(env, {
    to,
    subject: `${code} is your JiaJan code`,
    text: `Your code to create a JiaJan account is ${code}. It works for ${minutes} minutes.\n\nIf you did not ask for it, please ignore this email.`,
    html: `<!doctype html><html><body style="margin:0;padding:24px;background:#f6efed;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#2b1613;">
<div style="max-width:460px;margin:0 auto;background:#ffffff;border:1px solid #e6d8d2;border-radius:10px;padding:28px;">
<h1 style="margin:0 0 10px;font-size:22px;">Your JiaJan code</h1>
<p style="margin:0;font-size:15px;line-height:1.5;color:#57413b;">Enter this code to create your account:</p>
<p style="margin:16px 0;font-size:32px;font-weight:700;letter-spacing:0.2em;">${e(code)}</p>
<p style="margin:0;font-size:14px;line-height:1.5;color:#57413b;">It works for ${minutes} minutes. If you did not ask for it, please ignore this email.</p>
</div></body></html>`,
  })
}

export async function sendCustomerOrderEmail(env, order, orderUrl, event = 'confirmed', reviewLinks = []) {
  const to = String(order.email || '').trim()
  if (!isEmail(to) || isPhoneAccountEmail(to)) return { ok: false, skipped: true }
  if (!isEmailConfigured(env)) return { ok: false, unconfigured: true, error: 'SMTP credentials not configured' }
  const [subject, headline, intro] = LETTERS[event](order.orderNumber)
  return send(env, {
    to,
    subject,
    html: orderHtml(order, orderUrl, headline, `Hi ${order.customerName || 'Customer'}, ${intro}`, event === 'delivered' ? reviewLinks : []),
  })
}
