// Server-only Meta WhatsApp Cloud API helper (local dev mirror of public/api/whatsapp.php)

export function isWhatsAppConfigured(env) {
  return Boolean(
    (env.WHATSAPP_ACCESS_TOKEN || '').trim()
    && (env.WHATSAPP_PHONE_NUMBER_ID || '').trim()
    && (env.OWNER_WHATSAPP_NUMBER || '').trim(),
  )
}

async function graphPost(env, payload) {
  const token = (env.WHATSAPP_ACCESS_TOKEN || '').trim()
  const phoneId = (env.WHATSAPP_PHONE_NUMBER_ID || '').trim()
  if (!token || !phoneId) {
    return {
      ok: false,
      unconfigured: true,
      error: 'Add WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, and OWNER_WHATSAPP_NUMBER in .env',
    }
  }

  const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}/messages`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: data?.error?.message || `Meta WhatsApp API error (HTTP ${res.status})`,
    }
  }
  return {
    ok: true,
    messageId: data?.messages?.[0]?.id || null,
  }
}

export async function sendOwnerOrderAlert(env, order) {
  const ownerTo = String(env.OWNER_WHATSAPP_NUMBER || '917558888422').replace(/\D/g, '')
  if (!isWhatsAppConfigured(env) || !ownerTo) {
    return {
      ok: false,
      unconfigured: true,
      error: 'Add WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, and OWNER_WHATSAPP_NUMBER in .env',
    }
  }

  const itemsSummary = (order.items || []).map((it) => `${it.name} (${it.weight}) x${it.qty}`).join(', ')
  const paymentLabel = order.paymentMode === 'cod'
    ? 'Cash on Delivery (COD)'
    : `PAID via Razorpay${order.razorpayPaymentId ? ` (${order.razorpayPaymentId})` : ''}`
  const totalRs = `Rs.${order.grandTotal ?? order.subtotal ?? 0}`
  const addressLine = [order.address, order.town, `PIN ${order.pin}`].filter(Boolean).join(', ')
  const buttonPayload = `READY_PICKUP:${order.orderNumber}`
  const templateName = (env.WHATSAPP_ORDER_TEMPLATE || '').trim()

  const payload = templateName
    ? {
        messaging_product: 'whatsapp',
        to: ownerTo,
        type: 'template',
        template: {
          name: templateName,
          language: { code: 'en' },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: order.orderNumber },
                { type: 'text', text: `${order.customerName} (${order.phone || 'No phone'})` },
                { type: 'text', text: addressLine },
                { type: 'text', text: itemsSummary.slice(0, 200) },
                { type: 'text', text: `${totalRs} · ${paymentLabel}` },
              ],
            },
            {
              type: 'button',
              sub_type: 'quick_reply',
              index: '0',
              parameters: [{ type: 'payload', payload: buttonPayload }],
            },
          ],
        },
      }
    : {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: ownerTo,
        type: 'interactive',
        interactive: {
          type: 'button',
          header: { type: 'text', text: 'New JiaJan Order Confirmed' },
          body: {
            text: [
              `Order #${order.orderNumber}`,
              `Payment: ${paymentLabel}`,
              `Total: ${totalRs} (Parcel: ${order.appliedWeightKg} kg)`,
              `Customer: ${order.customerName}${order.phone ? ` · ${order.phone}` : ''}`,
              `Address: ${addressLine}`,
              `Items: ${itemsSummary}`,
              order.courierName ? `Courier: ${order.courierName}` : null,
              order.giftTag ? `Gift tag: ${order.giftTag}` : null,
              order.note ? `Note: ${order.note}` : null,
            ].filter(Boolean).join('\n').slice(0, 1000),
          },
          footer: { text: 'Pack the parcel & tap below to notify Shiprocket' },
          action: {
            buttons: [
              {
                type: 'reply',
                reply: { id: buttonPayload, title: 'Ready to Pick Up' },
              },
            ],
          },
        },
      }

  return graphPost(env, payload)
}

export async function sendOwnerText(env, text) {
  const ownerTo = String(env.OWNER_WHATSAPP_NUMBER || '917558888422').replace(/\D/g, '')
  if (!isWhatsAppConfigured(env) || !ownerTo) {
    return { ok: false, unconfigured: true }
  }
  return graphPost(env, {
    messaging_product: 'whatsapp',
    to: ownerTo,
    type: 'text',
    text: { preview_url: true, body: text },
  })
}

export async function sendWhatsAppLoginOtp(env, phone10, otp) {
  const token = (env.WHATSAPP_ACCESS_TOKEN || '').trim()
  const phoneId = (env.WHATSAPP_PHONE_NUMBER_ID || '').trim()
  if (!token || !phoneId) {
    return {
      ok: false,
      unconfigured: true,
      error: 'WhatsApp Cloud API credentials are not configured in .env',
    }
  }

  const to = `91${String(phone10).replace(/\D/g, '')}`
  const templateName = (env.WHATSAPP_OTP_TEMPLATE || '').trim()

  const payload = templateName
    ? {
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: templateName,
          language: { code: 'en' },
          components: [
            { type: 'body', parameters: [{ type: 'text', text: otp }] },
            { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: otp }] },
          ],
        },
      }
    : {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'text',
        text: {
          preview_url: false,
          body: `Your JiaJan login OTP is *${otp}*. Valid for 5 minutes. Do not share this code with anyone.`,
        },
      }

  return graphPost(env, payload)
}

export function buildDeliveredReviewMessage(order, orderUrl, reviewLinks = []) {
  const name = order.customerName || 'Customer'
  const lines = [
    `Hi ${name}, your JiaJan order #${order.orderNumber} has been delivered! 🌿✨`,
    '',
    'We hope you love your handmade herbal care from Perumbavoor. Could you take 30 seconds to share a quick verified review?',
  ]
  if (reviewLinks.length > 0) {
    lines.push('')
    for (const item of reviewLinks) {
      lines.push(`⭐ Review ${item.name}:`)
      lines.push(item.url)
    }
    lines.push('')
    lines.push('(Open the link, then sign in or make an account to post your review.)')
  }
  lines.push(`Order receipt: ${orderUrl}`)
  return lines.join('\n')
}

export function buildDeliveredReviewWaUrl(order, orderUrl, reviewLinks = []) {
  const digits = String(order.phone || '').replace(/\D/g, '').slice(-10)
  if (!/^[6-9]\d{9}$/.test(digits)) return null
  const text = buildDeliveredReviewMessage(order, orderUrl, reviewLinks)
  return `https://wa.me/91${digits}?text=${encodeURIComponent(text)}`
}

export async function sendCustomerOrderWhatsApp(env, order, orderUrl, event = 'confirmed', reviewLinks = []) {
  const token = (env.WHATSAPP_ACCESS_TOKEN || '').trim()
  const phoneId = (env.WHATSAPP_PHONE_NUMBER_ID || '').trim()
  const digits = String(order.phone || '').replace(/\D/g, '').slice(-10)
  const validPhone = /^[6-9]\d{9}$/.test(digits)
  const reviewWaUrl = event === 'delivered' && validPhone ? buildDeliveredReviewWaUrl(order, orderUrl, reviewLinks) : null
  if (!token || !phoneId) return { ok: false, unconfigured: true, waUrl: reviewWaUrl }
  if (!validPhone) return { ok: false, skipped: true }
  const to = `91${digits}`
  const totalRs = `Rs.${order.grandTotal ?? order.subtotal ?? 0}`
  const payLabel = order.paymentMode === 'cod' ? 'Cash on Delivery' : 'Paid via Razorpay'

  if (event === 'ready_to_pickup' || event === 'shipped') {
    const tpl = (env.WHATSAPP_CUSTOMER_SHIPPED_TEMPLATE || '').trim()
    const courier = order.courierName || 'Courier Partner'
    const awb = order.awbCode || 'Pending'
    if (tpl) {
      return graphPost(env, {
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: tpl,
          language: { code: 'en' },
          components: [{
            type: 'body',
            parameters: [
              { type: 'text', text: order.customerName || 'Customer' },
              { type: 'text', text: order.orderNumber },
              { type: 'text', text: courier },
              { type: 'text', text: awb },
              { type: 'text', text: orderUrl },
            ],
          }],
        },
      })
    }
    return graphPost(env, {
      messaging_product: 'whatsapp',
      to,
      type: 'text',
      text: {
        preview_url: true,
        body: `Hi ${order.customerName}, your JiaJan order #${order.orderNumber} is ${event === 'shipped' ? 'on its way to you!' : 'packed and scheduled for pickup!'}\nCourier: ${courier}\nAWB Tracking: ${awb}\nTrack order: ${orderUrl}`,
      },
    })
  }

  if (event === 'delivered') {
    const tpl = (env.WHATSAPP_CUSTOMER_REVIEW_TEMPLATE || '').trim()
    const primaryReviewUrl = reviewLinks[0]?.url || orderUrl
    if (tpl) {
      const res = await graphPost(env, {
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: tpl,
          language: { code: 'en' },
          components: [{
            type: 'body',
            parameters: [
              { type: 'text', text: order.customerName || 'Customer' },
              { type: 'text', text: order.orderNumber },
              { type: 'text', text: primaryReviewUrl },
            ],
          }],
        },
      })
      return { ...res, waUrl: reviewWaUrl }
    }
    const res = await graphPost(env, {
      messaging_product: 'whatsapp',
      to,
      type: 'text',
      text: {
        preview_url: true,
        body: buildDeliveredReviewMessage(order, orderUrl, reviewLinks),
      },
    })
    return { ...res, waUrl: reviewWaUrl }
  }

  const tpl = (env.WHATSAPP_CUSTOMER_ORDER_TEMPLATE || '').trim()
  if (tpl) {
    return graphPost(env, {
      messaging_product: 'whatsapp',
      to,
      type: 'template',
      template: {
        name: tpl,
        language: { code: 'en' },
        components: [{
          type: 'body',
          parameters: [
            { type: 'text', text: order.customerName || 'Customer' },
            { type: 'text', text: order.orderNumber },
            { type: 'text', text: `${totalRs} (${payLabel})` },
            { type: 'text', text: orderUrl },
          ],
        }],
      },
    })
  }
  return graphPost(env, {
    messaging_product: 'whatsapp',
    to,
    type: 'text',
    text: {
      preview_url: true,
      body: `Hi ${order.customerName}, thank you for your JiaJan order #${order.orderNumber}!\nTotal: ${totalRs} (${payLabel})\nWe will pack it fresh and update you as soon as pickup is scheduled.\nView order details: ${orderUrl}`,
    },
  })
}
