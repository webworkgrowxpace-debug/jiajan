import { useCallback, useRef, useState } from 'react'
import { LIP_GROUPS, RANGES, photoFirst } from '../data/catalog'
import { useBag } from '../lib/bag'
import { useCatalog } from '../lib/catalogStore'
import { fullName, priceLabel, whatsappLink } from '../lib/order'
import { buildWhatsAppShareUrl, copyText, productShareUrl, shareProduct } from '../lib/share'
import { Link } from '../lib/router'
import { AddControl, Price } from '../components/Controls'
import { CheckIcon, CopyIcon, PlayIcon, ShareIcon } from '../components/Icons'
import { Cutout, Film, Shot } from '../components/Media'
import { ProductCard } from '../components/ProductCard'
import { ProductReviews } from '../components/ProductReviews'

// Swipe on a phone, or use the small pictures. The film is the last slide.
function Gallery({ product, rail }) {
  const { views, film } = product.media
  const slides = views.length ? [...views, ...(film ? [{ id: 'film', label: 'Film' }] : [])] : [{ id: 'none' }]
  const [active, setActive] = useState(0)

  const go = (i) => {
    const el = rail.current
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollTo({ left: el.clientWidth * i, behavior: smooth ? 'smooth' : 'instant' })
  }

  return (
    <div className="gallery">
      <div
        className="gallery-rail"
        ref={rail}
        tabIndex={0}
        role="group"
        aria-label={`Pictures of ${fullName(product)}`}
        style={{ '--bg': product.media.bg }}
        onScroll={(e) => setActive(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}
      >
        {slides.map((slide, i) => (
          <div key={slide.id}>
            {slide.id === 'film' ? <Film product={product} /> : <Shot product={product} view={slide.id} eager={i === 0} sizes="(min-width: 900px) 52vw, 100vw" />}
          </div>
        ))}
      </div>
      {slides.length > 1 && (
        <div className="thumbs" role="group" aria-label="Choose a picture">
          {slides.map((slide, i) => (
            <button key={slide.id} type="button" aria-pressed={i === active} aria-label={slide.label} onClick={() => go(i)}>
              <Shot product={product} view={slide.id === 'film' ? product.media.main : slide.id} alt="" sizes="72px" />
              {slide.id === 'film' && <span><PlayIcon /></span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function ProductPage({ product, onBag }) {
  const [sku, setSku] = useState(product.variants[0].sku)
  const [reviewSummary, setReviewSummary] = useState({ count: 0, average: 0 })
  const [copied, setCopied] = useState(false)
  const handleSummary = useCallback((s) => setReviewSummary(s), [])
  const { count } = useBag()
  const { inRange } = useCatalog()
  const rail = useRef(null)
  const variant = product.variants.find((v) => v.sku === sku) || product.variants[0]
  const range = RANGES.find((r) => r.id === product.range)
  const related = photoFirst(inRange(product.range)).filter((p) => p.slug !== product.slug)
  const question = whatsappLink(`Hello JiaJan, I have a question about ${fullName(product)} (${variant.weight}).`)
  const shades = product.range === 'lips' ? inRange('lips').filter(LIP_GROUPS.find((group) => group.has(product)).has) : []

  const waShareUrl = buildWhatsAppShareUrl(product, variant)

  const copyShareLink = async () => {
    await copyText(productShareUrl(product))
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2400)
  }

  const handleNativeShare = async () => {
    const res = await shareProduct(product, variant)
    if (res.mode === 'copied') {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2400)
    }
  }

  const choose = (v) => {
    setSku(v.sku)
    const i = product.media.views.findIndex((view) => view.id === v.view)
    if (i >= 0) rail.current.scrollTo({ left: rail.current.clientWidth * i, behavior: 'instant' })
  }

  return (
    <>
      <nav className="wrap crumbs" aria-label="Breadcrumb">
        <Link to="/shop">Shop</Link>
        <span aria-hidden="true">/</span>
        <Link to={`/shop?c=${range.id}`}>{range.name}</Link>
      </nav>

      <div className="wrap product">
        <Gallery product={product} rail={rail} />

        <div className="buy" data-product>
          <div hidden><Cutout product={product} /></div>
          <div>
            <h1>{product.name}</h1>
            <p className="lede">{product.tagline}</p>
            <a className="product-rating-jump" href="#reviews">
              {reviewSummary.count > 0 ? (
                <>
                  <span className="review-stars-inline" aria-hidden="true">★</span>
                  <strong>{reviewSummary.average.toFixed(1)}</strong>
                  <span>({reviewSummary.count} verified {reviewSummary.count === 1 ? 'review' : 'reviews'})</span>
                </>
              ) : (
                <span>Verified buyer reviews →</span>
              )}
            </a>
          </div>

          <p className="price price-big">
            <Price product={product} variant={variant} /> <span>{variant.weight}, {product.type}</span>
          </p>

          {shades.length > 1 && (
            <nav className="shade-links" aria-label="Other shades">
              {shades.map((shade) => (
                <Link key={shade.slug} to={`/product/${shade.slug}`} style={{ '--shade': shade.color }} aria-label={shade.name} title={shade.name} aria-current={shade.slug === product.slug ? 'true' : undefined} />
              ))}
            </nav>
          )}

          {product.variants.length > 1 && (
            <div className="chips" role="group" aria-label="Choose one">
              {product.variants.map((v) => (
                <button key={v.sku} type="button" className="chip" aria-pressed={v.sku === sku} onClick={() => choose(v)}>
                  {v.weight}{v.price !== product.variants[0].price || product.variants.some((x) => x.price !== v.price) ? `, ${priceLabel(v.price)}` : ''}
                </button>
              ))}
            </div>
          )}

          <div className="actions">
            <AddControl key={variant.sku} product={product} variant={variant} />
            {count > 0 && <button type="button" className="btn btn-primary" onClick={onBag}>View bag ({count})</button>}
          </div>

          <div className="product-share" role="group" aria-label="Share this product">
            <span className="product-share-label">Share</span>
            <button type="button" className="share-btn" onClick={handleNativeShare}>
              <ShareIcon />
              <span>Share product</span>
            </button>
            <a className="share-btn share-btn-wa" href={waShareUrl} target="_blank" rel="noreferrer">
              <span>WhatsApp</span>
            </a>
            <button type="button" className={`share-btn ${copied ? 'is-copied' : ''}`} onClick={copyShareLink}>
              {copied ? <CheckIcon /> : <CopyIcon />}
              <span>{copied ? 'Link copied!' : 'Copy link'}</span>
            </button>
          </div>

          {product.about && <p className="about">{product.about}</p>}
          {product.claims.length > 0 && (
            <ul className="claims" aria-label="Printed on the label">
              {product.claims.map((claim) => <li key={claim}>{claim}</li>)}
            </ul>
          )}

          <dl className="facts">
            <div><dt>{product.variants.length > 1 ? 'Comes in' : 'Size'}</dt><dd>{product.variants.map((v) => v.weight).join(', ')}</dd></div>
            {product.details.map(([term, text]) => (
              <div key={term}><dt>{term}</dt><dd>{text}</dd></div>
            ))}
            <div><dt>Made by</dt><dd>JiaJan, Chelamattom, Perumbavoor</dd></div>
          </dl>

          <p className="ask-line">
            Pay online via Razorpay (UPI, Cards &amp; Netbanking) or Cash on Delivery. Questions? <a href={question} target="_blank" rel="noreferrer">Ask on WhatsApp</a>
          </p>
        </div>
      </div>

      <ProductReviews key={product.slug} product={product} onSummary={handleSummary} />

      <section className="related" aria-labelledby="related-title">
        <div className="wrap section-head">
          <h2 id="related-title">More from {range.name.toLowerCase()}</h2>
          <Link to={`/shop?c=${range.id}`}>See all</Link>
        </div>
        <ul className="rail rail-wide">
          {related.map((p) => <ProductCard key={p.slug} product={p} />)}
        </ul>
      </section>
    </>
  )
}
