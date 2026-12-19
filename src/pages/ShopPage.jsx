import { PRODUCTS, RANGES, bySlug, hasPhoto, inRange } from '../data/catalog'
import { Cutout } from '../components/Media'
import { Shop } from '../components/Shop'

const ALL = ['laundry-liquid', 'magic-hair-oil', 'strawberry-shower-gel', 'classic-red', 'coffee-honey'].map(bySlug)

// Links shared before the range grew used ?c=tint.
const OLD = new Map([['tint', 'lips']])

export function ShopPage({ search }) {
  const params = new URLSearchParams(search)
  const wanted = params.get('c')
  const range = RANGES.find((r) => r.id === (OLD.get(wanted) || wanted))

  return (
    <>
      <header className="page-head satin" data-over style={{ '--c': range ? range.cloth : '#5E3523' }}>
        <div className="wrap">
          <div>
            <h1>{range ? range.name : 'Everything we make'}</h1>
            <p className="lede">{range ? range.text : `${PRODUCTS.length} products, handmade at home in Perumbavoor`}.</p>
          </div>
          <div className="page-head-pics" aria-hidden="true">
            {(range ? inRange(range.id).filter(hasPhoto).slice(0, 5) : ALL).map((product) => <Cutout key={product.slug} product={product} eager />)}
          </div>
        </div>
      </header>
      <Shop category={range ? range.id : 'all'} focusSearch={params.has('search')} />
    </>
  )
}
