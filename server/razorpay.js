import { limit } from './common.js'

const turn = limit(20)

/** One call to Razorpay. The error carries the HTTP status when Razorpay answered. */
function call(env, path, { body, failed }) {
  const { RAZORPAY_KEY_ID: id, RAZORPAY_KEY_SECRET: secret } = env
  if (!id || !secret) throw Object.assign(new Error('RAZORPAY_NOT_CONFIGURED'), { code: 'RAZORPAY_NOT_CONFIGURED' })
  return turn(async () => {
    const res = await fetch(`https://api.razorpay.com/v1/orders${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    })
    const data = (await res.json().catch(() => null)) || {}
    if (!res.ok) throw Object.assign(new Error(data.error?.description || `${failed} (HTTP ${res.status})`), { status: res.status })
    return data
  })
}

/** Starts a payment at Razorpay and returns its order id. */
export async function createRazorpayOrder(env, amountPaise, receipt, notes) {
  const failed = 'Razorpay order creation failed'
  const { id } = await call(env, '', { body: { amount: amountPaise, currency: 'INR', receipt, notes }, failed })
  if (!id) throw new Error(failed)
  return id
}

/** The id of the payment that arrived for a Razorpay order, or null while nobody has paid it. */
export async function receivedPayment(env, razorpayOrderId) {
  const { items } = await call(env, `/${encodeURIComponent(razorpayOrderId)}/payments`, { failed: 'Razorpay payment check failed' })
  return (Array.isArray(items) ? items : []).find((p) => p.status === 'captured')?.id ?? null
}
