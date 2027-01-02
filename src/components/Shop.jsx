import { useEffect, useRef, useState } from 'react'
import { LIP_GROUPS, RANGES, photoFirst } from '../data/catalog'
import { useCatalog } from '../lib/catalogStore'
import { lowest } from '../lib/order'
import { navigate } from '../lib/router'
import { ProductCard } from './ProductCard'
import { SearchIcon } from './Icons'

// Products without a printed price go last in both price orders.
function byPrice(direction) {
  return (a, b) => {
    const pa = lowest(a)
    const pb = lowest(b)
    if (pa === pb) return 0
    if (pa === Infinity) return 1
    if (pb === Infinity) return -1
    return (pa - pb) * direction
  }
}

const SORTS = { featured: () => 0, low: byPrice(1), high: byPrice(-1) }

const searchable = (product) =>
  [product.name, product.type, product.tagline, product.about, ...product.claims, ...product.plants, ...product.details.map((d) => d[1]), RANGES.find((r) => r.id === product.range).name]
    .join(' ')
    .toLowerCase()

// The category lives in the URL. The search text stays while the category changes.
export function Shop({ category, focusSearch }) {
  const { products } = useCatalog()
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('featured')
  const searchRef = useRef(null)
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)

  useEffect(() => {
    if (focusSearch) searchRef.current.focus()
  }, [focusSearch])

  const found = photoFirst(products).filter((product) => words.every((word) => searchable(product).includes(word)))
  const shown = found.filter((product) => category === 'all' || product.range === category).sort(SORTS[sort])
  const elsewhere = found.length - shown.length
  const groups = (category === 'lips' ? LIP_GROUPS : [{ id: 'all', has: () => true }])
    .map((group) => ({ ...group, list: shown.filter(group.has) }))
    .filter((group) => group.list.length > 0)

  return (
    <div className="wrap shop">
      <div className="toolbar">
        <div className="chips" role="group" aria-label="Category">
          {[{ id: 'all', name: 'All' }, ...RANGES].map(({ id, name }) => (
            <button key={id} type="button" className="chip" aria-pressed={category === id} onClick={() => navigate(id === 'all' ? '/shop' : `/shop?c=${id}`, { keepScroll: true })}>
              {name}
            </button>
          ))}
        </div>
        <div className="tools">
          <label className="search">
            <span className="sr-only">Search products</span>
            <SearchIcon />
            <input id="search" ref={searchRef} type="search" placeholder="Try aloe, hibiscus or coffee" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <label className="sort">
            <span className="sr-only">Sort by</span>
            <select value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="featured">Our order</option>
              <option value="low">Price: low to high</option>
              <option value="high">Price: high to low</option>
            </select>
          </label>
        </div>
      </div>

      <p className="meta" role="status">
        {shown.length} {shown.length === 1 ? 'product' : 'products'}
        {words.length > 0 && ` for “${query.trim()}”`}
      </p>

      <div className={groups.length > 1 ? 'shop-groups' : undefined}>
        {groups.map(({ id, name, list }) => (
          <section key={id} className="shop-group" aria-labelledby={name && `group-${id}`}>
            {name && <h2 id={`group-${id}`}>{name}</h2>}
            <ul className="grid">
              {list.map((product) => <ProductCard key={product.slug} product={product} />)}
            </ul>
          </section>
        ))}
      </div>
      {shown.length === 0 && (
        <div className="empty">
          <p>Nothing here matches “{query.trim()}”.</p>
          {elsewhere > 0 ? (
            <button type="button" className="btn btn-line" onClick={() => navigate('/shop', { keepScroll: true })}>Search every range</button>
          ) : (
            <button type="button" className="btn btn-line" onClick={() => setQuery('')}>Clear the search</button>
          )}
        </div>
      )}
    </div>
  )
}
