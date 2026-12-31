import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { rupees } from '../lib/order'
import { isValidPincode, withPinState } from '../lib/shipping'
import { Link, navigate, nextPage } from '../lib/router'

const BLANK_ADDRESS = { id: null, label: 'Home', fullName: '', phone: '', address: '', town: '', state: 'Kerala', pin: '', isDefault: true }

/** Seconds until a new code can be asked for. */
function useCooldown(start = 0) {
  const [left, setLeft] = useState(start)
  useEffect(() => {
    if (left <= 0) return undefined
    const t = window.setInterval(() => setLeft((c) => (c > 1 ? c - 1 : 0)), 1000)
    return () => window.clearInterval(t)
  }, [left])
  return [left, setLeft]
}

/** Second step of "Create account": the code that was sent to the email or to the WhatsApp number. */
function SignupCodeForm({ form, sent, onSent, onBack }) {
  const { signup, otpWays } = useAuth()
  const [code, setCode] = useState('')
  const [left, setLeft] = useCooldown(sent.cooldownSeconds)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const byPhone = sent.by === 'phone'

  const run = async (work) => {
    setError(null)
    setBusy(true)
    try {
      await work()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  const submit = (e) => {
    e.preventDefault()
    run(() => signup({ ...form, verifyBy: sent.by, code }))
  }
  const resend = () => run(async () => {
    const again = await signup({ ...form, verifyBy: sent.by })
    setCode('')
    setLeft(again.cooldownSeconds || 0)
    onSent(again)
  })

  return (
    <form className="account-form" onSubmit={submit}>
      <div className="otp-banner">
        <span role="status">OTP sent {byPhone ? 'on WhatsApp ' : ''}to <strong>{byPhone ? `+91 ${sent.to}` : sent.to}</strong></span>
        <button type="button" className="bag-signin-link" onClick={onBack}>Change details</button>
      </div>
      {sent.devOtp && <p className="form-ok" role="status">Test code on this computer: <strong>{sent.devOtp}</strong></p>}
      <label className="field">
        <span>{byPhone ? '6-digit WhatsApp OTP' : '6-digit OTP from the email'}</span>
        <input
          className="otp-input"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          pattern="[0-9]{6}"
          title="6 digits"
          placeholder="••••••"
          required
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
        />
      </label>
      <p className="meta">
        {byPhone ? 'Not there? ' : 'Not there? Look in the spam folder too. '}
        {otpWays.email && otpWays.phone && `You can also press “Change details” and choose ${byPhone ? 'Email' : 'WhatsApp'}.`}
      </p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Please wait…' : 'Verify & create account'}</button>
        <button type="button" className="btn btn-line" disabled={busy || left > 0} onClick={resend}>{left > 0 ? `Resend OTP in ${left}s` : 'Resend OTP'}</button>
      </div>
    </form>
  )
}

/** Proves the mobile number with a WhatsApp code. Guest orders made with that number then show up here. */
function VerifyNumber({ user, onDone }) {
  const { sendWhatsAppOtp, verifyWhatsAppOtp } = useAuth()
  const [phone, setPhone] = useState(user.phone || '')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      if (sent) {
        await verifyWhatsAppOtp({ phone, otp: code })
        onDone()
      } else {
        setSent(await sendWhatsAppOtp(phone))
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="account-form verify-number" onSubmit={submit}>
      <h3>Ordered before as a guest?</h3>
      <p className="meta">Confirm your WhatsApp number and those orders will show here too.</p>
      {sent ? (
        <label className="field">
          <span>6-digit code sent to +91 {phone}</span>
          <input
            className="otp-input"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            required
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
        </label>
      ) : (
        <label className="field">
          <span>WhatsApp mobile number</span>
          <input
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(-10))}
          />
        </label>
      )}
      {sent?.devMode && sent?.devOtp && <p className="form-ok" role="status">Test code on this computer: <strong>{sent.devOtp}</strong></p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-line" disabled={busy}>{busy ? 'Please wait…' : sent ? 'Confirm number' : 'Send code on WhatsApp'}</button>
    </form>
  )
}

export function AccountPage({ search = '' }) {
  const { user, isAdmin, loading, otpWays, signup, login, sendWhatsAppOtp, verifyWhatsAppOtp, logout, saveAddress, deleteAddress, setDefaultAddress } = useAuth()
  const [mode, setMode] = useState('whatsapp')
  const [form, setForm] = useState({ email: '', password: '', fullName: '', phone: '', address: '', town: '', pin: '' })
  const [otpPhone, setOtpPhone] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [otpName, setOtpName] = useState('')
  const [otpStep, setOtpStep] = useState('phone') // 'phone' | 'code'
  const [otpMeta, setOtpMeta] = useState(null)
  const [cooldown, setCooldown] = useCooldown()
  const [signupSent, setSignupSent] = useState(null) // set while a new account waits for its code
  const [verifyBy, setVerifyBy] = useState('email') // where the new customer wants the code: 'email' | 'phone'
  const [addressForm, setAddressForm] = useState(BLANK_ADDRESS)
  const [showAddrForm, setShowAddrForm] = useState(false)
  const [orders, setOrders] = useState([])
  const [ordersLoading, setOrdersLoading] = useState(false)
  const [ordersError, setOrdersError] = useState(null)
  const [status, setStatus] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  const loadOrders = async () => {
    setOrdersLoading(true)
    setOrdersError(null)
    try {
      setOrders((await api('/api/orders')).orders || [])
    } catch (err) {
      setOrdersError(err.message)
    } finally {
      setOrdersLoading(false)
    }
  }

  // Signed in from a review or order link: go back there.
  const next = nextPage(search)
  useEffect(() => {
    if (user && next) navigate(next, { replace: true })
  }, [user, next])

  useEffect(() => {
    setStatus(null)
    setError(null)
    if (!user) return
    const hasAddresses = Array.isArray(user.addresses) && user.addresses.length > 0
    setShowAddrForm(!hasAddresses)
    setAddressForm({
      ...BLANK_ADDRESS,
      fullName: user.fullName || '',
      phone: user.phone || '',
      address: user.address || '',
      town: user.town || '',
      pin: user.pin || '',
      isDefault: !hasAddresses,
    })
    loadOrders()
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleLogout = async () => {
    await logout()
    setMode('whatsapp')
    setOtpStep('phone')
    setOtpPhone('')
    setOtpCode('')
    setOtpName('')
    setOtpMeta(null)
    setCooldown(0)
    setSignupSent(null)
    setStatus(null)
    setError(null)
    setForm({ email: '', password: '', fullName: '', phone: '', address: '', town: '', pin: '' })
  }

  if (loading) {
    return <div className="wrap account-page"><p className="meta">Loading your account…</p></div>
  }

  if (!user) {
    const codeBy = otpWays.phone && (verifyBy === 'phone' || !otpWays.email) ? 'phone' : 'email'

    const requestOtp = async (e) => {
      e?.preventDefault()
      setError(null)
      const digits = otpPhone.replace(/\D/g, '').slice(-10)
      if (!/^[6-9]\d{9}$/.test(digits)) {
        setError('Enter a valid 10-digit WhatsApp mobile number.')
        return
      }
      setBusy(true)
      try {
        const res = await sendWhatsAppOtp(digits)
        setOtpPhone(digits)
        setOtpMeta(res)
        setOtpStep('code')
        setCooldown(res.cooldownSeconds || 60)
      } catch (err) {
        setError(err.message)
      } finally {
        setBusy(false)
      }
    }

    const submitOtpVerify = async (e) => {
      e.preventDefault()
      setError(null)
      const code = otpCode.replace(/\D/g, '')
      if (code.length !== 6) {
        setError('Enter the 6-digit OTP sent to your WhatsApp.')
        return
      }
      setBusy(true)
      try {
        await verifyWhatsAppOtp({ phone: otpPhone, otp: code, fullName: otpName.trim() })
      } catch (err) {
        setError(err.message)
      } finally {
        setBusy(false)
      }
    }

    const submitAuth = async (e) => {
      e.preventDefault()
      setError(null)
      setBusy(true)
      try {
        if (mode === 'login') {
          await login({ email: form.email, password: form.password })
        } else {
          if (form.pin && !isValidPincode(form.pin)) {
            throw new Error('Enter a valid 6-digit PIN code.')
          }
          const res = await signup({ ...form, verifyBy: codeBy })
          if (res.needsCode) setSignupSent(res)
        }
      } catch (err) {
        setError(err.message)
      } finally {
        setBusy(false)
      }
    }

    return (
      <div className="wrap account-page">
        <div className="account-card">
          <div className="chips" role="tablist" aria-label="Sign in method">
            <button type="button" className="chip" aria-pressed={mode === 'whatsapp'} onClick={() => { setMode('whatsapp'); setError(null) }}>WhatsApp OTP</button>
            <button type="button" className="chip" aria-pressed={mode === 'login'} onClick={() => { setMode('login'); setError(null) }}>Email sign in</button>
            <button type="button" className="chip" aria-pressed={mode === 'signup'} onClick={() => { setMode('signup'); setError(null) }}>Create account</button>
          </div>

          {mode === 'whatsapp' ? (
            <>
              <h1>Sign in with WhatsApp OTP</h1>
              <p className="meta">
                Enter your 10-digit WhatsApp number to receive a 6-digit login code — works for both returning and new customers.
              </p>

              {otpStep === 'phone' ? (
                <form className="account-form" onSubmit={requestOtp}>
                  <label className="field">
                    <span>WhatsApp mobile number</span>
                    <div className="phone-input-wrap">
                      <span className="phone-prefix">+91</span>
                      <input
                        type="tel"
                        inputMode="numeric"
                        autoComplete="tel-national"
                        maxLength={10}
                        placeholder="9876543210"
                        required
                        value={otpPhone}
                        onChange={(e) => setOtpPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                      />
                    </div>
                  </label>
                  {error && <p className="form-error" role="alert">{error}</p>}
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? 'Sending OTP…' : 'Send OTP on WhatsApp'}
                  </button>
                </form>
              ) : (
                <form className="account-form" onSubmit={submitOtpVerify}>
                  <div className="otp-banner">
                    <span>OTP sent on WhatsApp to <strong>+91 {otpPhone}</strong></span>
                    <button
                      type="button"
                      className="bag-signin-link"
                      onClick={() => { setOtpStep('phone'); setOtpCode(''); setOtpMeta(null); setError(null) }}
                    >
                      Change number
                    </button>
                  </div>

                  {otpMeta?.devMode && otpMeta?.devOtp && (
                    <p className="form-ok" role="status">
                      Local dev preview (Meta WhatsApp token not in <code>.env</code>): Your test OTP is <strong>{otpMeta.devOtp}</strong>
                    </p>
                  )}

                  {otpMeta && !otpMeta.isExistingUser && (
                    <label className="field">
                      <span>Your name (optional)</span>
                      <input
                        value={otpName}
                        onChange={(e) => setOtpName(e.target.value)}
                        autoComplete="name"
                        placeholder="e.g. Anitha Nair"
                      />
                    </label>
                  )}

                  <label className="field">
                    <span>6-digit WhatsApp OTP</span>
                    <input
                      className="otp-input"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      placeholder="••••••"
                      required
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    />
                  </label>

                  {error && <p className="form-error" role="alert">{error}</p>}

                  <div className="actions">
                    <button type="submit" className="btn btn-primary" disabled={busy}>
                      {busy ? 'Verifying…' : 'Verify & Sign in'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-line"
                      disabled={busy || cooldown > 0}
                      onClick={requestOtp}
                    >
                      {cooldown > 0 ? `Resend OTP in ${cooldown}s` : 'Resend OTP'}
                    </button>
                  </div>
                </form>
              )}
            </>
          ) : mode === 'signup' && signupSent ? (
            <>
              <h1>{signupSent.by === 'phone' ? 'Check your WhatsApp' : 'Check your email'}</h1>
              <SignupCodeForm form={form} sent={signupSent} onSent={setSignupSent} onBack={() => setSignupSent(null)} />
            </>
          ) : (
            <>
              <h1>{mode === 'login' ? 'Sign in with Email' : 'Create your account'}</h1>
              <p className="meta">
                {mode === 'login'
                  ? 'Sign in with your email & password (also used for Admin login).'
                  : 'Create an account with email & password to save your address, PIN code, and order history.'}
              </p>

              <form className="account-form" onSubmit={submitAuth}>
                {mode === 'signup' && (
                  <label className="field">
                    <span>Full name</span>
                    <input required maxLength={120} value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} autoComplete="name" />
                  </label>
                )}
                <label className="field">
                  <span>Email</span>
                  <input type="email" required maxLength={190} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="email" />
                </label>
                <label className="field">
                  <span>Password</span>
                  <input type="password" required minLength={6} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
                </label>

                {mode === 'signup' && (
                  <>
                    {otpWays.email && otpWays.phone && (
                      <div className="field" role="group" aria-labelledby="otp-choice">
                        <span id="otp-choice">Get your OTP on</span>
                        <div className="chips">
                          <button type="button" className="chip" aria-pressed={codeBy === 'email'} onClick={() => setVerifyBy('email')}>Email</button>
                          <button type="button" className="chip" aria-pressed={codeBy === 'phone'} onClick={() => setVerifyBy('phone')}>WhatsApp</button>
                        </div>
                      </div>
                    )}
                    <label className="field">
                      <span>{codeBy === 'phone' ? 'WhatsApp number' : 'WhatsApp phone (optional)'}</span>
                      <input type="tel" required={codeBy === 'phone'} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} autoComplete="tel" />
                    </label>
                    <div className="form-row-2">
                      <label className="field">
                        <span>Town (optional)</span>
                        <input maxLength={120} value={form.town} onChange={(e) => setForm({ ...form, town: e.target.value })} autoComplete="address-level2" />
                      </label>
                      <label className="field">
                        <span>PIN code (optional)</span>
                        <input value={form.pin} maxLength={6} inputMode="numeric" onChange={(e) => setForm({ ...form, pin: e.target.value.replace(/\D/g, '').slice(0, 6) })} autoComplete="postal-code" />
                      </label>
                    </div>
                    <label className="field">
                      <span>Address (optional)</span>
                      <input maxLength={500} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} autoComplete="street-address" />
                    </label>
                  </>
                )}

                {error && <p className="form-error" role="alert">{error}</p>}
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    )
  }

  const addresses = Array.isArray(user.addresses) ? user.addresses : []

  const openAddAddress = () => {
    setError(null)
    setStatus(null)
    setAddressForm({
      ...BLANK_ADDRESS,
      fullName: user.fullName || '',
      phone: user.phone || '',
      isDefault: addresses.length === 0,
    })
    setShowAddrForm(true)
  }

  const openEditAddress = (addr) => {
    setError(null)
    setStatus(null)
    setAddressForm({
      id: addr.id,
      label: addr.label || 'Home',
      fullName: addr.fullName || '',
      phone: addr.phone || '',
      address: addr.address || '',
      town: addr.town || '',
      state: addr.state || 'Kerala',
      pin: addr.pin || '',
      isDefault: Boolean(addr.isDefault),
    })
    setShowAddrForm(true)
  }

  const submitAddress = async (e) => {
    e.preventDefault()
    setError(null)
    setStatus(null)
    setBusy(true)
    try {
      const wasEdit = Boolean(addressForm.id)
      await saveAddress(addressForm)
      setShowAddrForm(false)
      setStatus(wasEdit ? 'Address updated! Your bag will use this saved address.' : 'Address saved! You can now select it in one click during checkout.')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const handleSetDefault = async (id) => {
    setError(null)
    setStatus(null)
    setBusy(true)
    try {
      await setDefaultAddress(id)
      setStatus('Default delivery address updated.')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteAddress = async (id) => {
    setError(null)
    setStatus(null)
    setBusy(true)
    try {
      await deleteAddress(id)
      setStatus('Address removed.')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="wrap account-page">
      <div className="account-head">
        <div>
          <h1>Hello, {user.fullName || user.email || `+91 ${user.phone}`}</h1>
          <p className="meta">
            {[user.email, user.phone ? `+91 ${user.phone.replace(/\D/g, '').slice(-10)}` : null, isAdmin ? 'Admin' : null].filter(Boolean).join(' · ')}
          </p>
        </div>
        <div className="actions">
          {isAdmin && <Link className="btn btn-primary" to="/admin">Open Admin Panel</Link>}
          <button type="button" className="btn btn-line" onClick={handleLogout}>Sign out</button>
        </div>
      </div>

      <div className="account-grid">
        <section className="account-card">
          <div className="admin-editor-head">
            <div>
              <h2>Saved delivery addresses</h2>
              <p className="meta">Select any address in one click during checkout — no need to re-type details.</p>
            </div>
            {!showAddrForm && (
              <button type="button" className="mini-action mini-primary" onClick={openAddAddress}>+ Add address</button>
            )}
          </div>

          {error && <p className="form-error" role="alert">{error}</p>}
          {status && <p className="form-ok" role="status">{status}</p>}

          {addresses.length > 0 && (
            <ul className="saved-addr-list">
              {addresses.map((addr) => (
                <li key={addr.id} className={`saved-addr-card ${addr.isDefault ? 'is-default' : ''}`}>
                  <div className="saved-addr-top">
                    <div className="saved-addr-badges">
                      <strong>{addr.label || 'Home'}</strong>
                      {addr.isDefault && <span className="status-pill status-confirmed">Default</span>}
                    </div>
                    <div className="saved-addr-btns">
                      <button type="button" className="mini-action" disabled={busy} onClick={() => openEditAddress(addr)}>Update</button>
                      {!addr.isDefault && (
                        <button type="button" className="mini-action" disabled={busy} onClick={() => handleSetDefault(addr.id)}>Set default</button>
                      )}
                      <button type="button" className="mini-action" disabled={busy} onClick={() => handleDeleteAddress(addr.id)}>Delete</button>
                    </div>
                  </div>
                  <p><strong>{addr.fullName}</strong> · +91 {String(addr.phone || '').replace(/\D/g, '').slice(-10)}</p>
                  <p className="meta">{addr.address}, {addr.town}, {addr.state || 'Kerala'} — PIN {addr.pin}</p>
                </li>
              ))}
            </ul>
          )}

          {showAddrForm && (
            <form className="account-form saved-addr-form" onSubmit={submitAddress}>
              <div className="admin-editor-head">
                <h3>{addressForm.id ? 'Update address' : 'Add delivery address'}</h3>
                {addresses.length > 0 && (
                  <button type="button" className="mini-action" onClick={() => setShowAddrForm(false)}>Cancel</button>
                )}
              </div>
              <div className="chips" role="group" aria-label="Address label">
                {['Home', 'Work', 'Other'].map((lbl) => (
                  <button
                    key={lbl}
                    type="button"
                    className="chip"
                    aria-pressed={addressForm.label === lbl}
                    onClick={() => setAddressForm({ ...addressForm, label: lbl })}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <div className="form-row-2">
                <label className="field">
                  <span>Full name</span>
                  <input required maxLength={120} value={addressForm.fullName} onChange={(e) => setAddressForm({ ...addressForm, fullName: e.target.value })} autoComplete="name" />
                </label>
                <label className="field">
                  <span>Mobile (10 digits)</span>
                  <input required inputMode="tel" maxLength={13} value={addressForm.phone} onChange={(e) => setAddressForm({ ...addressForm, phone: e.target.value })} autoComplete="tel" />
                </label>
              </div>
              <label className="field">
                <span>House / Street address</span>
                <input required maxLength={500} value={addressForm.address} onChange={(e) => setAddressForm({ ...addressForm, address: e.target.value })} autoComplete="street-address" />
              </label>
              <div className="form-row-2">
                <label className="field">
                  <span>Town / City</span>
                  <input required maxLength={120} value={addressForm.town} onChange={(e) => setAddressForm({ ...addressForm, town: e.target.value })} autoComplete="address-level2" />
                </label>
                <label className="field">
                  <span>PIN code</span>
                  <input required value={addressForm.pin} maxLength={6} inputMode="numeric" onChange={(e) => setAddressForm(withPinState(addressForm, e.target.value.replace(/\D/g, '').slice(0, 6)))} autoComplete="postal-code" />
                </label>
              </div>
              <label className="field">
                <span>State</span>
                <input required maxLength={80} value={addressForm.state} onChange={(e) => setAddressForm({ ...addressForm, state: e.target.value })} autoComplete="address-level1" />
              </label>
              <label className="field-check">
                <input type="checkbox" checked={Boolean(addressForm.isDefault)} onChange={(e) => setAddressForm({ ...addressForm, isDefault: e.target.checked })} />
                <span>Set as default delivery address</span>
              </label>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Saving…' : addressForm.id ? 'Update address' : 'Save address'}
              </button>
            </form>
          )}
        </section>

        <section className="account-card">
          <div className="admin-editor-head">
            <div>
              <h2>Your orders ({orders.length})</h2>
              <p className="meta">Track payment status, courier pickup, and Shiprocket AWB live.</p>
            </div>
            <button
              type="button"
              className="mini-action"
              disabled={ordersLoading}
              onClick={loadOrders}
            >
              {ordersLoading ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
          {ordersLoading ? (
            <p className="meta">Loading orders…</p>
          ) : ordersError ? (
            <p className="form-error" role="alert">{ordersError}</p>
          ) : orders.length === 0 ? (
            <div className="empty-inline">
              <p className="meta">No orders yet. Once you place an order, it will appear here automatically.</p>
              <Link className="btn btn-line" to="/shop">Browse products</Link>
            </div>
          ) : (
            <ul className="order-list">
              {orders.map((order) => {
                const totalQty = (order.items || []).reduce((s, it) => s + Number(it.qty || 1), 0)
                const firstItem = order.items?.[0]?.name || 'Order items'
                const itemSummary = order.items?.length > 1
                  ? `${firstItem} + ${order.items.length - 1} more`
                  : firstItem
                return (
                  <li key={order.id}>
                    <Link className="order-card order-card-link" to={`/order/${encodeURIComponent(order.orderNumber)}`}>
                      <div className="order-card-top">
                        <strong>{order.orderNumber}</strong>
                        <span className={`status-pill status-${order.status}`}>{order.status.replace(/_/g, ' ')}</span>
                      </div>
                      <p className="order-card-summary">{itemSummary} <span className="meta">({totalQty} {totalQty === 1 ? 'item' : 'items'})</span></p>
                      <p className="meta">
                        {new Date(order.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                        {' · '}
                        {order.paymentMode === 'cod' ? 'Cash on Delivery' : order.paymentStatus === 'paid' ? 'Paid via Razorpay' : 'Payment Pending'}
                        {order.awbCode ? ` · AWB ${order.awbCode}` : ''}
                      </p>
                      <div className="order-card-totals">
                        <strong>{rupees(order.grandTotal ?? order.subtotal)}</strong>
                        <span className="bag-signin-link">View full details →</span>
                      </div>
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}
          {!user.phoneVerified && <VerifyNumber user={user} onDone={loadOrders} />}
        </section>
      </div>
    </div>
  )
}
