import { limit } from './common.js'

const turn = limit(20)

/** Starts a payment at Razorpay and returns its order id. */
export function createRazorpayOrder(env, amountPaise, receipt, notes) {
  const { RAZORPAY_KEY_ID: id, RAZORPAY_KEY_SECRET: secret } = env
  if (!id || !secret) throw Object.assign(new Error('RAZORPAY_NOT_CONFIGURED'), { code: 'RAZORPAY_NOT_CONFIGURED' })
  return turn(async () => {
    const res = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ amount: amountPaise, currency: 'INR', receipt, notes }),
      signal: AbortSignal.timeout(10_000),
    })
    const data = (await res.json().catch(() => null)) || {}
    if (!res.ok || !data.id) throw new Error(data.error?.description || `Razorpay order creation failed (HTTP ${res.status})`)
    return data.id
  })
}
