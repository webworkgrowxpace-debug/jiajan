// Shared cart weight & volumetric weight calculation for Shiprocket Serviceability API.
// Used on both server (authoritative) and client (display).

export const FALLBACK_SHIPPING = Object.freeze({
  weightGrams: 150,
  length: 10,
  breadth: 8,
  height: 5,
})

export const DEFAULT_PACKAGING_TARE_GRAMS = 60

export function normalizeShipping(shipping) {
  const s = shipping && typeof shipping === 'object' ? shipping : {}
  const weightGrams = Number(s.weightGrams) > 0 ? Number(s.weightGrams) : FALLBACK_SHIPPING.weightGrams
  const length = Number(s.length) > 0 ? Number(s.length) : FALLBACK_SHIPPING.length
  const breadth = Number(s.breadth) > 0 ? Number(s.breadth) : FALLBACK_SHIPPING.breadth
  const height = Number(s.height) > 0 ? Number(s.height) : FALLBACK_SHIPPING.height
  return { weightGrams, length, breadth, height }
}

/**
 * Compute actual weight, volumetric weight ((L * B * H) / 5000),
 * parcel bounding box, and Shiprocket 0.5 kg slab applied weight.
 *
 * @param {Array<{ qty: number, shipping?: { weightGrams?: number, length?: number, breadth?: number, height?: number } }>} items
 * @param {{ tareGrams?: number }} [options]
 */
export function calculateParcelMetrics(items, { tareGrams = DEFAULT_PACKAGING_TARE_GRAMS } = {}) {
  let itemGrams = 0
  let totalVolumeCm3 = 0
  let maxLength = 0
  let maxBreadth = 0
  let stackedHeight = 0

  for (const item of items) {
    const qty = Math.max(0, Math.floor(Number(item.qty) || 0))
    if (qty === 0) continue
    const s = normalizeShipping(item.shipping)
    itemGrams += s.weightGrams * qty
    totalVolumeCm3 += s.length * s.breadth * s.height * qty
    maxLength = Math.max(maxLength, s.length)
    maxBreadth = Math.max(maxBreadth, s.breadth)
    stackedHeight += s.height * qty
  }

  if (itemGrams === 0) {
    return {
      actualWeightKg: 0,
      volumetricWeightKg: 0,
      appliedWeightKg: 0.5,
      dimensions: { length: 10, breadth: 8, height: 5 },
    }
  }

  const safeTare = Math.max(0, Number(tareGrams) || 0)
  const actualWeightKg = Number(((itemGrams + safeTare) / 1000).toFixed(3))
  const volumetricWeightKg = Number((totalVolumeCm3 / 5000).toFixed(3))
  const rawBillable = Math.max(actualWeightKg, volumetricWeightKg)
  // Round up to nearest 0.5 kg courier slab (minimum 0.5 kg)
  const appliedWeightKg = Math.max(0.5, Math.ceil(rawBillable * 2) / 2)

  // Practical outer parcel box dimensions (in cm) preserving total volume cleanly
  const length = Number(Math.max(maxLength, 10).toFixed(1))
  const breadth = Number(Math.max(maxBreadth, 8).toFixed(1))
  const heightFromVol = totalVolumeCm3 / (length * breadth)
  const height = Number(Math.max(4, Math.min(stackedHeight, Math.max(heightFromVol, 4))).toFixed(1))

  return {
    actualWeightKg,
    volumetricWeightKg,
    appliedWeightKg,
    dimensions: { length, breadth, height },
  }
}

export const isValidPincode = (pin) => /^[1-9]\d{5}$/.test(String(pin || '').trim())

// Keep in step with jiajan_state_from_pin in public/api/config.php.
const PIN_STATES = {
  160: 'Chandigarh', 194: 'Ladakh', 396: '', 403: 'Goa', 605: '', 673: 'Kerala', 737: 'Sikkim', 744: 'Andaman & Nicobar',
  790: 'Arunachal Pradesh', 791: 'Arunachal Pradesh', 792: 'Arunachal Pradesh', 793: 'Meghalaya', 794: 'Meghalaya',
  795: 'Manipur', 796: 'Mizoram', 797: 'Nagaland', 798: 'Nagaland', 799: 'Tripura',
  11: 'Delhi', 12: 'Haryana', 13: 'Haryana', 14: 'Punjab', 15: 'Punjab', 17: 'Himachal Pradesh', 18: 'Jammu & Kashmir', 19: 'Jammu & Kashmir',
  20: 'Uttar Pradesh', 21: 'Uttar Pradesh', 22: 'Uttar Pradesh', 23: 'Uttar Pradesh', 27: 'Uttar Pradesh', 28: 'Uttar Pradesh',
  30: 'Rajasthan', 31: 'Rajasthan', 32: 'Rajasthan', 33: 'Rajasthan', 34: 'Rajasthan', 36: 'Gujarat', 37: 'Gujarat', 38: 'Gujarat', 39: 'Gujarat',
  40: 'Maharashtra', 41: 'Maharashtra', 42: 'Maharashtra', 43: 'Maharashtra', 44: 'Maharashtra',
  45: 'Madhya Pradesh', 46: 'Madhya Pradesh', 47: 'Madhya Pradesh', 48: 'Madhya Pradesh', 49: 'Chhattisgarh', 50: 'Telangana',
  51: 'Andhra Pradesh', 52: 'Andhra Pradesh', 53: 'Andhra Pradesh', 56: 'Karnataka', 57: 'Karnataka', 58: 'Karnataka', 59: 'Karnataka',
  60: 'Tamil Nadu', 61: 'Tamil Nadu', 62: 'Tamil Nadu', 63: 'Tamil Nadu', 64: 'Tamil Nadu', 67: 'Kerala', 68: 'Kerala', 69: 'Kerala',
  70: 'West Bengal', 71: 'West Bengal', 72: 'West Bengal', 73: 'West Bengal', 74: 'West Bengal', 75: 'Odisha', 76: 'Odisha', 77: 'Odisha', 78: 'Assam',
}

/** State for a full PIN code, or '' where one PIN area covers two states and the customer has to say. */
export function stateFromPin(pin) {
  const p = String(pin || '')
  if (!isValidPincode(p)) return ''
  return PIN_STATES[p.slice(0, 3)] ?? PIN_STATES[p.slice(0, 2)] ?? ''
}

/** Fills in the state for a new PIN, unless the customer typed a state of their own. */
export function withPinState(details, pin) {
  const next = { ...details, pin }
  if (!isValidPincode(pin)) return next
  const ownWords = details.state && details.state !== 'Kerala' && details.state !== stateFromPin(details.pin)
  return ownWords ? next : { ...next, state: stateFromPin(pin) }
}

/**
 * Computes unused weight capacity remaining inside the current Shiprocket 0.5 kg slab
 * and picks in-stock priced catalog items that mathematically stay on the EXACT SAME
 * billing slab (checking both actual weight AND volumetric weight).
 */
export function getSlabUpsellInfo(lines, products, { tareGrams = DEFAULT_PACKAGING_TARE_GRAMS, limit = 4 } = {}) {
  const baseItems = lines.map((l) => ({ qty: l.qty, shipping: l.variant?.shipping }))
  const current = calculateParcelMetrics(baseItems, { tareGrams })
  const slabGrams = Math.round(current.appliedWeightKg * 1000)
  const usedGrams = Math.round(current.actualWeightKg * 1000)
  const remainingGrams = Math.max(0, slabGrams - usedGrams)
  const fillPercent = slabGrams > 0 ? Math.min(100, Math.round((usedGrams / slabGrams) * 100)) : 100

  const inBagSlugs = new Set(lines.map((l) => l.product?.slug).filter(Boolean))
  const inBagSkus = new Set(lines.map((l) => l.sku).filter(Boolean))

  // Prefer lightweight add-ons (soaps, lip tints, perfumes, bath) not already in the bag
  const rangePriority = { soap: 0, lips: 1, perfume: 2, bath: 3, home: 4 }
  const candidates = []

  for (const product of products || []) {
    if (!product || product.isActive === false) continue
    for (const variant of product.variants || []) {
      if (variant.inStock === false || variant.price === null || variant.price === undefined) continue
      const s = normalizeShipping(variant.shipping)
      // Quick pre-filter: gross weight must not exceed remaining actual weight
      if (s.weightGrams > remainingGrams) continue

      // Exact simulation: verify both actual AND volumetric weight stay on the exact same slab
      const next = calculateParcelMetrics(
        [...baseItems, { qty: 1, shipping: s }],
        { tareGrams },
      )
      if (next.appliedWeightKg !== current.appliedWeightKg) continue

      candidates.push({
        product,
        variant,
        weightGrams: s.weightGrams,
        alreadyInBag: inBagSlugs.has(product.slug) || inBagSkus.has(variant.sku),
        rank: rangePriority[product.range] ?? 5,
      })
      // Keep at most one best-fitting variant per product for clean variety
      break
    }
  }

  candidates.sort((a, b) => {
    if (a.alreadyInBag !== b.alreadyInBag) return a.alreadyInBag ? 1 : -1
    if (a.rank !== b.rank) return a.rank - b.rank
    return a.variant.price - b.variant.price
  })

  return {
    slabGrams,
    usedGrams,
    remainingGrams,
    fillPercent,
    appliedWeightKg: current.appliedWeightKg,
    suggestions: candidates.slice(0, limit),
  }
}
