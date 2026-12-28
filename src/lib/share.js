import { fullName, priceLabel } from './order'

export function productShareUrl(product) {
  return `${window.location.origin}/product/${encodeURIComponent(product.slug)}`
}

export function buildProductShareText(product, variant) {
  const url = productShareUrl(product)
  const title = fullName(product)
  const lines = [`🌿 *${title}*`]

  const activePrice = variant?.price != null ? priceLabel(variant.price) : 'Price on WhatsApp'
  lines.push(`💰 *${activePrice}* (${variant?.weight || ''})`)

  if (product.variants?.length > 1) {
    const others = product.variants
      .filter((v) => v.sku !== variant?.sku)
      .map((v) => `${v.weight}${v.price != null ? ` (${priceLabel(v.price)})` : ''}`)
      .join(', ')
    if (others) lines.push(`📦 Also available: ${others}`)
  }

  if (product.tagline) lines.push(`✨ ${product.tagline}`)
  if (product.about) {
    lines.push('')
    lines.push(product.about)
  }
  if (product.claims?.length > 0) {
    lines.push('')
    lines.push(`✅ Highlights: ${product.claims.join(' · ')}`)
  }
  if (product.details?.length > 0) {
    for (const [term, val] of product.details.slice(0, 4)) {
      if (term && val) lines.push(`• *${term}:* ${val}`)
    }
  }

  lines.push('')
  lines.push('🛍️ *Order online (Razorpay / COD):*')
  lines.push(url)
  lines.push('📍 JiaJan Handmade Herbal Care · Perumbavoor, Kerala')

  return lines.join('\n')
}

export function buildWhatsAppShareUrl(product, variant) {
  return `https://wa.me/?text=${encodeURIComponent(buildProductShareText(product, variant))}`
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    document.body.removeChild(ta)
    return true
  }
}

export async function shareProduct(product, variant) {
  const url = productShareUrl(product)
  const title = `${fullName(product)} · JiaJan`
  const text = buildProductShareText(product, variant)

  if (typeof navigator !== 'undefined' && navigator.share) {
    try {
      await navigator.share({ title, text, url })
      return { mode: 'native' }
    } catch (err) {
      if (err?.name === 'AbortError') return { mode: 'cancelled' }
    }
  }

  await copyText(url)
  return { mode: 'copied' }
}
