// The built website from dist/. WhatsApp and Google read the first HTML only, so product pages get today's name, price and photo.

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { cut, escapeHtml as e } from './common.js'
import { allProducts } from './catalog.js'
import { POLICIES } from '../src/data/policies.js'
import { siteUrl } from './site.js'

const OWN_FILE = ['/shop', ...POLICIES.map((p) => p.path)]

export const DIST = fileURLToPath(new URL('../dist/', import.meta.url))

export const files = express.static(DIST, {
  index: false,
  redirect: false,
  setHeaders(res, path) {
    if (path.endsWith('.html')) res.set('Cache-Control', 'no-cache')
    // Vite puts a fingerprint in these names, so a file never changes.
    else if (/[\\/]assets[\\/][^\\/]+$/.test(path)) res.set('Cache-Control', 'public, max-age=31536000, immutable')
    else res.set('Cache-Control', 'public, max-age=3600')
  },
})

const kept = new Map()

/** The HTML file of a page as the build made it, or null. */
async function built(path) {
  if (!kept.has(path)) kept.set(path, await readFile(join(DIST, path, 'index.html'), 'utf8').catch(() => null))
  return kept.get(path)
}

/** WhatsApp only shows pictures with a full address. */
const fullPictures = (html) => html.replace(/((?:property="og:image"|name="twitter:image")\s+content=")(?=\/)/gi, (start) => start + e(siteUrl()))

function productTags(product) {
  const { slug, name, type } = product
  const url = `${siteUrl()}/product/${slug}`
  const prices = product.variants.map((v) => v.price).filter((price) => price !== null)
  const sizes = product.variants.map((v) => v.weight).join(' / ')
  const cost = prices.length > 0 ? `${prices.length > 1 ? 'from ' : ''}₹${Math.min(...prices).toLocaleString('en-IN')}` : ''
  const full = type && !name.toLowerCase().includes(type.toLowerCase()) ? `${name} ${type}` : name
  const title = `${full}${cost && ` — ${cost}`}${sizes && ` (${sizes})`} · JiaJan`
  const words = [
    product.tagline,
    product.about || product.claims.slice(0, 3).join(' · '),
    `${[sizes, cost].filter(Boolean).join(' · ')}. Handmade by JiaJan in Perumbavoor. Order online (Razorpay / COD).`,
  ].filter(Boolean).join(' ')
  const description = Array.from(words).length > 280 ? `${cut(words, 277)}…` : words

  const share = `/media/products/${slug}/jiajan-${slug}-share.jpg`
  const { views, main } = product.media
  const picture = existsSync(join(DIST, share)) ? share : (views.find((v) => v.id === main) || views[0])?.url960 || '/media/scenes/jiajan-share.jpg'
  const image = picture.startsWith('/') ? siteUrl() + picture : picture
  const imageType = /\.(webp|png)$/i.exec(picture)?.[1].toLowerCase() || 'jpeg'

  return [
    `<title>${e(title)}</title>`,
    `<meta name="description" content="${e(description)}" />`,
    `<link rel="canonical" href="${e(url)}" />`,
    `<meta property="og:url" content="${e(url)}" />`,
    '<meta property="og:site_name" content="JiaJan" />',
    '<meta property="og:type" content="product" />',
    `<meta property="og:title" content="${e(title)}" />`,
    `<meta property="og:description" content="${e(description)}" />`,
    `<meta property="og:image" content="${e(image)}" />`,
    `<meta property="og:image:type" content="image/${imageType}" />`,
    '<meta property="og:image:width" content="960" />',
    '<meta property="og:image:height" content="1200" />',
    `<meta property="og:image:alt" content="${e(full)}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${e(title)}" />`,
    `<meta name="twitter:description" content="${e(description)}" />`,
    `<meta name="twitter:image" content="${e(image)}" />`,
  ].join('\n    ')
}

const withTags = (html, tags) => html
  .replace(/\s*(?:<title>.*?<\/title>|<meta\s+(?:name="(?:description|twitter:[^"]+)"|property="og:[^"]+")[^>]*>|<link\s+rel="canonical"[^>]*>)/gis, '')
  .replace('<head>', () => `<head>\n    ${tags}`)

const send = (res, html, status = 200) => res.status(status).set('Cache-Control', 'no-cache').type('html').send(fullPictures(html))

async function notFound(res) {
  const html = await readFile(join(DIST, '404.html'), 'utf8').catch(() => null)
  return html ? send(res, html, 404) : res.status(404).type('text/plain').send('Not found')
}

/** Every page of the website: /, /shop, /product/..., /account, /admin, /order/... and the policy pages */
export async function page(req, res) {
  const path = req.path.replace(/\/+$/, '') || '/'
  const [, slug] = /^\/product\/([a-z0-9-]+)$/.exec(path) || []

  if (slug) {
    const products = await allProducts().catch((err) => {
      console.error('JiaJan product page:', err.message)
      return null
    })
    const product = products?.find((p) => p.slug === slug && p.isActive)
    if (products && !product) return notFound(res)
    const html = (await built(path)) || (await built('/'))
    // Without the database the page still opens, with the tags from the last build.
    if (html) return send(res, product ? withTags(html, productTags(product)) : html)
  } else if (path === '/' || OWN_FILE.includes(path) || /^\/(account|admin|order\/[A-Za-z0-9-]+)$/.test(path)) {
    const html = await built(OWN_FILE.includes(path) ? path : '/')
    if (html) return send(res, html)
  }
  return notFound(res)
}
