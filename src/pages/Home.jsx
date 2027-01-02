import { useEffect, useMemo, useRef, useState } from 'react'
import { HOUSE, LIP_GROUPS, RANGES, hasPhoto, photoFirst } from '../data/catalog'
import { FIRST, FRONT_SIZES, STAGE } from '../data/stage'
import { useBag } from '../lib/bag'
import { useCatalog } from '../lib/catalogStore'
import { fullName, lowest, orderRows, rupees } from '../lib/order'
import { Link } from '../lib/router'
import { AddControl, Price } from '../components/Controls'
import { Cutout, Film, Shot } from '../components/Media'
import { ProductCard } from '../components/ProductCard'
import { BackIcon, NextIcon, PauseIcon, PlayIcon } from '../components/Icons'
import { Satin } from '../components/Satin'

const plainName = (product) => product.short || product.name
const fromPrice = (product) => {
  const price = lowest(product)
  if (price === Infinity) return 'Ask the price'
  return product.variants.some((v) => v.price !== price) ? `From ${rupees(price)}` : rupees(price)
}

// One arched window with the product in it, its neighbours half behind it. They move along by themselves.
function Opening() {
  const { products, bySlug } = useCatalog()
  const laid = useMemo(
    () => STAGE.map((item) => ({ ...item, product: bySlug(item.slug) })).filter((i) => i.product && hasPhoto(i.product)),
    [bySlug],
  )
  const count = laid.length
  const [at, setAt] = useState(() => Math.max(0, laid.findIndex((item) => item.slug === FIRST)))
  const [auto, setAuto] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [held, setHeld] = useState(false)
  const section = useRef(null)
  const touch = useRef(null)
  const now = count ? at % count : 0
  const current = laid[now]
  const cloth = current?.cloth || '#43367F'

  // Every change starts the wait again, so nothing moves right after a tap.
  useEffect(() => {
    if (!auto || held || count < 2) return undefined
    const timer = setInterval(() => {
      if (!document.hidden && section.current?.getBoundingClientRect().bottom > 120) setAt((now + 1) % count)
    }, 4600)
    return () => clearInterval(timer)
  }, [auto, held, count, now])

  const step = (by) => setAt((now + by + count) % count)
  // 0 is in front, 1 and -1 stand beside it, everything else waits behind.
  const place = (i) => {
    const ahead = (i - now + count) % count
    return Math.max(-2, Math.min(2, ahead > count / 2 ? ahead - count : ahead))
  }

  const hold = {
    onPointerEnter: (e) => { if (e.pointerType === 'mouse') setHeld(true) },
    onPointerLeave: (e) => { if (e.pointerType === 'mouse') setHeld(false) },
    onFocus: (e) => { if (e.target.matches(':focus-visible')) setHeld(true) },
    onBlur: () => setHeld(false),
  }
  const swipe = {
    onPointerDown: (e) => { touch.current = e.pointerType === 'mouse' ? null : e.clientX },
    onPointerUp: (e) => {
      const moved = touch.current === null ? 0 : e.clientX - touch.current
      touch.current = null
      if (Math.abs(moved) > 36) step(moved < 0 ? 1 : -1)
    },
    onPointerCancel: () => { touch.current = null },
  }

  return (
    <section ref={section} className="opening" data-over aria-labelledby="open-title" style={{ '--c': cloth }}>
      <Satin color={cloth} />
      <div className="wrap opening-grid">
        <div className="opening-copy">
          <h1 id="open-title">Herbal care, made by hand in Kerala</h1>
          <p className="lede">Soaps, lip tints, hair oils and bath care, made in small batches in Perumbavoor and delivered across India.</p>
          <Link className="btn btn-light" to="/shop">Shop all {products.length} products</Link>
        </div>

        {current && (
          <div className="opening-show" {...hold}>
            <div className="arches" {...swipe}>
              {laid.map(({ slug, product }, i) => {
                const spot = place(i)
                return (
                  <Link
                    key={slug}
                    to={`/product/${slug}`}
                    className="arch"
                    data-place={spot}
                    style={{ '--bg': product.media.bg }}
                    aria-label={fullName(product)}
                    aria-hidden={spot !== 0 || undefined}
                    tabIndex={spot === 0 ? undefined : -1}
                    draggable="false"
                    onClick={(e) => {
                      // One that stands beside comes to the front first.
                      if (spot === 0) return
                      e.preventDefault()
                      setAt(i)
                    }}
                  >
                    <Shot product={product} view={product.media.main} alt="" sizes={FRONT_SIZES} eager={slug === FIRST} />
                  </Link>
                )
              })}
            </div>
            <div className="opening-now">
              <Link className="opening-name" key={current.slug} to={`/product/${current.slug}`} aria-live={auto && !held ? 'off' : 'polite'}>
                <strong>{plainName(current.product)}</strong>
                <span>{RANGES.find((r) => r.id === current.product.range)?.name}</span>
              </Link>
              <button type="button" className="opening-ctrl" onClick={() => step(-1)} aria-label="Previous product"><BackIcon /></button>
              <button type="button" className="opening-ctrl" onClick={() => setAuto(!auto)} aria-label={auto ? 'Pause the products' : 'Play the products'}>
                {auto ? <PauseIcon /> : <PlayIcon />}
              </button>
              <button type="button" className="opening-ctrl" onClick={() => step(1)} aria-label="Next product"><NextIcon /></button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

const FOLDED = {
  lips: ['velvet-red', 'classic-red', 'bare-glow'],
  soap: ['neem-kasthurimanjal', 'shankupushpam', 'charcoal'],
  hair: ['shankupushpam-shampoo', 'chembarathi-shampoo', 'magic-hair-oil'],
  bath: ['rubia-ritual', 'strawberry-shower-gel', 'lavender-shower-gel'],
  perfume: ['coffee-perfume', 'vanilla-perfume', 'lavender-perfume'],
  home: ['laundry-liquid', 'dish-wash', 'herbal-hand-wash'],
}

function Ranges() {
  const { bySlug, inRange } = useCatalog()
  return (
    <section className="ranges" aria-labelledby="ranges-title">
      <h2 id="ranges-title" className="wrap">What are you looking for?</h2>
      <ul className="folds">
        {RANGES.map((range, i) => {
          const list = inRange(range.id)
          if (!list.length) return null
          return (
            <li key={range.id}>
              <Link to={`/shop?c=${range.id}`} className="satin" style={{ '--c': range.cloth, '--shift': `${(i * 37) % 100}%` }}>
                <span className="wrap">
                  <strong>{range.name}</strong>
                  <span className="fold-text">{range.text}. {list.length} in all, from {rupees(Math.min(...list.map(lowest)))}.</span>
                  <span className="fold-pics" aria-hidden="true">
                    {FOLDED[range.id].map((slug) => bySlug(slug)).filter(Boolean).map((p) => <Cutout key={p.slug} product={p} />)}
                  </span>
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Plants() {
  const { products } = useCatalog()
  const plants = useMemo(
    () =>
      [...new Set(products.flatMap((p) => p.plants || []))]
        .map((name) => [name, photoFirst(products.filter((p) => (p.plants || []).includes(name)))])
        .sort((a, b) => b[1].length - a[1].length),
    [products],
  )
  const [pick, setPick] = useState(0)
  const [name, list] = plants[pick] || plants[0] || ['', []]
  return (
    <section className="plants" aria-labelledby="plants-title">
      <div className="wrap">
        <h2 id="plants-title">Choose by what goes in</h2>
        <div className="plants-words" role="group" aria-label="Ingredient">
          {plants.map(([plant], i) => (
            <button key={plant} type="button" aria-pressed={i === pick} onClick={() => setPick(i)}>{plant}</button>
          ))}
        </div>
      </div>
      <div className="wrap">
        <p className="plants-count" role="status">{list.length} {list.length === 1 ? 'product' : 'products'} with {name.toLowerCase()}</p>
        <ul className="rail" key={name}>
          {list.map((product) => <ProductCard key={product.slug} product={product} />)}
        </ul>
      </div>
    </section>
  )
}

const SOAP_STRIP_SLUGS = ['coffee-honey', 'shankupushpam', 'papaya', 'neem-kasthurimanjal', 'charcoal', 'redsandal-almond', 'baby-care', 'sandal-multani', 'aloe-goat-milk', 'ramacham']

// Wide screens: strips of satin, one open. Phones: a row to swipe.
function Soaps() {
  const { bySlug, inRange } = useCatalog()
  const soaps = useMemo(() => SOAP_STRIP_SLUGS.map(bySlug).filter((p) => p && hasPhoto(p)), [bySlug])
  const [open, setOpen] = useState(0)
  return (
    <section className="soaps" aria-labelledby="soaps-title">
      <div className="wrap section-head">
        <h2 id="soaps-title">{inRange('soap').length} soaps, cut and wrapped at home</h2>
        <Link to="/shop?c=soap">See all soaps</Link>
      </div>
      <ul className="strips">
        {soaps.map((product, i) => (
          <li key={product.slug} className={i === open ? 'is-open' : undefined} onPointerEnter={(e) => { if (e.pointerType === 'mouse') setOpen(i) }} data-product>
            <Link
              to={`/product/${product.slug}`}
              onFocus={() => setOpen(i)}
              onClick={(e) => {
                // On a tablet the first tap opens the strip, the second one follows the link.
                if (i !== open && window.matchMedia('(min-width: 760px)').matches) {
                  e.preventDefault()
                  setOpen(i)
                }
              }}
            >
              <Shot product={product} view={product.media.main} alt="" sizes="(min-width: 760px) 560px, 78vw" />
              <span>{product.name}</span>
            </Link>
            <div className="strip-buy">
              <p className="price">{fromPrice(product)}</p>
              {product.variants.length > 1 ? <Link className="btn btn-light" to={`/product/${product.slug}`}>Choose a size</Link> : <AddControl product={product} variant={product.variants[0]} />}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Shades() {
  const { shades, bySlug } = useCatalog()
  const [slug, setSlug] = useState('classic-red')
  const product = bySlug(slug) || shades[0]
  if (!product) return null
  const [variant] = product.variants
  return (
    <section className="shades wrap" aria-labelledby="shades-title" data-product>
      <div className="shades-list">
        <h2 id="shades-title">Find your shade</h2>
        {LIP_GROUPS.map(({ id, name, has }) => shades.some(has) && (
          <div key={id} role="group" aria-labelledby={`shades-${id}`}>
            <p id={`shades-${id}`} className="meta">{name}</p>
            {shades.filter(has).map((shade) => (
              <button key={shade.slug} type="button" aria-pressed={shade.slug === product.slug} style={{ '--shade': shade.color }} onClick={() => setSlug(shade.slug)}>
                <i aria-hidden="true" />
                {shade.name}
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="shades-photo" key={product.slug}>
        <Shot product={product} view="open" sizes="(min-width: 900px) 42vw, 100vw" />
      </div>
      <div className="shades-buy">
        <div aria-live="polite">
          <h3>{fullName(product)}</h3>
          <p>{product.tagline}</p>
          <p className="price"><Price product={product} variant={variant} /> <span>{variant.weight}</span></p>
        </div>
        <div className="actions">
          <AddControl key={variant.sku} product={product} variant={variant} />
          <Link className="btn btn-line" to={`/product/${product.slug}`}>See {product.name}</Link>
        </div>
      </div>
    </section>
  )
}

function Hibiscus() {
  const { bySlug } = useCatalog()
  const product = bySlug('chembarathi-shampoo')
  if (!product) return null
  return (
    <section className="hibiscus satin" style={{ '--c': '#7C1A24' }} aria-labelledby="hibiscus-title">
      {product.media.film ? <Film product={product} /> : <Shot product={product} view={product.media.main} sizes="(min-width: 900px) 45vw, 100vw" />}
      <div className="hibiscus-copy">
        <h2 id="hibiscus-title">Hibiscus, for hair that breaks and falls</h2>
        <p className="lede">Chembarathi is the Malayalam word for hibiscus. It goes into the shampoo with aloe vera, tea tree oil and vitamin E.</p>
        <dl>
          {product.details.slice(0, 2).map(([term, text]) => (
            <div key={term}><dt>{term}</dt><dd>{text}</dd></div>
          ))}
          <div><dt>Left out</dt><dd>Sulphate, paraben and silicone.</dd></div>
        </dl>
        <Link className="btn btn-light" to="/product/chembarathi-shampoo">See the shampoo</Link>
      </div>
    </section>
  )
}

function Perfume() {
  const { inRange } = useCatalog()
  if (!inRange('perfume').length) return null
  return (
    <section className="perfume" aria-labelledby="perfume-title">
      <div className="wrap perfume-head">
        <h2 id="perfume-title">Perfume you can keep in a pocket</h2>
        <p className="lede">A solid balm, not a spray. Warm a little on your wrists and behind your ears.</p>
      </div>
      <ul>
        {inRange('perfume').map((product) => (
          <li key={product.slug} data-product>
            <Link to={`/product/${product.slug}`} tabIndex={-1} aria-hidden="true">
              <Shot product={product} view={product.media.main} alt="" sizes="(min-width: 760px) 33vw, 78vw" />
            </Link>
            <div>
              <h3><Link to={`/product/${product.slug}`}>{product.short}</Link></h3>
              <p>{product.claims.join(', ')}</p>
              <p className="price"><Price product={product} variant={product.variants[0]} /></p>
              <AddControl product={product} variant={product.variants[0]} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

const DOSES = [
  ['laundry-liquid', '40–50 ml', 'for one machine load of 5–6 kg'],
  ['fabric-softener', '20–30 ml', 'in the final rinse'],
  ['herbal-hand-wash', '1–2 pumps', 'on wet hands'],
  ['dish-wash', 'A little', 'mixed into a bowl of water'],
]

function Doses() {
  const { bySlug } = useCatalog()
  return (
    <section className="doses wrap" aria-labelledby="doses-title">
      <h2 id="doses-title">How much to use at home</h2>
      <ul>
        {DOSES.map(([slug, amount, text]) => {
          const product = bySlug(slug)
          if (!product) return null
          return (
            <li key={slug}>
              <Link to={`/product/${slug}`}>
                <strong>{amount}</strong>
                <span>{text}<b>{plainName(product)}, {fromPrice(product)}</b></span>
                <Cutout product={product} />
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Ordering() {
  const { lines } = useBag()
  const { bySlug } = useCatalog()
  const sample = useMemo(() => {
    const a = bySlug('magic-hair-oil')
    const b = bySlug('aloe-goat-milk')
    return [
      a && { product: a, variant: a.variants[0], qty: 1 },
      b && { product: b, variant: b.variants[0], qty: 2 },
    ].filter(Boolean)
  }, [bySlug])
  const mine = lines.length > 0
  return (
    <section className="ordering" aria-labelledby="order-title">
      <div className="wrap">
        <div>
          <h2 id="order-title">Simple online checkout, delivered across India</h2>
          <ol>
            <li><strong>Fill your bag.</strong> Every batch is handmade in Perumbavoor, Kerala.</li>
            <li><strong>Enter your PIN code.</strong> See your exact courier fee and estimated delivery date instantly.</li>
            <li><strong>Pay securely with Razorpay or COD.</strong> Pay via UPI, card or netbanking — or choose Cash on Delivery — and track pickup from your account.</li>
          </ol>
        </div>
        <figure className="chat">
          <figcaption>{mine ? 'Your bag summary' : 'Sample checkout'}</figcaption>
          <div className="bubble">
            <p><strong>{HOUSE.brand} Online Order</strong></p>
            {orderRows(mine ? lines : sample).map((row) => <p key={row}>{row.slice(2)}</p>)}
            <p className="meta">Razorpay UPI / Cards · Cash on Delivery · Shiprocket Tracked Courier</p>
          </div>
        </figure>
      </div>
    </section>
  )
}

function Story() {
  return (
    <section className="story satin" style={{ '--c': '#33201A' }} id="story" aria-labelledby="story-title">
      <div className="wrap">
        <img src="/img/brand/logo-gold-512.webp" width="360" height="360" alt="JiaJan, homemade products" loading="lazy" />
        <div>
          <h2 id="story-title">{HOUSE.motto}</h2>
          <p className="lede">Every brand starts with a dream. Ours is simple: to bring nature back into your home. Handmade. Pure. Natural.</p>
        </div>
      </div>
    </section>
  )
}

export function Home() {
  return (
    <>
      <Opening />
      <Ranges />
      <Plants />
      <Soaps />
      <Shades />
      <Hibiscus />
      <Perfume />
      <Doses />
      <Ordering />
      <Story />
    </>
  )
}
