import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useCatalog } from '../lib/catalogStore'
import { rupees, whatsappLink } from '../lib/order'
import { Link, signInLink } from '../lib/router'
import { Shot } from '../components/Media'

const STEPS = [
  ['pending', 'Order Placed'],
  ['confirmed', 'Confirmed'],
  ['ready_to_pickup', 'Ready to Pick Up'],
  ['shipped', 'Shipped'],
  ['delivered', 'Delivered'],
]

function stepIndex(status) {
  const idx = STEPS.findIndex(([k]) => k === status)
  return idx >= 0 ? idx : 0
}

export function OrderPage({ orderNumber, search }) {
  const { user, isAdmin } = useAuth()
  const { products } = useCatalog()
  const [order, setOrder] = useState(null)
  const [tracking, setTracking] = useState(null)
  const [canAdmin, setCanAdmin] = useState(false)
  const [canClaim, setCanClaim] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  const [reviewWaUrl, setReviewWaUrl] = useState(null)

  const token = useMemo(() => new URLSearchParams(search).get('token') || '', [search])

  const productBySku = useMemo(() => {
    const map = new Map()
    for (const p of products) {
      for (const v of p.variants) {
        map.set(v.sku, { product: p, variant: v })
      }
    }
    return map
  }, [products])

  const loadOrder = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ order: orderNumber, track: '1' })
      if (token) qs.set('token', token)
      const data = await api(`/api/orders.php?${qs}`)
      setOrder(data.order)
      setTracking(data.tracking || null)
      setCanAdmin(Boolean(data.canAdmin))
      setCanClaim(Boolean(data.canClaim))
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [orderNumber, token])

  useEffect(() => {
    loadOrder()
  }, [loadOrder])

  const saveToAccount = async () => {
    setBusy(true)
    setError(null)
    try {
      await api('/api/orders.php', { body: { action: 'claim', order: orderNumber, token } })
      setCanClaim(false)
      setNotice('Saved. You can find this order in My account from now on.')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const adminAction = async (payload, okMsg) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/admin.php', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Action failed.')
      if (data.reviewWaUrl) setReviewWaUrl(data.reviewWaUrl)
      if (payload.action === 'update-order-status' && payload.status === 'delivered') {
        if (data.reviewWhatsapp?.ok) {
          setNotice('Order marked delivered · Review link sent to customer on WhatsApp!')
        } else if (data.reviewWaUrl) {
          setNotice('Order marked delivered · WhatsApp API is not configured yet — tap "Open Customer WA Review Msg" below to send the review link.')
        } else {
          setNotice(okMsg || 'Order marked delivered.')
        }
      } else if (payload.action === 'send-review-whatsapp') {
        if (data.sent) {
          setNotice('Review link message sent to customer on WhatsApp!')
        } else if (data.reviewWaUrl) {
          window.open(data.reviewWaUrl, '_blank', 'noopener,noreferrer')
          setNotice('Opened WhatsApp with pre-filled review links for the customer.')
        } else {
          setNotice(data.error || 'Customer phone number is missing for WhatsApp.')
        }
      } else {
        setNotice(okMsg || 'Updated!')
      }
      await loadOrder()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return <div className="wrap order-page"><p className="meta">Loading order #{orderNumber}…</p></div>
  }

  if (!order) {
    return (
      <div className="wrap order-page">
        <div className="account-card empty-inline">
          <h1>Order #{orderNumber}</h1>
          <p className="form-error" role="alert">{error || 'Order not found.'}</p>
          <div className="actions">
            {!user && <Link className="btn btn-primary" to={signInLink()}>Sign in to view your orders</Link>}
            <Link className="btn btn-line" to="/shop">Back to shop</Link>
          </div>
        </div>
      </div>
    )
  }

  const currentIdx = stepIndex(order.status)
  const isCancelled = order.status === 'cancelled'
  const reviewQuery = token ? `?${new URLSearchParams({ order: order.orderNumber, token })}` : ''
  const helpLink = whatsappLink(`Hello JiaJan, I need help with my order #${order.orderNumber}.`)
  const backTo = isAdmin ? '/admin' : user ? '/account' : '/shop'
  const backLabel = isAdmin ? '← Back to Admin' : user ? '← Back to My Account' : '← Back to Shop'

  return (
    <div className="wrap order-page">
      <div className="order-page-head no-print">
        <Link className="bag-signin-link" to={backTo}>{backLabel}</Link>
        <div className="actions">
          <button type="button" className="btn btn-line" onClick={() => window.print()}>Print / Save Invoice</button>
          <a className="btn btn-line" href={helpLink} target="_blank" rel="noreferrer">Need help? WhatsApp</a>
        </div>
      </div>

      <div className="account-card order-hero-card">
        <div className="order-hero-top">
          <div>
            <p className="meta">JiaJan Herbal Care · Order Receipt</p>
            <h1>Order #{order.orderNumber}</h1>
            <p className="meta">
              Placed on {new Date(order.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
              {' · '}Parcel weight: {order.appliedWeightKg} kg
            </p>
          </div>
          <span className={`status-pill status-${order.status}`}>{order.status.replace(/_/g, ' ')}</span>
        </div>

        {isCancelled ? (
          <p className="form-error">This order was cancelled.</p>
        ) : (
          <ol className="order-timeline" aria-label="Order progress">
            {STEPS.map(([key, label], idx) => {
              const done = idx <= currentIdx
              const active = idx === currentIdx
              return (
                <li key={key} className={`timeline-step ${done ? 'is-done' : ''} ${active ? 'is-active' : ''}`}>
                  <span className="timeline-dot" aria-hidden="true">{done ? '✓' : idx + 1}</span>
                  <span className="timeline-label">{label}</span>
                </li>
              )
            })}
          </ol>
        )}

        {notice && <p className="form-ok no-print" role="status">{notice}</p>}
        {error && <p className="form-error no-print" role="alert">{error}</p>}
        {canClaim && (
          <div className="actions no-print">
            <button type="button" className="btn btn-line" disabled={busy} onClick={saveToAccount}>Save this order to my account</button>
          </div>
        )}

        {canAdmin && (
          <div className="order-admin-bar no-print">
            <strong>Admin actions:</strong>
            {order.pickupStatus !== 'scheduled' && (
              <button
                type="button"
                className="mini-action mini-primary"
                disabled={busy}
                onClick={() => adminAction({ action: 'ready-to-pickup', id: order.id }, 'Shiprocket pickup scheduled & customer notified!')}
              >
                Ready to Pick Up (Notify Shiprocket)
              </button>
            )}
            {order.labelUrl && (
              <a className="mini-action" href={order.labelUrl} target="_blank" rel="noreferrer">Download Label PDF</a>
            )}
            <button
              type="button"
              className="mini-action"
              disabled={busy}
              onClick={() => adminAction({ action: 'resend-whatsapp', id: order.id }, 'WhatsApp alert sent to owner!')}
            >
              Send Owner WA Button
            </button>
            {order.status === 'delivered' && (
              <button
                type="button"
                className="mini-action mini-primary"
                disabled={busy}
                onClick={() => adminAction({ action: 'send-review-whatsapp', id: order.id })}
              >
                ★ Send Review Link (WA)
              </button>
            )}
            {order.status === 'delivered' && reviewWaUrl && (
              <a className="mini-action" href={reviewWaUrl} target="_blank" rel="noreferrer">Open Customer WA Review Msg</a>
            )}
            <select
              aria-label="Update order status"
              value={order.status}
              disabled={busy}
              onChange={(e) => adminAction({ action: 'update-order-status', id: order.id, status: e.target.value }, `Status updated to ${e.target.value.replace(/_/g, ' ')}.`)}
            >
              <option value="pending">Pending</option>
              <option value="confirmed">Confirmed</option>
              <option value="ready_to_pickup">Ready to Pick Up</option>
              <option value="shipped">Shipped</option>
              <option value="delivered">Delivered</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
        )}
      </div>

      <div className="order-detail-grid">
        <section className="account-card">
          <h2>Items ordered ({order.items.reduce((s, i) => s + Number(i.qty || 1), 0)})</h2>
          <ul className="order-detail-items">
            {order.items.map((it) => {
              const hit = productBySku.get(it.sku)
              const lineTotal = Number(it.price || 0) * Number(it.qty || 1)
              return (
                <li key={`${it.sku}-${it.weight}`} className="order-detail-item">
                  <div className="line-photo" style={{ '--bg': hit?.product?.media?.bg || '#f6efed' }}>
                    {hit?.product ? (
                      <Shot product={hit.product} view={hit.variant?.view || hit.product.media?.main} alt="" sizes="68px" />
                    ) : (
                      <div className="no-photo"><span>JiaJan</span></div>
                    )}
                  </div>
                  <div>
                    <strong>
                      {hit?.product ? <Link to={`/product/${hit.product.slug}`}>{it.name}</Link> : it.name}
                    </strong>
                    <div className="meta">{it.weight} · Qty {it.qty} · {rupees(it.price)} each</div>
                    {order.status === 'delivered' && hit?.product && (
                      <Link className="order-review-link no-print" to={`/product/${hit.product.slug}${reviewQuery}#reviews`}>
                        ★ Write a review
                      </Link>
                    )}
                  </div>
                  <strong className="price">{rupees(lineTotal)}</strong>
                </li>
              )
            })}
          </ul>

          <div className="bag-summary">
            <div className="summary-row"><span>Subtotal</span><strong>{rupees(order.subtotal)}</strong></div>
            <div className="summary-row">
              <span>Delivery fee ({order.appliedWeightKg} kg slab)</span>
              <strong>{order.shippingFee === null ? 'Standard' : order.shippingFee === 0 ? 'Free' : rupees(order.shippingFee)}</strong>
            </div>
            <div className="total">
              <span>Grand total</span>
              <strong>{rupees(order.grandTotal ?? order.subtotal)}</strong>
            </div>
          </div>
        </section>

        <div className="order-detail-side">
          <section className="account-card">
            <h2>Courier &amp; live tracking</h2>
            <dl className="order-confirmed-facts">
              <div><dt>Courier partner</dt><dd><strong>{order.courierName || 'Shiprocket Courier'}</strong></dd></div>
              {order.estimatedEtd && <div><dt>Estimated arrival</dt><dd>{order.estimatedEtd}</dd></div>}
              {order.pickupScheduledDate && <div><dt>Pickup scheduled</dt><dd>{order.pickupScheduledDate}</dd></div>}
              {order.awbCode && <div><dt>AWB Tracking #</dt><dd><code>{order.awbCode}</code></dd></div>}
            </dl>
            {order.awbCode ? (
              <>
                <div className="actions no-print">
                  <a
                    className="btn btn-primary"
                    href={tracking?.trackUrl || `https://shiprocket.co/tracking/${encodeURIComponent(order.awbCode)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Track live on Shiprocket
                  </a>
                </div>
                {tracking?.available && tracking.activities?.length > 0 && (
                  <ul className="tracking-scans">
                    {tracking.activities.map((a, idx) => (
                      <li key={`${a.date}-${idx}`}>
                        <strong>{a.status || a.activity}</strong>
                        {a.activity && a.activity !== a.status && <div className="meta">{a.activity}</div>}
                        <div className="meta">{[a.location, a.date].filter(Boolean).join(' · ')}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <p className="meta">Your AWB tracking number will appear here (and be sent to your Email &amp; WhatsApp) as soon as JiaJan packs your parcel for pickup.</p>
            )}
          </section>

          <section className="account-card">
            <h2>Payment &amp; delivery</h2>
            <dl className="order-confirmed-facts">
              <div>
                <dt>Payment method</dt>
                <dd><strong>{order.paymentMode === 'cod' ? 'Cash on Delivery (COD)' : 'Razorpay Online'}</strong></dd>
              </div>
              <div>
                <dt>Payment status</dt>
                <dd>
                  <span className={`status-pill ${order.paymentStatus === 'paid' || order.paymentStatus === 'cod_confirmed' ? 'status-confirmed' : ''}`}>
                    {order.paymentStatus === 'paid' ? 'Paid' : order.paymentStatus === 'cod_confirmed' ? 'COD Confirmed' : order.paymentStatus}
                  </span>
                </dd>
              </div>
              {order.razorpayPaymentId && <div><dt>Razorpay Payment ID</dt><dd><code>{order.razorpayPaymentId}</code></dd></div>}
              <div><dt>Recipient</dt><dd><strong>{order.customerName}</strong></dd></div>
              {order.phone && <div><dt>Phone</dt><dd>+91 {String(order.phone).replace(/\D/g, '').slice(-10)}</dd></div>}
              {order.email && <div><dt>Email</dt><dd>{order.email}</dd></div>}
              <div>
                <dt>Address</dt>
                <dd>{[order.address, order.town, order.state || 'Kerala', `PIN ${order.pin}`].filter(Boolean).join(', ')}</dd>
              </div>
              {order.giftTag && <div><dt>Gift tag</dt><dd>{order.giftTag}</dd></div>}
              {order.note && <div><dt>Delivery note</dt><dd>{order.note}</dd></div>}
            </dl>
          </section>
        </div>
      </div>
    </div>
  )
}
