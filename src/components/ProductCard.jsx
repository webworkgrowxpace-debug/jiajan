import { lowest, rupees } from '../lib/order'
import { Link } from '../lib/router'
import { AddControl, Price } from './Controls'
import { Shot } from './Media'

export function ProductCard({ product, sizes = '(min-width: 1100px) 270px, (min-width: 700px) 31vw, 46vw' }) {
  const [variant] = product.variants
  const many = product.variants.length > 1
  const to = `/product/${product.slug}`
  const second = product.media.views.find((v) => v.id !== product.media.main)
  const from = lowest(product)

  return (
    <li className="card" data-product>
      <Link to={to} className="card-photo" tabIndex={-1} aria-hidden="true" style={{ '--bg': product.media.bg }}>
        <Shot product={product} view={product.media.main} alt="" sizes={sizes} />
        {second && <Shot product={product} view={second.id} alt="" sizes={sizes} className="card-second" />}
      </Link>
      <div className="card-body">
        <h3><Link to={to}>{product.short && product.kind !== 'perfume' ? product.short : product.name}</Link></h3>
        <p className="meta">{product.type}, {many ? `${product.variants.length} choices` : variant.weight}</p>
        <p className="price">
          {many && from !== Infinity && product.variants.some((v) => v.price !== from) ? `From ${rupees(from)}` : <Price product={product} variant={variant} />}
        </p>
        {many ? <Link to={to} className="btn btn-add">Choose one</Link> : <AddControl product={product} variant={variant} />}
      </div>
    </li>
  )
}
