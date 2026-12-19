import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { SITE_URL } from './site.config.js'
import { HOUSE, PRODUCTS, bySlug, hasPhoto } from './src/data/catalog.js'
import { PATHS, pageInfo } from './src/data/pages.js'
import { STAGE, stagePicture } from './src/data/stage.js'
import { fullName, priceLabel } from './src/lib/order.js'

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const script = (data) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...data }).replace(/</g, '\\u003c')}</script>`

const STORE = {
  '@type': 'Store',
  name: HOUSE.brand,
  description: 'Herbal cosmetics, handmade soaps and home care, made at home in Chelamattom, Perumbavoor, Kerala.',
  telephone: HOUSE.phoneHref,
  address: {
    '@type': 'PostalAddress',
    streetAddress: 'Thottungal House, Chelamattom, Okkal P.O.',
    addressLocality: 'Perumbavoor',
    addressRegion: 'Kerala',
    postalCode: '683550',
    addressCountry: 'IN',
  },
}

// One entry per size that has a printed price.
const productData = (product) => ({
  '@graph': product.variants.filter((v) => v.price !== null).map((variant) => ({
    '@type': 'Product',
    sku: variant.sku,
    name: fullName(product),
    description: product.about || product.tagline,
    size: variant.weight,
    ...(hasPhoto(product) && { image: product.media.views.map((v) => `${SITE_URL}/media/products/${product.slug}/jiajan-${product.slug}-${v.id}-960.webp`) }),
    brand: { '@type': 'Brand', name: HOUSE.brand },
    offers: { '@type': 'Offer', price: variant.price, priceCurrency: 'INR' },
  })),
})

function head(path) {
  const { title, description, image } = pageInfo(path)
  const product = bySlug(path.slice(9))
  const preload = product && hasPhoto(product) && `/media/products/${product.slug}/jiajan-${product.slug}-${product.media.views[0].id}`
  return [
    `<title>${escape(title)}</title>`,
    `<meta name="description" content="${escape(description)}" />`,
    SITE_URL && `<link rel="canonical" href="${SITE_URL}${path}" />`,
    SITE_URL && `<meta property="og:url" content="${SITE_URL}${path}" />`,
    `<meta property="og:site_name" content="${HOUSE.brand}" />`,
    `<meta property="og:type" content="${product ? 'product' : 'website'}" />`,
    `<meta property="og:title" content="${escape(title)}" />`,
    `<meta property="og:description" content="${escape(description)}" />`,
    `<meta property="og:image" content="${SITE_URL}${image}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    preload && `<link rel="preload" as="image" fetchpriority="high" imagesrcset="${preload}-480.webp 480w, ${preload}-960.webp 960w" imagesizes="(min-width: 900px) 52vw, 100vw" />`,
    // The products at the top of the home page load together with the script, but never before it.
    ...(path === '/' ? STAGE.map(stagePicture).map(({ srcSet, sizes }) => `<link rel="preload" as="image" imagesrcset="${srcSet}" imagesizes="${sizes}" />`) : []),
    script(product ? productData(product) : STORE),
  ].filter(Boolean).join('\n    ')
}

// What a visitor without JavaScript still gets.
function plain(path) {
  const product = bySlug(path.slice(9))
  const contact = `<p>Order on WhatsApp or call <a href="tel:${HOUSE.phoneHref}">${HOUSE.phoneDisplay}</a>.</p>`
  if (product) {
    const prices = product.variants.map((v) => `<li>${escape(v.weight)}: ${priceLabel(v.price)}</li>`).join('')
    const facts = product.details.map(([term, text]) => `<dt>${escape(term)}</dt><dd>${escape(text)}</dd>`).join('')
    return `<h1>${escape(fullName(product))}</h1><p>${escape(product.tagline)}</p><ul>${prices}</ul><dl>${facts}</dl>${contact}<p><a href="/shop">All products</a></p>`
  }
  const list = PRODUCTS.map((p) => `<li><a href="/product/${p.slug}">${escape(fullName(p))}</a></li>`).join('')
  return `<h1>${escape(pageInfo(path).title)}</h1><p>${escape(pageInfo(path).description)}</p><ul>${list}</ul>${contact}`
}

const fill = (html, path) =>
  html.replace('<!--head-->', () => head(path)).replace('<!--plain-->', () => plain(path))

// A real HTML file for every page, so links, previews and search work on any static host.
function pageFiles() {
  return {
    name: 'jiajan-page-files',
    // The dev server fills in the page being viewed; the build does all of them at the end.
    transformIndexHtml: (html, { server, originalUrl = '/' }) =>
      server ? fill(html, originalUrl.split('?')[0].replace(/\/+$/, '') || '/') : html,
    closeBundle() {
      const html = readFileSync('dist/index.html', 'utf8')
      for (const path of PATHS) {
        mkdirSync(`dist${path}`, { recursive: true })
        writeFileSync(`dist${path === '/' ? '' : path}/index.html`, fill(html, path))
      }
      writeFileSync('dist/404.html', fill(html, '/404').replace('</head>', '  <meta name="robots" content="noindex" />\n  </head>'))
      const robots = ['User-agent: *', 'Allow: /']
      if (SITE_URL) {
        const urls = PATHS.map((path) => `  <url><loc>${SITE_URL}${path}</loc></url>`).join('\n')
        writeFileSync('dist/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`)
        robots.push(`Sitemap: ${SITE_URL}/sitemap.xml`)
      }
      writeFileSync('dist/robots.txt', `${robots.join('\n')}\n`)
    },
  }
}

export default defineConfig({
  plugins: [react(), pageFiles()],
  server: { port: 5190, strictPort: true },
  // legacy/ keeps old copies of the site; do not scan their HTML.
  optimizeDeps: { entries: ['index.html'] },
})
