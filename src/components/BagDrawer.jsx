import { useEffect, useMemo, useState } from 'react'
import { HOUSE } from '../data/catalog'
import { api, forgetOrderTry, orderTryId } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useBag } from '../lib/bag'
import { useCatalog } from '../lib/catalogStore'
import { rupees } from '../lib/order'
import { loadRazorpay } from '../lib/razorpay'
import { calculateParcelMetrics, getSlabUpsellInfo, isValidPincode, withPinState } from '../lib/shipping'
import { Link } from '../lib/router'
import { Stepper } from './Controls'
import { Shot } from './Media'

const DETAILS_KEY = 'jiajan_details'
const BLANK = { label: 'Home', name: '', phone: '', email: '', address: '', town: '', state: 'Kerala', pin: '', gift: '', note: '' }

function loadDetails() {
  try {
    return { ...BLANK, ...JSON.parse(window.localStorage.getItem(DETAILS_KEY)) }
  } catch {
    return BLANK
  }
}

function cleanPhone(v) {
  let d = String(v || '').replace(/\D/g, '')
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2)
  return d
}

const FIELDS = [
  ['name', 'Full name', { autoComplete: 'name', maxLength: 120 }, (v) => v.trim().length > 1 || 'Enter your full name'],
  ['phone', 'Mobile number (10 digits)', { autoComplete: 'tel', inputMode: 'tel', maxLength: 13 }, (v) => /^[6-9]\d{9}$/.test(cleanPhone(v)) || 'Enter a valid 10-digit mobile number'],
  ['email', 'Email for receipt (optional)', { type: 'email', autoComplete: 'email', maxLength: 190 }, (v) => !v.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) || 'Enter a valid email address'],
  ['address', 'House / Street address', { autoComplete: 'street-address', maxLength: 500 }, (v) => v.trim().length >= 5 || 'Enter your house or street address'],
  ['town', 'Town / City', { autoComplete: 'address-level2', maxLength: 120 }, (v) => v.trim().length > 1 || 'Enter your town or city'],
  ['pin', 'PIN code', { autoComplete: 'postal-code', inputMode: 'numeric', maxLength: 6 }, (v) => isValidPincode(v) || 'Enter a 6-digit PIN code'],
  ['state', 'State', { autoComplete: 'address-level1', maxLength: 80 }, (v) => v.trim().length > 1 || 'Enter your state'],
]

export function BagDrawer({ onShop }) {
  const { lines, count, subtotal, unpriced, add, clear } = useBag()
  const { user, saveAddress, refresh: refreshAuth } = useAuth()
  const { products, shippingSettings, refreshCatalog } = useCatalog()
  const [details, setDetails] = useState(loadDetails)
  const [errors, setErrors] = useState({})
  const [paymentMode, setPaymentMode] = useState('prepaid')
  const [shippingState, setShippingState] = useState({ status: 'idle', data: null, error: null })
  const [checkoutBusy, setCheckoutBusy] = useState(false)
  const [checkoutError, setCheckoutError] = useState(null)
  const [crowded, setCrowded] = useState(false)
  const [feeTry, setFeeTry] = useState(0)
  const [confirmedOrder, setConfirmedOrder] = useState(null)
  const [guestMode, setGuestMode] = useState('guest') // 'guest' | 'register'
  const [accountPassword, setAccountPassword] = useState('')
  const hasSavedLocalDetails = Boolean(!user && details.name && cleanPhone(details.phone).length === 10 && isValidPincode(details.pin))

  const savedAddresses = useMemo(
    () => (user && Array.isArray(user.addresses) ? user.addresses : []),
    [user],
  )
  const [selectedAddrId, setSelectedAddrId] = useState(() => savedAddresses[0]?.id ?? null)
  const [addingNewAddr, setAddingNewAddr] = useState(false)
  const [saveNewToAccount, setSaveNewToAccount] = useState(true)
  const [showExtras, setShowExtras] = useState(false)

  // Auto-select default saved address whenever user logs in or addresses update
  useEffect(() => {
    if (savedAddresses.length === 0) {
      setSelectedAddrId(null)
      if (user) {
        setDetails((curr) => ({
          ...curr,
          name: curr.name || user.fullName || '',
          email: curr.email || user.email || '',
          phone: curr.phone || user.phone || '',
        }))
      }
      return
    }
    setSelectedAddrId((curr) => {
      if (curr && savedAddresses.some((a) => a.id === curr)) return curr
      const def = savedAddresses.find((a) => a.isDefault) || savedAddresses[0]
      return def.id
    })
  }, [savedAddresses, user])

  const useSavedAddress = Boolean(user && savedAddresses.length > 0 && !addingNewAddr)
  const activeSaved = useSavedAddress
    ? (savedAddresses.find((a) => a.id === selectedAddrId) || savedAddresses[0])
    : null

  const activeDetails = activeSaved
    ? {
        name: activeSaved.fullName,
        phone: activeSaved.phone,
        email: user?.email || details.email || '',
        address: activeSaved.address,
        town: activeSaved.town,
        state: activeSaved.state || 'Kerala',
        pin: activeSaved.pin,
        gift: details.gift,
        note: details.note,
      }
    : details

  const codAvailable = Boolean(shippingSettings.codEnabled)
  const effectiveMode = codAvailable && paymentMode === 'cod' ? 'cod' : 'prepaid'

  const localMetrics = useMemo(
    () => calculateParcelMetrics(
      lines.map((l) => ({ qty: l.qty, shipping: l.variant.shipping })),
      { tareGrams: shippingSettings.packagingTareGrams },
    ),
    [lines, shippingSettings.packagingTareGrams],
  )

  const slabUpsell = useMemo(
    () => getSlabUpsellInfo(lines, products, { tareGrams: shippingSettings.packagingTareGrams, limit: 4 }),
    [lines, products, shippingSettings.packagingTareGrams],
  )

  const itemsKey = useMemo(() => lines.map((l) => `${l.sku}:${l.qty}`).join(','), [lines])
  const activePin = String(activeDetails.pin || '').trim()

  // Live Shiprocket serviceability lookup when 6-digit PIN or payment mode changes
  useEffect(() => {
    if (!isValidPincode(activePin) || lines.length === 0) {
      setShippingState({ status: 'idle', data: null, error: null })
      return undefined
    }

    // Immediately mark loading so stale prepaid/COD rates are never shown on submit
    setShippingState({ status: 'loading', data: null, error: null })
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const data = await api('/api/shipping-rate.php', {
          body: {
            deliveryPostcode: activePin,
            items: lines.map((l) => ({ sku: l.sku, qty: l.qty })),
            cod: effectiveMode === 'cod',
          },
          retries: 5,
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        if (data.serviceable) setShippingState({ status: 'ready', data, error: null })
        else setShippingState({ status: 'unserviceable', data, error: data.message || `Courier delivery is not available to PIN ${activePin}.` })
      } catch (err) {
        if (err.name === 'AbortError' || controller.signal.aborted) return
        // Without courier details on the server, orders go out without a separate delivery fee.
        const status = err.data?.unconfigured ? 'fallback' : 'failed'
        setShippingState({ status, data: null, error: err.data?.unconfigured ? 'Standard courier applies.' : err.message })
      }
    }, 250)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [activePin, itemsKey, effectiveMode, lines, feeTry])

  if (confirmedOrder) {
    return (
      <div className="bag">
        <h2>Order confirmed</h2>
        <div className="order-confirmed-card">
          <div className="order-confirmed-badge">
            {confirmedOrder.paymentMode === 'cod' ? 'Cash on Delivery Confirmed' : confirmedOrder.checking ? 'Payment received' : 'Payment Verified · Razorpay'}
          </div>
          <p className="order-confirmed-num">Order <strong>#{confirmedOrder.orderNumber}</strong></p>
          <p className="meta">
            {confirmedOrder.checking
              ? `Thank you, ${confirmedOrder.customerName}! Razorpay has your payment. The connection dropped before we could show the confirmation, so please do not pay again. We will confirm your order in a few minutes.`
              : `Thank you, ${confirmedOrder.customerName}! JiaJan has received your order and will pack it fresh for courier pickup.`}
          </p>
          <dl className="order-confirmed-facts">
            <div><dt>Total</dt><dd><strong>{rupees(confirmedOrder.grandTotal)}</strong></dd></div>
            {confirmedOrder.razorpayPaymentId && <div><dt>Payment ID</dt><dd><code>{confirmedOrder.razorpayPaymentId}</code></dd></div>}
            {confirmedOrder.courierName && <div><dt>Courier</dt><dd>{confirmedOrder.courierName}{confirmedOrder.estimatedEtd ? ` · Est. ${confirmedOrder.estimatedEtd}` : ''}</dd></div>}
            <div><dt>Deliver to</dt><dd>{confirmedOrder.address}, {confirmedOrder.town} — PIN {confirmedOrder.pin}</dd></div>
          </dl>
          <div className="actions">
            {confirmedOrder.receiptToken && (
              <Link
                className="btn btn-primary"
                to={`/order/${encodeURIComponent(confirmedOrder.orderNumber)}?token=${encodeURIComponent(confirmedOrder.receiptToken)}`}
                onClick={onShop}
              >
                View order details
              </Link>
            )}
            {user && <Link className="btn btn-line" to="/account" onClick={onShop}>My orders</Link>}
            <button type="button" className="btn btn-line" onClick={() => { setConfirmedOrder(null); onShop() }}>Continue shopping</button>
          </div>
        </div>
      </div>
    )
  }

  if (lines.length === 0) {
    return (
      <div className="bag">
        <h2>Your bag</h2>
        <div className="empty">
          <p>Your bag is empty.</p>
          <button type="button" className="btn btn-primary" onClick={onShop}>Browse products</button>
        </div>
      </div>
    )
  }

  const change = (field, value) => {
    const next = field === 'pin'
      ? withPinState(details, value.replace(/\D/g, '').slice(0, 6))
      : { ...details, [field]: value }
    setDetails(next)
    setErrors((current) => ({ ...current, [field]: undefined }))
    setCheckoutError(null)
    try {
      window.localStorage.setItem(DETAILS_KEY, JSON.stringify(next))
    } catch {
      // Private mode: nothing to remember.
    }
  }

  const finishOrder = (order) => {
    try {
      window.localStorage.setItem(DETAILS_KEY, JSON.stringify({ ...details, gift: '', note: '' }))
    } catch {
      // Private mode
    }
    forgetOrderTry()
    clear()
    setConfirmedOrder(order)
  }

  const soldOut = lines.filter((l) => l.variant.inStock === false)
  const activeShipping = shippingState.status === 'ready' ? shippingState.data : null
  const shippingFee = activeShipping ? activeShipping.rate : 0
  const grandTotal = unpriced === 0 ? subtotal + shippingFee : null

  const submit = async (event) => {
    event.preventDefault()
    setCheckoutError(null)

    if (unpriced > 0) {
      setCheckoutError('One or more items in your bag do not have an online price yet. Remove them to proceed with checkout.')
      return
    }
    if (shippingState.status === 'unserviceable') {
      setCheckoutError(shippingState.error || 'Delivery is not serviceable to this PIN code.')
      return
    }
    if (soldOut.length > 0) {
      setCheckoutError(`${soldOut[0].product.name} (${soldOut[0].variant.weight}) is out of stock now. Please remove it from your bag.`)
      return
    }

    if (!useSavedAddress) {
      const found = {}
      for (const [field, , , check] of FIELDS) {
        const result = check(details[field])
        if (result !== true) found[field] = result
      }
      if (!user && guestMode === 'register' && accountPassword && accountPassword.length < 6) {
        found.accountPassword = 'Password must be at least 6 characters (or leave blank for WhatsApp OTP login)'
      }
      setErrors(found)
      const first = Object.keys(found)[0]
      if (first) {
        event.currentTarget.elements[first]?.focus()
        return
      }
    }

    const createAccount = Boolean(!user && guestMode === 'register')
    const payload = {
      name: activeDetails.name,
      phone: cleanPhone(activeDetails.phone),
      email: activeDetails.email || '',
      address: activeDetails.address,
      town: activeDetails.town,
      state: activeDetails.state || 'Kerala',
      pin: activePin,
      gift: details.gift || '',
      note: details.note || '',
      items: lines.map((l) => ({ sku: l.sku, qty: l.qty })),
      expectedTotal: grandTotal,
    }
    payload.requestId = orderTryId(JSON.stringify([effectiveMode, payload]))
    if (createAccount) Object.assign(payload, { createAccount: true, accountPassword })
    const send = (body, retries) => api('/api/checkout.php', { body, retries, onWait: () => setCrowded(true) })

    setCheckoutBusy(true)
    try {
      // If signed-in user typed a new address with "Save to account", persist it automatically
      if (user && !useSavedAddress && saveNewToAccount) {
        try {
          const saved = await saveAddress({
            label: details.label || 'Home',
            fullName: payload.name,
            phone: payload.phone,
            address: payload.address,
            town: payload.town,
            state: payload.state,
            pin: payload.pin,
            isDefault: savedAddresses.length === 0,
          })
          // Keep the address just typed selected, not the old default one.
          setSelectedAddrId(Math.max(...saved.addresses.map((a) => a.id)))
          setAddingNewAddr(false)
        } catch {
          // Non-blocking: still continue with checkout
        }
      }

      if (effectiveMode === 'cod') {
        const data = await send({ action: 'place-cod-order', ...payload })
        if (data.registered) await refreshAuth()
        finishOrder(data.order)
        return
      }

      // 1. Create authoritative Razorpay order on server
      const orderData = await send({ action: 'create-razorpay-order', ...payload })
      if (orderData.alreadyDone) {
        finishOrder(orderData.order)
        return
      }
      if (orderData.registered) await refreshAuth()

      // 2. Load Razorpay Checkout modal
      const Razorpay = await loadRazorpay()
      await new Promise((resolve, reject) => {
        const rzp = new Razorpay({
          key: orderData.keyId,
          amount: orderData.amountPaise,
          currency: orderData.currency || 'INR',
          name: HOUSE.brand,
          description: `Order ${orderData.orderNumber}`,
          order_id: orderData.razorpayOrderId,
          prefill: {
            name: payload.name.trim(),
            email: payload.email.trim() || undefined,
            contact: payload.phone,
          },
          notes: {
            order_number: orderData.orderNumber,
            pin: payload.pin,
          },
          theme: { color: '#5E3523' },
          modal: {
            ondismiss: () => {
              setCheckoutError('The payment was not finished. Your bag is still here, so you can try again.')
              resolve('dismissed')
            },
          },
          handler: async (response) => {
            try {
              const verified = await send({
                action: 'verify-razorpay-payment',
                orderNumber: orderData.orderNumber,
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              }, 5)
              finishOrder(verified.order)
              resolve('paid')
            } catch (err) {
              if (err.status === 400 || err.status === 404) {
                reject(err)
                return
              }
              // Paid, but our server could not be reached. Razorpay tells the server by itself, so never ask to pay again.
              finishOrder({
                orderNumber: orderData.orderNumber,
                customerName: payload.name.trim(),
                grandTotal: orderData.grandTotal,
                paymentMode: 'prepaid',
                razorpayPaymentId: response.razorpay_payment_id,
                address: payload.address,
                town: payload.town,
                pin: payload.pin,
                checking: true,
              })
              resolve('paid')
            }
          },
        })
        rzp.on('payment.failed', (resp) => {
          reject(new Error(resp?.error?.description || 'Payment failed. Please try again.'))
        })
        rzp.open()
      })
    } catch (err) {
      setCheckoutError(err.message || 'Checkout could not be completed.')
      if (err.data?.startAgain) forgetOrderTry()
      if (err.data?.totalChanged) {
        setShippingState((curr) => ({ status: 'ready', data: { ...curr.data, serviceable: true, rate: err.data.shippingFee }, error: null }))
        refreshCatalog()
      } else if (err.data?.sku) {
        refreshCatalog()
      }
    } finally {
      setCheckoutBusy(false)
      setCrowded(false)
    }
  }

  return (
    <div className="bag">
      <h2>Your bag <span>({count})</span></h2>

      <ul className="lines">
        {lines.map(({ sku, product, variant, qty }) => (
          <li key={sku}>
            <div className="line-photo" style={{ '--bg': product.media.bg }}><Shot product={product} view={variant.view || product.media.main} alt="" sizes="72px" /></div>
            <div>
              <strong>{product.name}</strong>
              <span className="meta">{variant.weight}</span>
              {variant.inStock === false && <span className="line-soldout">Out of stock. Please remove it.</span>}
              <Stepper sku={sku} label={`${product.name} ${variant.weight}`} />
            </div>
            <span className="price">{variant.price === null ? 'Price soon' : rupees(variant.price * qty)}</span>
          </li>
        ))}
      </ul>

      <div className="bag-summary">
        <div className="summary-row">
          <span>Subtotal</span>
          <strong>{subtotal > 0 ? rupees(subtotal) : '—'}</strong>
        </div>

        <div className="summary-row">
          <span>
            Delivery fee
            <small className="summary-sub">Parcel weight: {localMetrics.appliedWeightKg} kg</small>
          </span>
          <strong>
            {shippingState.status === 'loading'
              ? 'Checking…'
              : activeShipping
                ? activeShipping.rate === 0 ? 'Free' : rupees(activeShipping.rate)
                : shippingState.status === 'fallback'
                  ? 'Standard'
                  : isValidPincode(activePin)
                    ? '—'
                    : 'Select / enter PIN'}
          </strong>
        </div>

        {activeShipping && (
          <p className="ship-ok" role="status">
            {activeShipping.courierName}
            {activeShipping.etd ? ` · Est. delivery ${activeShipping.etd}` : activeShipping.estimatedDays ? ` · Est. ${activeShipping.estimatedDays} days` : ''}
            {activeShipping.freeShippingApplied ? ' · Free shipping applied!' : ''}
          </p>
        )}
        {shippingState.status === 'unserviceable' && (
          <div className="ship-warn" role="alert">
            <p>{shippingState.error}</p>
            {shippingState.data?.prepaidAvailable && (
              <button type="button" className="mini-action" onClick={() => { setPaymentMode('prepaid'); setCheckoutError(null) }}>Pay online instead</button>
            )}
          </div>
        )}
        {shippingState.status === 'failed' && (
          <div className="ship-warn" role="alert">
            <p>{shippingState.error}</p>
            <button type="button" className="mini-action" onClick={() => setFeeTry((n) => n + 1)}>Check again</button>
          </div>
        )}
        {shippingState.status === 'fallback' && (
          <p className="meta ship-note">{shippingState.error}</p>
        )}

        <div className="total">
          <span>Total payable</span>
          <strong>{grandTotal !== null ? rupees(grandTotal) : '—'}</strong>
        </div>
        {unpriced > 0 && (
          <p className="ship-warn">Some items do not have a price set yet. Remove them to pay online.</p>
        )}
      </div>

      {activeShipping?.freeShippingApplied ? (
        <div className="slab-upsell slab-upsell-full" role="status">
          <strong>Free shipping unlocked!</strong>
          <p className="meta">Add any extra items with ₹0 delivery charge.</p>
        </div>
      ) : slabUpsell.remainingGrams > 0 && slabUpsell.suggestions.length > 0 ? (
        <div className="slab-upsell" aria-label="Add more products with no extra shipping charge">
          <div className="slab-upsell-head">
            <strong>
              {activeShipping
                ? `Same ${rupees(activeShipping.rate)} shipping — add up to ${slabUpsell.remainingGrams} g more for ₹0 extra delivery!`
                : `Add up to ${slabUpsell.remainingGrams} g more at the same ${slabUpsell.appliedWeightKg} kg shipping charge!`}
            </strong>
            <span className="meta">{slabUpsell.usedGrams} g / {slabUpsell.slabGrams} g used</span>
          </div>
          <div className="slab-bar" aria-hidden="true">
            <span style={{ width: `${slabUpsell.fillPercent}%` }} />
          </div>
          <ul className="slab-rail">
            {slabUpsell.suggestions.map(({ product, variant, weightGrams }) => (
              <li key={variant.sku} className="slab-card">
                <div className="slab-card-pic" style={{ '--bg': product.media?.bg || '#f6efed' }}>
                  <Shot product={product} view={variant.view || product.media?.main} alt="" sizes="56px" />
                </div>
                <div className="slab-card-info">
                  <strong>{product.short || product.name}</strong>
                  <span className="meta">{variant.weight} · {rupees(variant.price)} · {weightGrams} g</span>
                </div>
                <button
                  type="button"
                  className="mini-action mini-primary"
                  onClick={() => add(variant.sku, product.name)}
                >
                  + Add
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="slab-upsell slab-upsell-full" role="status">
          <strong>Great value parcel!</strong>
          <p className="meta">Your {slabUpsell.appliedWeightKg} kg shipping slab is packed efficiently ({slabUpsell.usedGrams} g / {slabUpsell.slabGrams} g).</p>
        </div>
      )}

      <form onSubmit={submit} noValidate>
        <div className="bag-form-head">
          <h3>{useSavedAddress ? 'Select delivery address' : 'Delivery & payment'}</h3>
          {!user ? (
            <Link className="bag-signin-link" to="/account" onClick={onShop}>Sign in</Link>
          ) : (
            <Link className="bag-signin-link" to="/account" onClick={onShop}>Manage addresses</Link>
          )}
        </div>

        {!user && (
          <div className="guest-choice-box">
            <div className="chips" role="group" aria-label="Guest or Register">
              <button
                type="button"
                className="chip"
                aria-pressed={guestMode === 'guest'}
                onClick={() => { setGuestMode('guest'); setCheckoutError(null) }}
              >
                Continue as guest
              </button>
              <button
                type="button"
                className="chip"
                aria-pressed={guestMode === 'register'}
                onClick={() => { setGuestMode('register'); setCheckoutError(null) }}
              >
                Register &amp; save
              </button>
            </div>
            <p className="meta">
              {guestMode === 'register'
                ? 'Creates your JiaJan account automatically using your delivery details below — saves your address & tracks this order in your dashboard.'
                : hasSavedLocalDetails
                  ? 'We remembered your details from last time — switch to "Register with these details" to save them in an account, or continue as guest.'
                  : 'Order directly without creating an account, or choose Register to save your address & track orders.'}
            </p>
          </div>
        )}

        {useSavedAddress ? (
          <div className="bag-addr-picker" role="radiogroup" aria-label="Saved delivery addresses">
            {savedAddresses.map((addr) => {
              const selected = activeSaved?.id === addr.id
              return (
                <button
                  key={addr.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`bag-addr-option ${selected ? 'is-selected' : ''}`}
                  onClick={() => { setSelectedAddrId(addr.id); setCheckoutError(null) }}
                >
                  <div className="bag-addr-option-head">
                    <span className="bag-addr-radio" aria-hidden="true" />
                    <strong>{addr.label || 'Home'}</strong>
                    {addr.isDefault && <span className="status-pill status-confirmed">Default</span>}
                  </div>
                  <p>{addr.fullName} · +91 {String(addr.phone || '').replace(/\D/g, '').slice(-10)}</p>
                  <p className="meta">{addr.address}, {addr.town}, {addr.state || 'Kerala'} — PIN {addr.pin}</p>
                </button>
              )
            })}
            <button
              type="button"
              className="mini-action"
              onClick={() => {
                setAddingNewAddr(true)
                setDetails((curr) => ({
                  ...BLANK,
                  name: user.fullName || curr.name || '',
                  phone: user.phone || curr.phone || '',
                  email: user.email || curr.email || '',
                  gift: curr.gift,
                  note: curr.note,
                }))
              }}
            >
              + Deliver to a different address
            </button>
          </div>
        ) : (
          <>
            {user && savedAddresses.length > 0 && (
              <button type="button" className="mini-action" onClick={() => setAddingNewAddr(false)}>
                ← Choose from saved addresses
              </button>
            )}
            {FIELDS.map(([field, label, props]) => (
              <label key={field} className={`field field-${field}`}>
                <span>{label}</span>
                <input
                  name={field}
                  value={details[field]}
                  onChange={(e) => change(field, e.target.value)}
                  aria-invalid={Boolean(errors[field])}
                  {...props}
                />
                {errors[field] && <small role="alert">{errors[field]}</small>}
              </label>
            ))}
            {!user && guestMode === 'register' && (
              <label className="field">
                <span>Account password (optional — or sign in later with WhatsApp OTP)</span>
                <input
                  name="accountPassword"
                  type="password"
                  minLength={6}
                  placeholder="Min 6 characters (optional)"
                  value={accountPassword}
                  onChange={(e) => { setAccountPassword(e.target.value); setErrors((c) => ({ ...c, accountPassword: undefined })) }}
                  aria-invalid={Boolean(errors.accountPassword)}
                  autoComplete="new-password"
                />
                {errors.accountPassword && <small role="alert">{errors.accountPassword}</small>}
              </label>
            )}
            {user && (
              <label className="field-check">
                <input type="checkbox" checked={saveNewToAccount} onChange={(e) => setSaveNewToAccount(e.target.checked)} />
                <span>Save this address to my account for 1-click checkout next time</span>
              </label>
            )}
          </>
        )}

        <div>
          <button type="button" className="bag-signin-link" onClick={() => setShowExtras((s) => !s)}>
            {showExtras ? 'Hide gift tag & delivery note' : '+ Add gift tag or delivery note (optional)'}
          </button>
        </div>
        {showExtras && (
          <>
            <label className="field">
              <span>Gift tag name (optional)</span>
              <input name="gift" maxLength={160} value={details.gift} onChange={(e) => change('gift', e.target.value)} />
            </label>
            <label className="field">
              <span>Delivery note (optional)</span>
              <input name="note" maxLength={500} value={details.note} onChange={(e) => change('note', e.target.value)} />
            </label>
          </>
        )}

        <div className="chips pay-choice" role="group" aria-label="Payment method">
          <button
            type="button"
            className="chip"
            aria-pressed={effectiveMode === 'prepaid'}
            onClick={() => { setPaymentMode('prepaid'); setCheckoutError(null) }}
          >
            Pay Online (Razorpay)
          </button>
          {codAvailable && (
            <button
              type="button"
              className="chip"
              aria-pressed={effectiveMode === 'cod'}
              onClick={() => { setPaymentMode('cod'); setCheckoutError(null) }}
            >
              Cash on Delivery
            </button>
          )}
        </div>

        {checkoutError && <p className="form-error" role="alert">{checkoutError}</p>}

        <button
          type="submit"
          className="btn btn-primary"
          disabled={checkoutBusy || unpriced > 0 || soldOut.length > 0 || ['loading', 'unserviceable', 'failed'].includes(shippingState.status)}
        >
          {checkoutBusy && crowded
            ? 'Many people are ordering. Please wait…'
            : checkoutBusy
            ? (effectiveMode === 'cod' ? 'Confirming order…' : 'Opening Razorpay…')
            : shippingState.status === 'loading'
              ? 'Calculating delivery fee…'
              : effectiveMode === 'cod'
                ? `Confirm COD Order${grandTotal !== null ? ` · ${rupees(grandTotal)}` : ''}`
                : `Pay ${grandTotal !== null ? rupees(grandTotal) : ''} with Razorpay`}
        </button>

        <p className="meta">
          {effectiveMode === 'cod'
            ? 'Pay in cash or UPI when your courier delivers the parcel.'
            : 'Secured by Razorpay · UPI, Credit/Debit Cards, Netbanking & Wallets.'}
        </p>
      </form>
    </div>
  )
}
