import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { RANGES } from '../data/catalog'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useCatalog } from '../lib/catalogStore'
import { rupees } from '../lib/order'
import { isValidPincode } from '../lib/shipping'
import { Link } from '../lib/router'

async function adminPost(payload) {
  const res = await fetch('/api/admin', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Admin request failed')
  return data
}

/** The form opens above the list, so bring it on screen. A delete question brings itself there by taking the focus. */
const showEditor = (form) => { if (form && !form.querySelector('[role=alertdialog]')) form.scrollIntoView({ block: 'start' }) }

export function AdminPage() {
  const { user, isAdmin, loading: authLoading } = useAuth()
  const { refreshCatalog } = useCatalog()
  const [tab, setTab] = useState('products')
  const [data, setData] = useState({ products: [], orders: [], moreOrders: false, orderStats: null, shippingSettings: null })
  const [loading, setLoading] = useState(true)
  const [rangeFilter, setRangeFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [orderFilter, setOrderFilter] = useState('all')
  const [orderSearch, setOrderSearch] = useState('')
  const [ordersBusy, setOrdersBusy] = useState(false)
  const [drafts, setDrafts] = useState({})
  const [editingProduct, setEditingProduct] = useState(null)
  const [deleting, setDeleting] = useState(null) // what the owner is asked about: { slug, sku?, label }
  const [creating, setCreating] = useState(false)
  const [newProd, setNewProd] = useState({ name: '', range: 'soap', type: 'Herbal Bar', weight: '100 g', price: '', weightGrams: 115, length: 8.5, breadth: 6.5, height: 3.0, tagline: '' })
  const [settingsForm, setSettingsForm] = useState({ pickupPincode: '683550', packagingTareGrams: 60, freeShippingThreshold: 0, courierMode: 'cheapest', codEnabled: false })
  const [testPin, setTestPin] = useState('682001')
  const [testSku, setTestSku] = useState('')
  const [testQty, setTestQty] = useState(1)
  const [testResult, setTestResult] = useState(null)
  const [notice, setNotice] = useState(null)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  const flash = (msg) => {
    setNotice(msg)
    setError(null)
    window.setTimeout(() => setNotice((curr) => (curr === msg ? null : curr)), 4000)
  }

  const loadAdmin = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/admin', { credentials: 'same-origin' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Could not load admin dashboard')
      setData(json)
      if (json.shippingSettings) setSettingsForm(json.shippingSettings)
      const firstSku = json.products?.[0]?.variants?.[0]?.sku
      if (firstSku) setTestSku((curr) => curr || firstSku)
      const nextDrafts = {}
      for (const p of json.products || []) {
        for (const v of p.variants || []) {
          nextDrafts[v.sku] = {
            sku: v.sku,
            weight: v.weight,
            price: v.price ?? '',
            weightGrams: v.shipping?.weightGrams ?? 150,
            length: v.shipping?.length ?? 10,
            breadth: v.shipping?.breadth ?? 8,
            height: v.shipping?.height ?? 5,
            inStock: v.inStock !== false,
          }
        }
      }
      setDrafts(nextDrafts)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (isAdmin) loadAdmin()
  }, [isAdmin, loadAdmin])

  // The server searches all orders, not only the ones on screen. Only the newest question may fill the table.
  const orderAsk = useRef(0)
  const loadOrders = useCallback(async ({ before = 0, statsOnly = false } = {}) => {
    const ask = statsOnly ? orderAsk.current : (orderAsk.current += 1)
    if (!statsOnly) setOrdersBusy(true)
    try {
      const qs = new URLSearchParams({ view: 'orders', status: orderFilter === 'all' ? '' : orderFilter, q: orderSearch.trim(), before: String(before) })
      const list = await api(`/api/admin?${qs}`)
      if (ask !== orderAsk.current) return
      setData((curr) => ({
        ...curr,
        orderStats: list.orderStats,
        ...(statsOnly ? {} : { orders: before ? [...curr.orders, ...list.orders] : list.orders, moreOrders: list.moreOrders }),
      }))
    } catch (err) {
      setError(err.message)
    } finally {
      if (!statsOnly && ask === orderAsk.current) setOrdersBusy(false)
    }
  }, [orderFilter, orderSearch])

  const firstOrders = useRef(true)
  useEffect(() => {
    if (!isAdmin) return undefined
    if (firstOrders.current) { // the page itself already brought the newest orders
      firstOrders.current = false
      return undefined
    }
    const t = window.setTimeout(() => loadOrders(), 300)
    return () => window.clearTimeout(t)
  }, [isAdmin, loadOrders])

  const filteredProducts = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (data.products || []).filter((p) => {
      if (rangeFilter !== 'all' && p.range !== rangeFilter) return false
      if (!q) return true
      return p.name.toLowerCase().includes(q) || p.slug.toLowerCase().includes(q) || p.type.toLowerCase().includes(q)
    })
  }, [data.products, rangeFilter, query])

  if (authLoading) {
    return <div className="wrap admin-page"><p className="meta">Checking access…</p></div>
  }

  if (!user || !isAdmin) {
    return (
      <div className="wrap admin-page">
        <div className="account-card">
          <h1>Admin access required</h1>
          <p className="meta">
            {user
              ? `You are signed in as ${user.email}, which is a customer account. Sign in with an admin account to manage products, weights, and orders.`
              : 'Please sign in with your JiaJan admin account to open the dashboard.'}
          </p>
          <div className="actions" style={{ marginTop: '16px' }}>
            <Link className="btn btn-primary" to="/account">Go to Sign in</Link>
            <Link className="btn btn-line" to="/shop">Back to shop</Link>
          </div>
        </div>
      </div>
    )
  }

  const updateDraft = (sku, field, value) => {
    setDrafts((curr) => ({ ...curr, [sku]: { ...curr[sku], [field]: value } }))
  }

  const saveBulkVariants = async () => {
    setSaving(true)
    setError(null)
    try {
      const variants = Object.values(drafts)
      const res = await adminPost({ action: 'save-variants-bulk', variants })
      await refreshCatalog()
      await loadAdmin()
      flash(`Saved ${res.updated} product variants (prices, weights & dimensions updated live!).`)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const saveEditedProduct = async (e) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await adminPost({ action: 'save-product', product: editingProduct })
      await refreshCatalog()
      await loadAdmin()
      setEditingProduct(null)
      flash(`Updated "${editingProduct.name}".`)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const askSize = (p, v) => ({ slug: p.slug, sku: v.sku, label: `the ${v.weight} size of ${p.name}` })

  const openEditor = (product, ask = null) => {
    setDeleting(ask)
    setEditingProduct(product && structuredClone(product))
  }

  const deleteAsked = async () => {
    const { slug, sku, label } = deleting
    setSaving(true)
    setError(null)
    try {
      await adminPost({ action: sku ? 'delete-size' : 'delete-product', slug, sku })
      await refreshCatalog()
      await loadAdmin()
      if (sku) setEditingProduct((p) => p && { ...p, variants: p.variants.filter((v) => v.sku !== sku) })
      else setEditingProduct(null)
      flash(`Deleted ${label}.`)
    } catch (err) {
      setError(err.message)
    } finally {
      setDeleting(null)
      setSaving(false)
    }
  }

  const handlePhotoUpload = async (slug, file) => {
    if (!file) return
    setSaving(true)
    setError(null)
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result)
        reader.onerror = () => reject(new Error('Could not read file'))
        reader.readAsDataURL(file)
      })
      const viewId = `photo_${Date.now().toString(36).slice(-4)}`
      await adminPost({ action: 'upload-image-base64', slug, viewId, label: 'Uploaded photo', dataUrl, isMain: true })
      await refreshCatalog()
      await loadAdmin()
      flash('Uploaded new product photo and set as main!')
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const createProduct = async (e) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await adminPost({ action: 'create-product', product: newProd })
      setCreating(false)
      setNewProd({ name: '', range: 'soap', type: 'Herbal Bar', weight: '100 g', price: '', weightGrams: 115, length: 8.5, breadth: 6.5, height: 3.0, tagline: '' })
      await refreshCatalog()
      await loadAdmin()
      flash('New product created!')
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const updateOrderStatus = async (id, status) => {
    try {
      const res = await adminPost({ action: 'update-order-status', id, status })
      setData((curr) => ({
        ...curr,
        orders: curr.orders.map((o) => (o.id === id ? { ...o, status } : o)),
      }))
      loadOrders({ statsOnly: true })
      if (status === 'delivered') {
        if (res.reviewWhatsapp?.ok) {
          flash('Order marked delivered · Review link automatically sent to customer on WhatsApp!')
        } else if (res.reviewWaUrl) {
          flash('Order marked delivered · Tap "★ Send Review WA" to send the pre-filled WhatsApp review link.')
        } else {
          flash('Order status updated to delivered.')
        }
      } else {
        flash(`Order status updated to ${status.replace(/_/g, ' ')}.`)
      }
    } catch (err) {
      setError(err.message)
    }
  }

  const sendReviewWhatsApp = async (order) => {
    setSaving(true)
    setError(null)
    try {
      const res = await adminPost({ action: 'send-review-whatsapp', id: order.id })
      if (res.sent) {
        flash(`WhatsApp review link sent to ${order.customerName} for #${order.orderNumber}!`)
      } else if (res.reviewWaUrl) {
        window.open(res.reviewWaUrl, '_blank', 'noopener,noreferrer')
        flash(`Opened WhatsApp chat with review links for #${order.orderNumber}.`)
      } else {
        setError(res.error || 'No valid customer WhatsApp number on this order.')
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const triggerReadyToPickup = async (order) => {
    setSaving(true)
    setError(null)
    try {
      const res = await adminPost({ action: 'ready-to-pickup', id: order.id })
      setData((curr) => ({
        ...curr,
        orders: curr.orders.map((o) => (o.id === order.id ? {
          ...o,
          status: 'ready_to_pickup',
          shiprocketOrderId: res.shiprocketOrderId,
          shiprocketShipmentId: res.shipmentId,
          awbCode: res.awbCode,
          courierName: res.courierName || o.courierName,
          pickupStatus: res.pickupStatus,
          pickupScheduledDate: res.pickupScheduledDate,
          labelUrl: res.labelUrl || o.labelUrl,
        } : o)),
      }))
      flash(`Shiprocket pickup scheduled for #${order.orderNumber}! AWB: ${res.awbCode}`)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const resendWhatsApp = async (order) => {
    setSaving(true)
    setError(null)
    try {
      await adminPost({ action: 'resend-whatsapp', id: order.id })
      setData((curr) => ({
        ...curr,
        orders: curr.orders.map((o) => (o.id === order.id ? { ...o, whatsappNotifiedAt: new Date().toISOString() } : o)),
      }))
      flash(`WhatsApp "Ready to Pick Up" alert sent for #${order.orderNumber}!`)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const saveShippingSettings = async (e) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await adminPost({ action: 'save-shipping-settings', settings: settingsForm })
      await refreshCatalog()
      flash('Shipping settings saved!')
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const runRateTest = async (e) => {
    e.preventDefault()
    setTestResult({ loading: true })
    if (!isValidPincode(testPin)) {
      setTestResult({ error: 'Enter a valid 6-digit PIN code.' })
      return
    }
    try {
      const res = await fetch('/api/shipping-rate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deliveryPostcode: testPin, items: [{ sku: testSku, qty: Number(testQty) || 1 }], cod: false }),
      })
      const json = await res.json()
      setTestResult(json)
    } catch (err) {
      setTestResult({ error: err.message })
    }
  }

  return (
    <div className="wrap admin-page">
      <div className="admin-head">
        <div>
          <h1>JiaJan Admin</h1>
          <p className="meta">Edit product details, prices, gross weights (g), box dimensions (cm), orders, and Shiprocket settings.</p>
        </div>
        <div className="actions">
          <Link className="btn btn-line" to="/shop">View live shop</Link>
          <Link className="btn btn-line" to="/account">My account</Link>
        </div>
      </div>

      <div className="chips admin-tabs" role="tablist" aria-label="Admin sections">
        <button type="button" className="chip" aria-pressed={tab === 'products'} onClick={() => setTab('products')}>Products &amp; Weights ({data.products.length})</button>
        <button type="button" className="chip" aria-pressed={tab === 'orders'} onClick={() => setTab('orders')}>Orders ({data.orderStats?.total ?? data.orders.length})</button>
        <button type="button" className="chip" aria-pressed={tab === 'shipping'} onClick={() => setTab('shipping')}>Shipping &amp; Shiprocket</button>
      </div>

      {notice && <p className="form-ok" role="status">{notice}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}

      {loading ? (
        <p className="meta">Loading admin data…</p>
      ) : tab === 'products' ? (
        <section className="admin-section">
          <div className="admin-toolbar">
            <div className="chips">
              <button type="button" className="chip" aria-pressed={rangeFilter === 'all'} onClick={() => setRangeFilter('all')}>All</button>
              {RANGES.map((r) => (
                <button key={r.id} type="button" className="chip" aria-pressed={rangeFilter === r.id} onClick={() => setRangeFilter(r.id)}>{r.name}</button>
              ))}
            </div>
            <div className="admin-toolbar-right">
              <input type="search" className="admin-search" placeholder="Search product…" value={query} onChange={(e) => setQuery(e.target.value)} />
              <button type="button" className="btn btn-line" onClick={() => setCreating((v) => !v)}>+ Add product</button>
              <button type="button" className="btn btn-primary" disabled={saving} onClick={saveBulkVariants}>
                {saving ? 'Saving…' : 'Save all weights & prices'}
              </button>
            </div>
          </div>

          {creating && (
            <form className="account-card admin-create" onSubmit={createProduct}>
              <h3>Add new product</h3>
              <div className="admin-form-grid">
                <label className="field"><span>Product name</span><input required value={newProd.name} onChange={(e) => setNewProd({ ...newProd, name: e.target.value })} /></label>
                <label className="field"><span>Category</span>
                  <select value={newProd.range} onChange={(e) => setNewProd({ ...newProd, range: e.target.value })}>
                    {RANGES.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                </label>
                <label className="field"><span>Type</span><input value={newProd.type} onChange={(e) => setNewProd({ ...newProd, type: e.target.value })} /></label>
                <label className="field"><span>Display size</span><input value={newProd.weight} onChange={(e) => setNewProd({ ...newProd, weight: e.target.value })} /></label>
                <label className="field"><span>Price (₹, blank = Ask)</span><input type="number" min="0" value={newProd.price} onChange={(e) => setNewProd({ ...newProd, price: e.target.value })} /></label>
                <label className="field"><span>Gross weight (g)</span><input type="number" min="1" value={newProd.weightGrams} onChange={(e) => setNewProd({ ...newProd, weightGrams: e.target.value })} /></label>
                <label className="field"><span>Length (cm)</span><input type="number" step="0.5" min="1" value={newProd.length} onChange={(e) => setNewProd({ ...newProd, length: e.target.value })} /></label>
                <label className="field"><span>Breadth (cm)</span><input type="number" step="0.5" min="1" value={newProd.breadth} onChange={(e) => setNewProd({ ...newProd, breadth: e.target.value })} /></label>
                <label className="field"><span>Height (cm)</span><input type="number" step="0.5" min="1" value={newProd.height} onChange={(e) => setNewProd({ ...newProd, height: e.target.value })} /></label>
                <label className="field" style={{ gridColumn: '1 / -1' }}><span>Tagline</span><input value={newProd.tagline} onChange={(e) => setNewProd({ ...newProd, tagline: e.target.value })} /></label>
              </div>
              <div className="actions">
                <button type="submit" className="btn btn-primary" disabled={saving}>Create product</button>
                <button type="button" className="btn btn-line" onClick={() => setCreating(false)}>Cancel</button>
              </div>
            </form>
          )}

          {editingProduct && (
            <form key={editingProduct.slug} ref={showEditor} className="account-card admin-editor" onSubmit={saveEditedProduct}>
              <div className="admin-editor-head">
                <h3>Edit: {editingProduct.name}</h3>
                <button type="button" className="btn btn-line" onClick={() => openEditor(null)}>Close</button>
              </div>
              <div className="admin-form-grid">
                <label className="field"><span>Name</span><input required value={editingProduct.name} onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })} /></label>
                <label className="field"><span>Short name (optional)</span><input value={editingProduct.short || ''} onChange={(e) => setEditingProduct({ ...editingProduct, short: e.target.value })} /></label>
                <label className="field"><span>Type</span><input value={editingProduct.type} onChange={(e) => setEditingProduct({ ...editingProduct, type: e.target.value })} /></label>
                <label className="field"><span>Category</span>
                  <select value={editingProduct.range} onChange={(e) => setEditingProduct({ ...editingProduct, range: e.target.value })}>
                    {RANGES.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                </label>
                <label className="field" style={{ gridColumn: '1 / -1' }}><span>Tagline</span><input value={editingProduct.tagline} onChange={(e) => setEditingProduct({ ...editingProduct, tagline: e.target.value })} /></label>
                <label className="field" style={{ gridColumn: '1 / -1' }}><span>About / Description</span>
                  <textarea rows={3} value={editingProduct.about || ''} onChange={(e) => setEditingProduct({ ...editingProduct, about: e.target.value })} />
                </label>
                <label className="field"><span>Claims (comma separated)</span>
                  <input value={(editingProduct.claims || []).join(', ')} onChange={(e) => setEditingProduct({ ...editingProduct, claims: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
                </label>
                <label className="field"><span>Plants / Ingredients filter (comma separated)</span>
                  <input value={(editingProduct.plants || []).join(', ')} onChange={(e) => setEditingProduct({ ...editingProduct, plants: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
                </label>
                <label className="field-check">
                  <input type="checkbox" checked={Boolean(editingProduct.isActive)} onChange={(e) => setEditingProduct({ ...editingProduct, isActive: e.target.checked })} />
                  <span>Visible in shop</span>
                </label>
                <label className="field">
                  <span>Upload new main photo (JPG / PNG / WebP)</span>
                  <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => handlePhotoUpload(editingProduct.slug, e.target.files?.[0])} />
                </label>
              </div>
              <div className="actions">
                <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save product details'}</button>
                <button type="button" className="btn btn-line" onClick={() => openEditor(null)}>Cancel</button>
              </div>
              <div className="admin-delete">
                <h4>Delete</h4>
                {deleting ? (
                  <div key={deleting.label} role="alertdialog" aria-label="Confirm delete">
                    <p><strong>Delete {deleting.label}?</strong> This cannot be undone. Orders already placed stay as they are.</p>
                    <div className="actions">
                      <button type="button" className="btn btn-primary" disabled={saving} onClick={deleteAsked}>{saving ? 'Deleting…' : 'Yes, delete'}</button>
                      <button type="button" className="btn btn-line" autoFocus disabled={saving} onClick={() => setDeleting(null)}>Keep it</button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="meta">To only hide a product for a while, untick “Visible in shop” and save.</p>
                    <div className="actions">
                      {editingProduct.variants.length > 1 && editingProduct.variants.map((v) => (
                        <button key={v.sku} type="button" className="mini-action" disabled={saving} onClick={() => setDeleting(askSize(editingProduct, v))}>Delete {v.weight}</button>
                      ))}
                      <button type="button" className="mini-action" disabled={saving} onClick={() => setDeleting({ slug: editingProduct.slug, label: editingProduct.name })}>Delete whole product</button>
                    </div>
                  </>
                )}
              </div>
            </form>
          )}

          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Size label</th>
                  <th>Price (₹)</th>
                  <th>Gross weight (g)</th>
                  <th>L (cm)</th>
                  <th>B (cm)</th>
                  <th>H (cm)</th>
                  <th>In stock</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {filteredProducts.flatMap((p) =>
                  p.variants.map((v, vIdx) => {
                    const d = drafts[v.sku] || { weight: v.weight, price: v.price ?? '', weightGrams: 150, length: 10, breadth: 8, height: 5, inStock: true }
                    return (
                      <tr key={v.sku} className={!p.isActive ? 'is-hidden-row' : undefined}>
                        <td>
                          <strong>{p.name}</strong>
                          <div className="meta">{p.range}{!p.isActive && ' · hidden'}</div>
                        </td>
                        <td><input className="cell-input cell-sm" value={d.weight} onChange={(e) => updateDraft(v.sku, 'weight', e.target.value)} /></td>
                        <td><input className="cell-input cell-num" type="number" min="0" placeholder="Ask" value={d.price} onChange={(e) => updateDraft(v.sku, 'price', e.target.value)} /></td>
                        <td><input className="cell-input cell-num" type="number" min="1" value={d.weightGrams} onChange={(e) => updateDraft(v.sku, 'weightGrams', e.target.value)} /></td>
                        <td><input className="cell-input cell-xs" type="number" step="0.5" min="0.5" value={d.length} onChange={(e) => updateDraft(v.sku, 'length', e.target.value)} /></td>
                        <td><input className="cell-input cell-xs" type="number" step="0.5" min="0.5" value={d.breadth} onChange={(e) => updateDraft(v.sku, 'breadth', e.target.value)} /></td>
                        <td><input className="cell-input cell-xs" type="number" step="0.5" min="0.5" value={d.height} onChange={(e) => updateDraft(v.sku, 'height', e.target.value)} /></td>
                        <td><input type="checkbox" checked={Boolean(d.inStock)} onChange={(e) => updateDraft(v.sku, 'inStock', e.target.checked)} aria-label={`${p.name} in stock`} /></td>
                        <td>
                          {vIdx === 0 && (
                            <button type="button" className="mini-action" onClick={() => openEditor(p)}>Edit / Delete</button>
                          )}
                          {p.variants.length > 1 && (
                            <button type="button" className="mini-action size-delete" disabled={saving} onClick={() => openEditor(p, askSize(p, v))}>Delete {v.weight}</button>
                          )}
                        </td>
                      </tr>
                    )
                  }),
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : tab === 'orders' ? (
        <section className="admin-section">
          {(() => {
            const stats = data.orderStats || { total: data.orders.length, byStatus: {}, revenue: 0 }
            const count = (...names) => names.reduce((sum, name) => sum + (stats.byStatus[name] || 0), 0)
            return (
              <>
                <div className="admin-stats-grid">
                  <div className="admin-stat-card"><span className="meta">Total orders</span><strong>{stats.total}</strong></div>
                  <div className="admin-stat-card"><span className="meta">Confirmed (to pack)</span><strong>{count('confirmed')}</strong></div>
                  <div className="admin-stat-card"><span className="meta">Pickup / Shipped</span><strong>{count('ready_to_pickup', 'shipped')}</strong></div>
                  <div className="admin-stat-card"><span className="meta">Confirmed revenue</span><strong>{rupees(stats.revenue)}</strong></div>
                </div>
                <div className="admin-toolbar">
                  <div className="chips" role="group" aria-label="Filter orders by status">
                    {[
                      ['all', 'All'],
                      ['confirmed', 'Confirmed'],
                      ['ready_to_pickup', 'Ready to Pick Up'],
                      ['shipped', 'Shipped'],
                      ['delivered', 'Delivered'],
                      ['pending', 'Pending'],
                      ['cancelled', 'Cancelled'],
                    ].map(([val, lbl]) => (
                      <button key={val} type="button" className="chip" aria-pressed={orderFilter === val} onClick={() => setOrderFilter(val)}>{lbl}</button>
                    ))}
                  </div>
                  <div className="admin-toolbar-right">
                    <input
                      className="admin-search"
                      type="search"
                      placeholder="Search order #, name, phone, PIN, AWB…"
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                    />
                    <button type="button" className="btn btn-line" disabled={ordersBusy} onClick={() => loadOrders()}>{ordersBusy ? 'Loading…' : 'Refresh'}</button>
                  </div>
                </div>
                {data.orders.length === 0 ? (
                  <p className="meta">
                    {stats.total === 0
                      ? 'No orders recorded yet. Orders placed via Razorpay or Cash on Delivery will appear here automatically.'
                      : 'No orders match this filter.'}
                  </p>
                ) : (
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Order #</th>
                          <th>Customer &amp; PIN</th>
                          <th>Items &amp; Total</th>
                          <th>Payment</th>
                          <th>Courier Pickup (Shiprocket)</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.orders.map((o) => (
                    <tr key={o.id}>
                      <td>
                        <Link className="order-num-link" to={`/order/${encodeURIComponent(o.orderNumber)}`}>
                          <strong>{o.orderNumber}</strong>
                        </Link>
                        <div className="meta">{new Date(o.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
                        <div className="meta">{o.appliedWeightKg} kg · <Link to={`/order/${encodeURIComponent(o.orderNumber)}`}>View details</Link></div>
                      </td>
                      <td>
                        <strong>{o.customerName}</strong>
                        <div className="meta">{o.address ? `${o.address}, ` : ''}{o.town} · PIN {o.pin}</div>
                        {o.phone && <div className="meta">{o.phone}</div>}
                      </td>
                      <td>
                        {o.items.map((it) => (
                          <div key={`${o.id}-${it.sku}`}>{it.name} ({it.weight}) × {it.qty}</div>
                        ))}
                        <div className="meta">
                          Total: <strong>{rupees(o.grandTotal ?? o.subtotal)}</strong>
                          {o.shippingFee > 0 ? ` (incl. ${rupees(o.shippingFee)} delivery)` : ' (Free delivery)'}
                        </div>
                      </td>
                      <td>
                        <span className={`status-pill ${o.paymentStatus === 'paid' || o.paymentStatus === 'cod_confirmed' ? 'status-confirmed' : ''}`}>
                          {o.paymentMode === 'cod' ? 'COD' : o.paymentStatus === 'paid' ? 'Razorpay Paid' : 'Pending'}
                        </span>
                        {o.razorpayPaymentId && <div className="meta"><code>{o.razorpayPaymentId}</code></div>}
                        <div className="meta">
                          WA Alert: {o.whatsappNotifiedAt ? 'Sent' : 'Not sent'}
                        </div>
                      </td>
                      <td>
                        {o.pickupStatus === 'scheduled' && o.awbCode ? (
                          <div className="admin-order-actions">
                            <span className="status-pill status-ready_to_pickup">Pickup Scheduled</span>
                            <div className="meta">{o.courierName} · AWB <code>{o.awbCode}</code></div>
                            {o.pickupScheduledDate && <div className="meta">Date: {o.pickupScheduledDate}</div>}
                            {o.labelUrl && (
                              <a className="mini-action" href={o.labelUrl} target="_blank" rel="noreferrer">Download Label PDF</a>
                            )}
                          </div>
                        ) : (
                          <div className="admin-order-actions">
                            <button
                              type="button"
                              className="mini-action mini-primary"
                              disabled={saving}
                              onClick={() => triggerReadyToPickup(o)}
                            >
                              Ready to Pick Up
                            </button>
                            <button
                              type="button"
                              className="mini-action"
                              disabled={saving}
                              onClick={() => resendWhatsApp(o)}
                            >
                              {o.whatsappNotifiedAt ? 'Resend WA Button' : 'Send WA Button'}
                            </button>
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="admin-order-actions">
                          <select value={o.status} onChange={(e) => updateOrderStatus(o.id, e.target.value)} aria-label={`Status for ${o.orderNumber}`}>
                            <option value="pending">Pending</option>
                            <option value="confirmed">Confirmed</option>
                            <option value="ready_to_pickup">Ready to Pick Up</option>
                            <option value="shipped">Shipped</option>
                            <option value="delivered">Delivered</option>
                            <option value="cancelled">Cancelled</option>
                          </select>
                          {o.status === 'delivered' && (
                            <button
                              type="button"
                              className="mini-action"
                              disabled={saving}
                              onClick={() => sendReviewWhatsApp(o)}
                            >
                              ★ Send Review WA
                            </button>
                          )}
                        </div>
                      </td>
                        </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {data.moreOrders && (
                  <div className="actions">
                    <button type="button" className="btn btn-line" disabled={ordersBusy} onClick={() => loadOrders({ before: data.orders[data.orders.length - 1].id })}>
                      {ordersBusy ? 'Loading…' : 'Show older orders'}
                    </button>
                  </div>
                )}
              </>
            )
          })()}
        </section>
      ) : (
        <section className="admin-section">
          {data.integrations && (
            <div className="account-card">
              <h2>Integrations &amp; Webhook Status</h2>
              <p className="meta">Credentials stay strictly in your server <code>.env</code> (or Hostinger environment variables).</p>
              <div className="integration-list">
                <div className="integration-item">
                  <strong>Razorpay Checkout</strong>
                  <span className={`status-pill ${data.integrations.razorpay ? 'status-confirmed' : ''}`}>
                    {data.integrations.razorpay ? 'Configured' : 'Not set'}
                  </span>
                </div>
                <div className="integration-item">
                  <strong>Shiprocket Courier</strong>
                  <span className={`status-pill ${data.integrations.shiprocket ? 'status-confirmed' : ''}`}>
                    {data.integrations.shiprocket ? 'Configured' : 'Not set'}
                  </span>
                </div>
                <div className="integration-item">
                  <strong>Meta WhatsApp ({data.integrations.ownerWhatsApp})</strong>
                  <span className={`status-pill ${data.integrations.whatsapp ? 'status-confirmed' : ''}`}>
                    {data.integrations.whatsapp ? 'Configured' : 'Not set'}
                  </span>
                </div>
                {data.integrations.whatsappUsage && (
                  <div className="integration-item">
                    <strong>WhatsApp messages this month</strong>
                    <span className="status-pill">{data.integrations.whatsappUsage.sent} of {data.integrations.whatsappUsage.limit}</span>
                  </div>
                )}
                <div className="integration-item">
                  <strong>Customer Email (SMTP)</strong>
                  <span className={`status-pill ${data.integrations.email ? 'status-confirmed' : ''}`}>
                    {data.integrations.email ? 'Configured' : 'Not set'}
                  </span>
                </div>
              </div>
              <p className="meta">
                WhatsApp Webhook URL: <code>{window.location.origin}/api/whatsapp-webhook</code> · Razorpay Webhook URL: <code>{window.location.origin}/api/razorpay-webhook</code>
              </p>
            </div>
          )}
          <div className="account-grid">
          <form className="account-card account-form" onSubmit={saveShippingSettings}>
            <h2>Shiprocket &amp; Packaging Settings</h2>
            <p className="meta">Used server-side for every delivery fee calculation. Credentials (<code>SHIPROCKET_EMAIL</code>, <code>SHIPROCKET_PASSWORD</code>) stay strictly in your server <code>.env</code>.</p>
            <label className="field">
              <span>Pickup PIN code</span>
              <input value={settingsForm.pickupPincode} maxLength={6} inputMode="numeric" onChange={(e) => setSettingsForm({ ...settingsForm, pickupPincode: e.target.value.replace(/\D/g, '').slice(0, 6) })} />
            </label>
            <label className="field">
              <span>Packaging tare buffer (grams added per parcel)</span>
              <input type="number" min="0" value={settingsForm.packagingTareGrams} onChange={(e) => setSettingsForm({ ...settingsForm, packagingTareGrams: Number(e.target.value) })} />
            </label>
            <label className="field">
              <span>Free shipping threshold (₹, 0 = disabled)</span>
              <input type="number" min="0" value={settingsForm.freeShippingThreshold} onChange={(e) => setSettingsForm({ ...settingsForm, freeShippingThreshold: Number(e.target.value) })} />
            </label>
            <label className="field">
              <span>Courier selection rule</span>
              <select value={settingsForm.courierMode} onChange={(e) => setSettingsForm({ ...settingsForm, courierMode: e.target.value })}>
                <option value="cheapest">Cheapest serviceable courier</option>
                <option value="recommended">Shiprocket recommended courier</option>
              </select>
            </label>
            <label className="field-check">
              <input type="checkbox" checked={Boolean(settingsForm.codEnabled)} onChange={(e) => setSettingsForm({ ...settingsForm, codEnabled: e.target.checked })} />
              <span>Allow Cash on Delivery (COD) option alongside Razorpay</span>
            </label>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save shipping settings'}</button>
          </form>

          <form className="account-card account-form" onSubmit={runRateTest}>
            <h2>Test Live Shiprocket Rate</h2>
            <p className="meta">Check actual weight, volumetric weight, 0.5 kg slab, and courier fee for any destination PIN.</p>
            <label className="field">
              <span>Product variant</span>
              <select value={testSku} onChange={(e) => setTestSku(e.target.value)}>
                {data.products.flatMap((p) =>
                  p.variants.map((v) => (
                    <option key={v.sku} value={v.sku}>{p.name} ({v.weight} · {v.shipping?.weightGrams} g)</option>
                  )),
                )}
              </select>
            </label>
            <div className="form-row-2">
              <label className="field"><span>Quantity</span><input type="number" min="1" max="25" value={testQty} onChange={(e) => setTestQty(e.target.value)} /></label>
              <label className="field"><span>Destination PIN</span><input value={testPin} maxLength={6} inputMode="numeric" onChange={(e) => setTestPin(e.target.value.replace(/\D/g, '').slice(0, 6))} /></label>
            </div>
            <button type="submit" className="btn btn-line">Check Shiprocket Rate</button>
            {testResult && (
              <div className="rate-test-box">
                {testResult.loading ? (
                  <p className="meta">Querying Shiprocket…</p>
                ) : testResult.serviceable ? (
                  <>
                    <strong>{testResult.rate === 0 ? 'Free Shipping' : rupees(testResult.rate)} · {testResult.courierName}</strong>
                    {testResult.etd && <p className="meta">Est. delivery: {testResult.etd}</p>}
                    <p className="meta">Actual: {testResult.actualWeightKg} kg · Volumetric: {testResult.volumetricWeightKg} kg · Billable slab: {testResult.appliedWeightKg} kg</p>
                  </>
                ) : (
                  <>
                    <p className="form-error">{testResult.message || testResult.error || 'Not serviceable'}</p>
                    {testResult.appliedWeightKg && (
                      <p className="meta">Actual: {testResult.actualWeightKg} kg · Volumetric: {testResult.volumetricWeightKg} kg · Billable slab: {testResult.appliedWeightKg} kg</p>
                    )}
                  </>
                )}
              </div>
            )}
          </form>
          </div>
        </section>
      )}
    </div>
  )
}
