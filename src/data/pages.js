import { HOUSE, PRODUCTS, bySlug, hasPhoto } from './catalog.js'
import { POLICIES } from './policies.js'
import { fullName, lowest, rupees } from '../lib/order.js'

const ORDER = 'Order online with Razorpay UPI & cards or Cash on Delivery. Shipped across India from Perumbavoor.'

// Title, description and share picture of each page. The build and the app both use this.
export function pageInfo(path) {
  const product = path.startsWith('/product/') ? bySlug(path.slice(9)) : undefined
  if (product) {
    const price = lowest(product)
    const cost = price === Infinity ? '' : `${product.variants.length > 1 ? 'from ' : ''}${rupees(price)}`
    const sizes = product.variants.map((v) => v.weight).join(' / ')
    const highlights = (product.claims || []).slice(0, 3).join(' · ')
    const extra = product.about || highlights
    const descParts = [
      product.tagline,
      extra,
      `${sizes}${cost ? ` · ${cost}` : ''}. Handmade by ${HOUSE.brand} in Perumbavoor. ${ORDER}`,
    ].filter(Boolean)
    return {
      title: `${fullName(product)}${cost ? ` — ${cost}` : ''} (${sizes}) · ${HOUSE.brand}`,
      description: descParts.join(' ').slice(0, 280),
      image: hasPhoto(product) ? `/media/products/${product.slug}/jiajan-${product.slug}-share.jpg` : '/media/scenes/jiajan-share.jpg',
    }
  }
  if (path === '/shop') {
    return {
      title: `Shop all ${PRODUCTS.length} products · ${HOUSE.brand}`,
      description: `Lip and cheek tints, handmade soaps, herbal shampoos, shower gels, solid perfumes and home care from ${HOUSE.brand} in Perumbavoor, Kerala. ${ORDER}`,
      image: '/media/scenes/jiajan-share.jpg',
    }
  }
  const policy = POLICIES.find((p) => p.path === path)
  if (policy) {
    return {
      title: `${policy.name} · ${HOUSE.brand}`,
      description: `${policy.name} for orders from ${HOUSE.brand}, handmade herbal care from Perumbavoor, Kerala.`,
      image: '/media/scenes/jiajan-share.jpg',
    }
  }
  if (path === '/') {
    return {
      title: `${HOUSE.brand} · Handmade herbal care from Kerala`,
      description: `Herbal soaps, shampoos, lip tints, solid perfumes and home care, made by hand at home in Perumbavoor, Kerala. ${ORDER}`,
      image: '/media/scenes/jiajan-share.jpg',
    }
  }
  if (path === '/account') {
    return {
      title: `Your account · ${HOUSE.brand}`,
      description: `Sign in, manage your saved delivery address & PIN code, and view your ${HOUSE.brand} orders.`,
      image: '/media/scenes/jiajan-share.jpg',
    }
  }
  if (path === '/admin') {
    return {
      title: `Admin · ${HOUSE.brand}`,
      description: `Manage ${HOUSE.brand} products, weights, prices, orders and Shiprocket settings.`,
      image: '/media/scenes/jiajan-share.jpg',
    }
  }
  if (path.startsWith('/order/')) {
    const orderNum = decodeURIComponent(path.slice(7))
    return {
      title: `Order #${orderNum} · ${HOUSE.brand}`,
      description: `Order receipt, live courier tracking, and delivery details for ${HOUSE.brand} order #${orderNum}.`,
      image: '/media/scenes/jiajan-share.jpg',
    }
  }
  return { title: `Page not found · ${HOUSE.brand}`, description: '', image: '/media/scenes/jiajan-share.jpg' }
}

export const PATHS = ['/', '/shop', ...PRODUCTS.map((p) => `/product/${p.slug}`), ...POLICIES.map((p) => p.path)]
