import { HOUSE, RANGES } from '../data/catalog'
import { whatsappLink } from '../lib/order'
import { Link } from '../lib/router'

export function Footer() {
  return (
    <footer className="footer">
      <div className="wrap footer-grid">
        <div>
          <strong>{HOUSE.brand}</strong>
          <address>{HOUSE.addressLines.map((line) => <span key={line}>{line}</span>)}</address>
        </div>
        <nav aria-label="Product ranges">
          {RANGES.map((range) => <Link key={range.id} to={`/shop?c=${range.id}`}>{range.name}</Link>)}
        </nav>
        <div>
          <a href={whatsappLink(`Hello ${HOUSE.brand}, I have a question.`)} target="_blank" rel="noreferrer">WhatsApp {HOUSE.phoneDisplay}</a>
          <a href={`tel:${HOUSE.phoneHref}`}>Call {HOUSE.phoneDisplay}</a>
        </div>
      </div>
    </footer>
  )
}
