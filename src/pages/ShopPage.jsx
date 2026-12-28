import { RANGES, hasPhoto } from '../data/catalog'
import { useCatalog } from '../lib/catalogStore'
import { lowest, rupees } from '../lib/order'
import { Link } from '../lib/router'
import { Shot } from '../components/Media'
import { Shop } from '../components/Shop'

const ALL_SLUGS = ['chembarathi-shampoo', 'classic-red', 'shankupushpam-facewash']
const RANGE_HERO_SLUGS = {
  lips: ['classic-red', 'bare-glow', 'beetroot-glow'],
  soap: ['shankupushpam', 'charcoal', 'aloe-goat-milk'],
  hair: ['chembarathi-shampoo', 'shankupushpam-shampoo', 'magic-hair-oil'],
  bath: ['strawberry-shower-gel', 'shankupushpam-facewash', 'lavender-shower-gel'],
  perfume: ['vanilla-perfume', 'lavender-perfume', 'coffee-perfume'],
  home: ['herbal-hand-wash', 'pearly-hand-wash', 'dish-wash'],
}

// Links shared before the range grew used ?c=tint.
const OLD = new Map([['tint', 'lips']])

export function ShopPage({ search }) {
  const { products, bySlug, inRange } = useCatalog()
  const params = new URLSearchParams(search)
  const wanted = params.get('c')
  const range = RANGES.find((r) => r.id === (OLD.get(wanted) || wanted))
  const rangeProducts = range ? inRange(range.id) : products
  const curated = range
    ? (RANGE_HERO_SLUGS[range.id]?.map(bySlug).filter((p) => p && hasPhoto(p)) || [])
    : ALL_SLUGS.map(bySlug).filter((p) => p && hasPhoto(p))
  const heroPics = (curated.length >= 3 ? curated : rangeProducts.filter(hasPhoto)).slice(0, 3)

  return (
    <>
      <header className="page-head satin" data-over style={{ '--c': range ? range.cloth : '#5E3523' }}>
        <div className="wrap page-head-grid">
          <div className="page-head-copy">
            <p className="page-head-eyebrow">
              <span className="page-head-rule" aria-hidden="true" />
              {range ? `JiaJan Collection · ${rangeProducts.length} ${rangeProducts.length === 1 ? 'Product' : 'Products'}` : `JiaJan Apothecary · ${products.length} Botanicals`}
            </p>
            <h1>{range ? range.name : 'Everything we make'}</h1>
            <p className="lede">
              {range ? `${range.text}.` : 'Small-batch herbal skincare, haircare & home essentials crafted in Perumbavoor.'}
            </p>
            <p className="page-head-craft" aria-hidden="true">
              <span>100% Handmade</span>
              <i />
              <span>Small Batches</span>
              <i />
              <span>Pan-India Delivery</span>
            </p>
          </div>

          <div className="page-head-gallery" aria-label="Featured products in this range">
            {heroPics.map((product, idx) => {
              const price = lowest(product)
              return (
                <Link
                  key={product.slug}
                  to={`/product/${product.slug}`}
                  className={`page-head-tile page-head-tile-${idx}`}
                  style={{ '--bg': product.media.bg }}
                >
                  <div className="page-head-frame">
                    <Shot
                      product={product}
                      view={product.media.main}
                      sizes="(min-width: 900px) 18vw, 31vw"
                      alt={product.name}
                      eager
                    />
                  </div>
                  <div className="page-head-cap">
                    <strong>{product.short || product.name}</strong>
                    {price < Infinity && <span>{rupees(price)}</span>}
                  </div>
                </Link>
              )
            })}
          </div>
        </div>
      </header>
      <Shop category={range ? range.id : 'all'} focusSearch={params.has('search')} />
    </>
  )
}
