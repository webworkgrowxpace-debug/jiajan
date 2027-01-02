import { HOUSE, RANGES } from '../data/catalog'
import { POLICIES } from '../data/policies'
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
      <nav className="wrap footer-policies" aria-label="Help and policies">
        {POLICIES.map((p) => <Link key={p.path} to={p.path}>{p.name}</Link>)}
      </nav>
      <div className="wrap">
        <a className="footer-credit" href="https://growxpace.com/" target="_blank" rel="noopener">
          Powered by
          <img src="/img/growxpace-mark.svg" alt="" width="28" height="28" loading="lazy" />
          <img src="/img/growxpace.webp" alt="GrowXpace" width="114" height="24" loading="lazy" />
        </a>
      </div>
    </footer>
  )
}
