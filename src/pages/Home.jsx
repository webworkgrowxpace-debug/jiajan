import { useEffect, useRef, useState } from 'react'
import { HOUSE, PRODUCTS, RANGES, SHADES, bySlug, hasPhoto, inRange, photoFirst } from '../data/catalog'
import { ROOM, STAGE, stagePicture } from '../data/stage'
import { useBag } from '../lib/bag'
import { fullName, lowest, orderRows, rupees } from '../lib/order'
import { Link } from '../lib/router'
import { AddControl, Price } from '../components/Controls'
import { Cutout, Film, Shot } from '../components/Media'
import { ProductCard } from '../components/ProductCard'
import { PauseIcon, PlayIcon } from '../components/Icons'
import { Satin } from '../components/Satin'

const plainName = (product) => product.short || product.name
const fromPrice = (product) => {
  const price = lowest(product)
  if (price === Infinity) return 'Ask the price'
  return product.variants.some((v) => v.price !== price) ? `From ${rupees(price)}` : rupees(price)
}

const LAID = STAGE.map((item) => ({ ...item, product: bySlug(item.slug) }))
const FIRST = LAID.findIndex((item) => item.slug === 'chembarathi-shampoo')

// The cutout carries its own shadow, so the picture is a little larger than the product. The link is only the product.
function Lying({ item, on, onPick }) {
  const { product, cut: [w, h], x, y, turn } = item
  const timer = useRef(0)
  const [there, setThere] = useState(false)
  const room = ROOM * Math.max(w, h)

  useEffect(() => () => clearTimeout(timer.current), [])

  return (
    <Link
      to={`/product/${product.slug}`}
      aria-label={fullName(product)}
      className={`${there ? 'is-there' : ''} ${on ? 'is-on' : ''}`}
      style={{ left: `${x}%`, top: `${y}%`, height: `${item.h}%`, aspectRatio: `${w} / ${h}`, rotate: `${turn}deg`, borderRadius: item.oval ? '50%' : undefined }}
      // A mouse on the way picks the product. A click or a tap opens its page.
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') timer.current = setTimeout(onPick, 110) }}
      onPointerLeave={() => clearTimeout(timer.current)}
      onFocus={onPick}
    >
      <img
        // The picture may have arrived before this code did.
        ref={(img) => { if (img?.complete) setThere(true) }}
        {...stagePicture(item)} alt="" width={Math.round(w + 2 * room)} height={Math.round(h + 2 * room)} style={{ left: `${(-100 * room) / w}%`, top: `${(-100 * room) / h}%`, width: `${100 + (200 * room) / w}%` }} fetchPriority="high" decoding="sync" draggable="false" onLoad={() => setThere(true)} onError={() => setThere(true)} />
    </Link>
  )
}

function Opening() {
  const [at, setAt] = useState(FIRST)
  const [auto, setAuto] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [held, setHeld] = useState(false)
  const section = useRef(null)
  const { product, cloth } = LAID[at]

  // Every few seconds the next product comes forward. Not while someone is looking at one, or the hero is out of sight.
  useEffect(() => {
    if (!auto || held) return undefined
    const timer = setInterval(() => {
      if (!document.hidden && section.current.getBoundingClientRect().bottom > 120) setAt((i) => (i + 1) % LAID.length)
    }, 4200)
    return () => clearInterval(timer)
  }, [auto, held])

  const hold = {
    onPointerEnter: (e) => { if (e.pointerType === 'mouse') setHeld(true) },
    onPointerLeave: (e) => { if (e.pointerType === 'mouse') setHeld(false) },
    onFocus: () => setHeld(true),
    onBlur: () => setHeld(false),
  }

  return (
    <section ref={section} className="opening" data-over aria-labelledby="open-title" style={{ '--c': cloth }}>
      <Satin color={cloth} />
      <div className="wrap opening-grid">
        <div className="opening-copy">
          <h1 id="open-title">Herbal care, made by hand in Kerala</h1>
          <p className="lede">Soaps, lip tints, shampoos and home care from one house in Perumbavoor. You order on WhatsApp.</p>
          <Link className="btn btn-light" to="/shop">Shop all {PRODUCTS.length} products</Link>
        </div>
        <div className="opening-stage" {...hold}>
          {LAID.map((item, i) => <Lying key={item.slug} item={item} on={i === at} onPick={() => setAt(i)} />)}
        </div>
        <div className="opening-now">
          <button type="button" onClick={() => setAuto(!auto)} aria-label={auto ? 'Stop the products changing' : 'Let the products change'}>
            {auto ? <PauseIcon /> : <PlayIcon />}
          </button>
          <p aria-live={auto && !held ? 'off' : 'polite'} {...hold}>
            <Link to={`/product/${product.slug}`}>{fullName(product)}</Link>
          </p>
        </div>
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
  return (
    <section className="ranges" aria-labelledby="ranges-title">
      <h2 id="ranges-title" className="wrap">What are you looking for?</h2>
      <ul className="folds">
        {RANGES.map((range, i) => {
          const list = inRange(range.id)
          return (
            <li key={range.id}>
              <Link to={`/shop?c=${range.id}`} className="satin" style={{ '--c': range.cloth, '--shift': `${(i * 37) % 100}%` }}>
                <span className="wrap">
                  <strong>{range.name}</strong>
                  <span className="fold-text">{range.text}. {list.length} in all, from {rupees(Math.min(...list.map(lowest)))}.</span>
                  <span className="fold-pics" aria-hidden="true">
                    {FOLDED[range.id].map((slug) => <Cutout key={slug} product={bySlug(slug)} />)}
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

const PLANTS = [...new Set(PRODUCTS.flatMap((p) => p.plants))]
  .map((name) => [name, photoFirst(PRODUCTS.filter((p) => p.plants.includes(name)))])
  .sort((a, b) => b[1].length - a[1].length)

function Plants() {
  const [pick, setPick] = useState(0)
  const [name, list] = PLANTS[pick]
  return (
    <section className="plants" aria-labelledby="plants-title">
      <div className="wrap">
        <h2 id="plants-title">Choose by what goes in</h2>
        <div className="plants-words" role="group" aria-label="Ingredient">
          {PLANTS.map(([plant], i) => (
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

const SOAPS = ['coffee-honey', 'shankupushpam', 'papaya', 'neem-kasthurimanjal', 'charcoal', 'redsandal-almond', 'baby-care', 'sandal-multani', 'aloe-goat-milk', 'ramacham'].map(bySlug).filter(hasPhoto)

// Wide screens: strips of satin, one open. Phones: a row to swipe.
function Soaps() {
  const [open, setOpen] = useState(0)
  return (
    <section className="soaps" aria-labelledby="soaps-title">
      <div className="wrap section-head">
        <h2 id="soaps-title">{inRange('soap').length} soaps, cut and wrapped at home</h2>
        <Link to="/shop?c=soap">See all soaps</Link>
      </div>
      <ul className="strips">
        {SOAPS.map((product, i) => (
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
  const [slug, setSlug] = useState('classic-red')
  const product = bySlug(slug)
  const [variant] = product.variants
  return (
    <section className="shades wrap" aria-labelledby="shades-title" data-product>
      <div className="shades-list">
        <h2 id="shades-title">Find your shade</h2>
        <div role="group" aria-label="Shade">
          {SHADES.map((shade) => (
            <button key={shade.slug} type="button" aria-pressed={shade.slug === slug} style={{ '--shade': shade.color }} onClick={() => setSlug(shade.slug)}>
              <i aria-hidden="true" />
              {shade.name}
            </button>
          ))}
        </div>
      </div>
      <div className="shades-photo" key={slug}>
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
          <Link className="btn btn-line" to={`/product/${slug}`}>See {product.name}</Link>
        </div>
      </div>
    </section>
  )
}

function Hibiscus() {
  const product = bySlug('chembarathi-shampoo')
  return (
    <section className="hibiscus satin" style={{ '--c': '#7C1A24' }} aria-labelledby="hibiscus-title">
      <Film product={product} />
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
  return (
    <section className="doses wrap" aria-labelledby="doses-title">
      <h2 id="doses-title">How much to use at home</h2>
      <ul>
        {DOSES.map(([slug, amount, text]) => {
          const product = bySlug(slug)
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

const SAMPLE = [
  { product: bySlug('magic-hair-oil'), variant: bySlug('magic-hair-oil').variants[0], qty: 1 },
  { product: bySlug('aloe-goat-milk'), variant: bySlug('aloe-goat-milk').variants[0], qty: 2 },
]

function Ordering() {
  const { lines } = useBag()
  const mine = lines.length > 0
  return (
    <section className="ordering" aria-labelledby="order-title">
      <div className="wrap">
        <div>
          <h2 id="order-title">Your order is one WhatsApp message</h2>
          <ol>
            <li><strong>Fill your bag.</strong> Nothing is paid on this site.</li>
            <li><strong>Add your name, town and PIN code.</strong></li>
            <li><strong>Press send in WhatsApp.</strong> You agree payment and delivery with JiaJan in the chat.</li>
          </ol>
        </div>
        <figure className="chat">
          <figcaption>{mine ? 'Your message so far' : 'A sample message'}</figcaption>
          <div className="bubble">
            <p>Hello {HOUSE.brand}, I would like to order:</p>
            {orderRows(mine ? lines : SAMPLE).map((row) => <p key={row}>{row.slice(2)}</p>)}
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
