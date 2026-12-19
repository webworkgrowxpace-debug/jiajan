import { HOUSE } from '../data/catalog.js'

export const rupees = (amount) => `₹${amount.toLocaleString('en-IN')}`

export const priceLabel = (price) => (price === null ? 'Ask the price' : rupees(price))

export const fullName = (product) =>
  ['tint', 'balm'].includes(product.kind) || product.slug === 'rubia-ritual'
    ? `${product.name} ${product.type}`
    : product.name

export const lowest = (product) => Math.min(...product.variants.map((v) => v.price ?? Infinity))

export const whatsappLink = (text) =>
  `https://wa.me/${HOUSE.whatsappNumber}?text=${encodeURIComponent(text)}`

export const priceQuestion = (product, variant) =>
  whatsappLink(`Hello ${HOUSE.brand}, what is the price of ${fullName(product)} (${variant.weight})?`)

export const orderRows = (lines) =>
  lines.map(({ product, variant, qty }) => {
    const cost = variant.price === null ? 'price to confirm' : rupees(variant.price * qty)
    return `- ${fullName(product)} (${variant.weight}) x ${qty}: ${cost}`
  })

export function orderText({ lines, subtotal, unpriced, details }) {
  let total = `Total: ${rupees(subtotal)}`
  if (unpriced > 0) {
    total = subtotal > 0
      ? `Subtotal: ${rupees(subtotal)}, plus the items whose price is to be confirmed`
      : 'Please confirm the prices and the total.'
  }

  const extras = [
    details.gift.trim() && `Gift tag: ${details.gift.trim()}`,
    details.note.trim() && `Note: ${details.note.trim()}`,
  ].filter(Boolean)

  return [
    `Hello ${HOUSE.brand}, I would like to order:`,
    '',
    ...orderRows(lines),
    '',
    total,
    '',
    `Name: ${details.name.trim()}`,
    `Town: ${details.town.trim()}`,
    `PIN: ${details.pin.trim()}`,
    ...extras,
  ].join('\n')
}
