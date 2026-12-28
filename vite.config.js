import { copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { SITE_URL } from './site.config.js'
import { HOUSE, PRODUCTS, RANGES, bySlug, hasPhoto } from './src/data/catalog.js'
import { PATHS, pageInfo } from './src/data/pages.js'
import { FIRST, FRONT_SIZES } from './src/data/stage.js'
import { fullName, priceLabel } from './src/lib/order.js'
import { createLocalApiMiddleware } from './server/local-api.js'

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

function head(path, baseUrl = SITE_URL) {
  const { title, description, image } = pageInfo(path)
  const product = bySlug(path.slice(9))
  // The first big photo: the product itself, or the one in front on the home page.
  const lead = path === '/' ? bySlug(FIRST) : product
  const preload = lead && hasPhoto(lead) && `/media/products/${lead.slug}/jiajan-${lead.slug}-${product ? lead.media.views[0].id : lead.media.main}`
  const absImg = `${baseUrl}${image}`
  return [
    `<title>${escape(title)}</title>`,
    `<meta name="description" content="${escape(description)}" />`,
    baseUrl && `<link rel="canonical" href="${baseUrl}${path}" />`,
    baseUrl && `<meta property="og:url" content="${baseUrl}${path}" />`,
    `<meta property="og:site_name" content="${HOUSE.brand}" />`,
    `<meta property="og:type" content="${product ? 'product' : 'website'}" />`,
    `<meta property="og:title" content="${escape(title)}" />`,
    `<meta property="og:description" content="${escape(description)}" />`,
    `<meta property="og:image" content="${absImg}" />`,
    `<meta property="og:image:type" content="image/jpeg" />`,
    product && `<meta property="og:image:width" content="960" />`,
    product && `<meta property="og:image:height" content="1200" />`,
    `<meta property="og:image:alt" content="${escape(product ? fullName(product) : HOUSE.brand)}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${escape(title)}" />`,
    `<meta name="twitter:description" content="${escape(description)}" />`,
    `<meta name="twitter:image" content="${absImg}" />`,
    preload && `<link rel="preload" as="image" fetchpriority="high" imagesrcset="${preload}-480.webp 480w, ${preload}-960.webp 960w" imagesizes="${product ? '(min-width: 900px) 52vw, 100vw' : FRONT_SIZES}" />`,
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

const fill = (html, path, baseUrl = SITE_URL) =>
  html.replace('<!--head-->', () => head(path, baseUrl)).replace('<!--plain-->', () => plain(path))

// A real HTML file for every page, so links, previews and search work on any static host.
function pageFiles() {
  return {
    name: 'jiajan-page-files',
    // The dev server fills in the page being viewed; the build does all of them at the end.
    transformIndexHtml: (html, { server, originalUrl = '/' }) => {
      if (!server) return html
      const cleanPath = originalUrl.split('?')[0].replace(/\/+$/, '') || '/'
      const devBase = SITE_URL || `http://localhost:${server.config.server.port || 5190}`
      return fill(html, cleanPath, devBase)
    },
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

// Dev-only visual image picker at /picker so the owner can choose which product photos to keep.
function imagePicker() {
  const moveBackup = (src, destDir, name) => {
    if (!existsSync(src)) return 0
    mkdirSync(destDir, { recursive: true })
    copyFileSync(src, `${destDir}/${name}`)
    unlinkSync(src)
    return 1
  }
  return {
    name: 'jiajan-image-picker',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url || '').split('?')[0]
        if (pathname === '/picker' || pathname === '/picker/') {
          res.setHeader('Content-Type', 'text/html; charset=utf-8')
          res.end(readFileSync('scripts/picker.html', 'utf8'))
          return
        }
        if (pathname === '/__picker/data' && req.method === 'GET') {
          const media = JSON.parse(readFileSync('src/data/media.json', 'utf8'))
          const products = PRODUCTS.map((p) => ({
            slug: p.slug,
            name: p.name,
            type: p.type,
            range: p.range,
            bg: media[p.slug]?.bg || p.color,
            main: media[p.slug]?.main || null,
            film: Boolean(media[p.slug]?.film),
            views: media[p.slug]?.views || [],
          }))
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ ranges: RANGES, products }))
          return
        }
        if (pathname === '/__picker/apply' && req.method === 'POST') {
          let raw = ''
          req.on('data', (chunk) => { raw += chunk })
          req.on('end', () => {
            try {
              const { selection } = JSON.parse(raw || '{}')
              const media = JSON.parse(readFileSync('src/data/media.json', 'utf8'))
              const stamp = new Date().toISOString().replace(/[:.]/g, '-')
              const backupRoot = `assets/previous-site-media/removed-by-picker/${stamp}`
              let removedFiles = 0

              for (const [slug, picked] of Object.entries(selection || {})) {
                const entry = media[slug]
                if (!entry) continue
                const keepIds = new Set(picked.views || [])
                const removedViews = (entry.views || []).filter((v) => !keepIds.has(v.id))
                for (const v of removedViews) {
                  for (const size of ['480', '960']) {
                    const file = `jiajan-${slug}-${v.id}-${size}.webp`
                    removedFiles += moveBackup(`public/media/products/${slug}/${file}`, `${backupRoot}/${slug}`, file)
                  }
                }
                entry.views = (entry.views || []).filter((v) => keepIds.has(v.id))
                if (entry.views.length === 0) {
                  entry.main = null
                } else if (picked.main && keepIds.has(picked.main)) {
                  entry.main = picked.main
                } else {
                  entry.main = entry.views[0].id
                }
                if (entry.film && !picked.film) {
                  const mp4 = `jiajan-${slug}.mp4`
                  removedFiles += moveBackup(`public/media/products/${slug}/${mp4}`, `${backupRoot}/${slug}`, mp4)
                  entry.film = false
                }
              }

              writeFileSync('src/data/media.json', JSON.stringify(media, null, 1))
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ ok: true, removedFiles, backupRoot }))
            } catch (err) {
              res.statusCode = 500
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ error: err.message }))
            }
          })
          return
        }
        next()
      })
    },
  }
}

function localApiServer(env) {
  return {
    name: 'jiajan-local-api',
    configureServer(server) {
      server.middlewares.use(createLocalApiMiddleware(env))
    },
  }
}

// Parse .env literally (no $VAR expansion) so passwords containing '$' stay intact.
function readRawDotEnv(path = '.env') {
  if (!existsSync(path)) return {}
  const out = {}
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue
    const idx = trimmed.indexOf('=')
    const key = trimmed.slice(0, idx).trim()
    let val = trimmed.slice(idx + 1).trim()
    if ((val.startsWith("'") && val.endsWith("'")) || (val.startsWith('"') && val.endsWith('"'))) {
      val = val.slice(1, -1)
    }
    out[key] = val
  }
  return out
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...readRawDotEnv('.env') }
  return {
    plugins: [react(), pageFiles(), imagePicker(), localApiServer(env)],
    server: { port: 5190, strictPort: true },
    // legacy/ keeps old copies of the site; do not scan their HTML.
    optimizeDeps: { entries: ['index.html'] },
  }
})
