// Everything the shop asks Shiprocket: delivery fee, booking a parcel, and where a parcel is.

import { cut, indianTime, limit } from './common.js'

const API = 'https://apiv2.shiprocket.in/v1/external/'
const TOKEN_LIFE_MS = 228 * 3600_000 // 9.5 days; Shiprocket ends a sign-in after 10

const problem = (message, more = {}) => Object.assign(new Error(message), more)

/** `saved` can keep the sign-in between restarts: { load() -> { token, expiresAt }, save({ token, expiresAt }) }. */
export function createCourier(env, saved = {}) {
  const turn = limit(20)
  let current = null
  let signingIn = null
  let refused = null

  const http = (method, path, { token, body, timeout = 8000 } = {}) => turn(async () => {
    const res = await fetch(API + path, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    })
    return { status: res.status, ok: res.ok, data: (await res.json().catch(() => null)) || {} }
  })

  const usable = (kept, rejected) => Boolean(kept?.token) && kept.token !== rejected && kept.expiresAt > Date.now()

  async function signIn(rejected) {
    const kept = await saved.load?.()
    if (usable(kept, rejected)) {
      current = kept
      return kept.token
    }
    // Shiprocket blocks an account after many wrong passwords, so one refusal counts for a while.
    if (refused && refused.until > Date.now()) throw problem(refused.message)
    const res = await http('POST', 'auth/login', { body: { email: env.SHIPROCKET_EMAIL, password: env.SHIPROCKET_PASSWORD } })
    if (!res.ok || !res.data.token) {
      const message = `Shiprocket login error: ${res.data.message || `HTTP ${res.status}`}`
      if (res.status >= 400 && res.status < 500) refused = { message, until: Date.now() + 30_000 }
      throw problem(message, { status: res.status })
    }
    current = { token: String(res.data.token), expiresAt: Date.now() + TOKEN_LIFE_MS }
    await saved.save?.(current)
    return current.token
  }

  /** `rejected` is a sign-in Shiprocket no longer accepts. However many people ask, only one sign-in runs. */
  async function getToken(rejected = '') {
    if (!env.SHIPROCKET_EMAIL || !env.SHIPROCKET_PASSWORD) throw problem('SHIPROCKET_NOT_CONFIGURED', { code: 'SHIPROCKET_NOT_CONFIGURED' })
    if (usable(current, rejected)) return current.token
    signingIn ??= signIn(rejected).finally(() => { signingIn = null })
    return signingIn
  }

  async function ask(method, path, options) {
    const token = await getToken()
    const res = await http(method, path, { ...options, token })
    return res.status === 401 ? http(method, path, { ...options, token: await getToken(token) }) : res
  }

  /** The courier and fee for one parcel: { serviceable, rate, courierCompanyId, courierName, etd, estimatedDays }. */
  async function rate({ pickupPostcode, deliveryPostcode, weight, cod, length, breadth, height, courierMode }) {
    const res = await ask('GET', `courier/serviceability/?${new URLSearchParams({
      pickup_postcode: pickupPostcode, delivery_postcode: deliveryPostcode, weight, cod: cod ? 1 : 0, length, breadth, height,
    })}`)
    if (res.status === 404 || res.status === 422) return { serviceable: false } // Shiprocket does not know this PIN
    if (res.status !== 200) throw problem(res.data.message || 'Unable to check delivery serviceability', { status: res.status })

    const companies = res.data.data?.available_courier_companies
    if (!Array.isArray(companies) || companies.length === 0) return { serviceable: false }

    const cost = (c) => Number(c.rate ?? Number(c.freight_charge || 0) + Number(c.cod_charges || 0))
    const recommended = res.data.data.recommended_courier_company_id
    const chosen = (courierMode === 'recommended' && recommended != null && companies.find((c) => String(c.courier_company_id) === String(recommended)))
      || companies.reduce((best, c) => (cost(c) < cost(best) ? c : best))
    return {
      serviceable: true,
      rate: Math.max(0, Math.ceil(cost(chosen))),
      courierCompanyId: chosen.courier_company_id != null ? Number(chosen.courier_company_id) : null,
      courierName: String(chosen.courier_name || 'Courier'),
      etd: String(chosen.etd || ''),
      estimatedDays: chosen.estimated_delivery_days != null ? Number(chosen.estimated_delivery_days) : null,
    }
  }

  /**
   * Books the pickup in four steps: order, tracking number, pickup, label. `save(changes)` runs after each step,
   * so after an error the next try goes on from there and never books a second parcel.
   */
  async function book(order, save) {
    const post = (path, body) => ask('POST', path, { body, timeout: 12_000 })
    let { shiprocketOrderId = null, shiprocketShipmentId: shipmentId, awbCode, courierName, pickupStatus, pickupScheduledDate, labelUrl } = order

    if (!shipmentId) {
      const [firstName, ...rest] = String(order.customerName || 'Customer').trim().split(/\s+/)
      const res = await post('orders/create/adhoc', {
        order_id: order.orderNumber,
        order_date: indianTime(order.createdAt),
        pickup_location: env.SHIPROCKET_PICKUP_LOCATION || 'Primary',
        billing_customer_name: firstName,
        billing_last_name: rest.join(' ') || '.',
        billing_address: order.address || order.town || 'Kerala',
        billing_city: order.town || 'Perumbavoor',
        billing_pincode: String(order.pin || ''),
        billing_state: order.state || 'Kerala',
        billing_country: 'India',
        billing_email: order.email || 'orders@jiajan.in',
        billing_phone: String(order.phone || '').replace(/\D/g, '').slice(-10) || '7558888422',
        shipping_is_billing: true,
        order_items: (order.items || []).map((it) => ({
          name: cut(`${it.name} (${it.weight})`, 150),
          sku: String(it.sku || 'jiajan-item').slice(0, 50),
          units: Math.max(1, Number(it.qty) || 1),
          selling_price: Math.max(1, Number(it.price) || 0),
        })),
        payment_method: order.paymentMode === 'cod' ? 'COD' : 'Prepaid',
        shipping_charges: Number(order.shippingFee || 0),
        sub_total: Math.max(1, Number(order.subtotal || 0)),
        length: Math.max(1, Number(order.parcelLengthCm || 10)),
        breadth: Math.max(1, Number(order.parcelBreadthCm || 8)),
        height: Math.max(1, Number(order.parcelHeightCm || 5)),
        weight: Math.max(0.5, Number(order.appliedWeightKg || 0.5)),
      })
      if (!res.ok || !res.data.shipment_id) throw problem(res.data.message || 'Shiprocket could not create shipment order.')
      shiprocketOrderId = Number(res.data.order_id || 0)
      shipmentId = Number(res.data.shipment_id)
      await save({ shiprocketOrderId, shiprocketShipmentId: shipmentId })
    }

    if (!awbCode) {
      const assign = async (courierId) => {
        const res = await post('courier/assign/awb', { shipment_id: shipmentId, ...(courierId && { courier_id: Number(courierId) }) })
        return { res, awb: (res.ok && res.data.response?.data) || {} }
      }
      let { res, awb } = await assign(order.courierCompanyId)
      // The chosen courier said no: let Shiprocket pick one.
      if (!awb.awb_code && order.courierCompanyId) ({ res, awb } = await assign(null))
      if (!awb.awb_code) {
        throw problem(res.data.message || res.data.response?.data?.awb_assign_error || 'Shiprocket AWB assignment failed (check wallet balance or pickup address).')
      }
      awbCode = String(awb.awb_code)
      courierName = awb.courier_name ? String(awb.courier_name) : courierName
      await save({ awbCode, courierName })
    }

    if (pickupStatus !== 'scheduled') {
      const res = await post('courier/generate/pickup', { shipment_id: [shipmentId] })
      if (!res.ok) throw problem(res.data.message || 'Pickup request could not be scheduled.')
      pickupStatus = 'scheduled'
      pickupScheduledDate = String(res.data.response?.pickup_scheduled_date || indianTime().slice(0, 10))
      await save({ pickupStatus, pickupScheduledDate, status: 'ready_to_pickup' })
    }

    if (!labelUrl) {
      // The parcel is booked already; a missing label must not look like a failure.
      const res = await post('courier/generate/label', { shipment_id: [shipmentId] }).catch(() => null)
      if (res?.ok && res.data.label_url) {
        labelUrl = String(res.data.label_url)
        await save({ labelUrl })
      }
    }

    return {
      ok: true,
      orderNumber: order.orderNumber,
      shiprocketOrderId,
      shipmentId,
      awbCode,
      courierName,
      pickupStatus,
      pickupScheduledDate,
      labelUrl,
      status: 'ready_to_pickup',
    }
  }

  async function track(awb) {
    const code = String(awb || '').trim()
    if (!code) return { available: false }
    const res = await ask('GET', `courier/track/awb/${encodeURIComponent(code)}`)
    if (res.status !== 200) return { available: false, error: res.data.message || 'Tracking unavailable right now' }
    const found = res.data.tracking_data || {}
    const shipment = found.shipment_track?.[0] || {}
    const steps = Array.isArray(found.shipment_track_activities) ? found.shipment_track_activities : []
    return {
      available: true,
      trackStatus: found.track_status ?? null,
      currentStatus: String(shipment.current_status ?? found.shipment_status ?? ''),
      courierName: String(shipment.courier_name || ''),
      edd: String(shipment.edd || ''),
      deliveredDate: String(shipment.delivered_date || ''),
      trackUrl: String(found.track_url || `https://shiprocket.co/tracking/${encodeURIComponent(code)}`),
      activities: steps.slice(0, 15).map((a) => ({
        date: String(a.date || ''),
        status: String(a['sr-status-label'] ?? a.status ?? ''),
        activity: String(a.activity || ''),
        location: String(a.location || ''),
      })),
    }
  }

  return { rate, book, track }
}

/** Which order status a courier's own words mean, or null when nothing changes. */
export function statusFromCourier(orderStatus, courierStatus) {
  const now = String(courierStatus || '').trim().toUpperCase()
  if (!['ready_to_pickup', 'shipped'].includes(orderStatus)) return null
  if (now === 'DELIVERED') return 'delivered'
  return orderStatus === 'ready_to_pickup' && ['PICKED UP', 'SHIPPED', 'IN TRANSIT', 'OUT FOR DELIVERY'].includes(now) ? 'shipped' : null
}
