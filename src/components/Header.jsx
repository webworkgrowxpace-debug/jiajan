import { useEffect, useState } from 'react'
import { useAuth } from '../lib/auth'
import { useBag } from '../lib/bag'
import { Link, navigate } from '../lib/router'
import { BagIcon, SearchIcon, UserIcon } from './Icons'

const LINKS = [
  ['/shop', 'Shop all'],
  ['/shop?c=lips', 'Lips'],
  ['/shop?c=soap', 'Soaps'],
  ['/shop?c=hair', 'Hair'],
  ['/shop?c=bath', 'Face & bath'],
  ['/shop?c=perfume', 'Perfume'],
  ['/shop?c=home', 'Home care'],
]

// On the shop page the search box is already there, so put the cursor in it.
function search(event) {
  event.preventDefault()
  const box = document.getElementById('search')
  if (!box) return navigate('/shop?search=1')
  box.scrollIntoView({ block: 'center', behavior: 'instant' })
  box.focus()
}

// The header lies on the satin at the top of a page, and turns white once the page moves.
function useOver(path) {
  const [top, setTop] = useState(true)
  useEffect(() => {
    const look = () => setTop(window.scrollY < 12)
    look()
    window.addEventListener('scroll', look, { passive: true })
    return () => window.removeEventListener('scroll', look)
  }, [path])
  return top && (path === '/' || path === '/shop')
}

export function Header({ path, search: query, onBag }) {
  const { count } = useBag()
  const { user, isAdmin } = useAuth()
  const over = useOver(path)
  const category = new URLSearchParams(query).get('c')
  const here = path === '/shop' && category ? `${path}?c=${category}` : path
  return (
    <header className={over ? 'header is-over' : 'header'}>
      <div className="wrap header-row">
        <Link className="brand" to="/" aria-label="JiaJan home">
          <img src={`/img/brand/logo-${over ? 'white' : 'gold'}-96.webp`} width="48" height="48" alt="" />
          <span>JiaJan</span>
        </Link>
        <nav className="header-nav" aria-label="Main">
          {LINKS.map(([to, label]) => (
            <Link key={to} to={to} aria-current={here === to ? 'page' : undefined}>{label}</Link>
          ))}
        </nav>
        <div className="header-actions">
          {isAdmin && (
            <Link className="header-admin-pill" to="/admin" aria-current={path === '/admin' ? 'page' : undefined}>Admin</Link>
          )}
          <a className="icon-btn" href="/shop?search=1" onClick={search} aria-label="Search products">
            <SearchIcon />
          </a>
          <Link className="icon-btn" to="/account" aria-label={user ? `Account (${user.fullName || user.email})` : 'Sign in or create account'}>
            <UserIcon />
            {user && <span className="dot-online" aria-hidden="true" />}
          </Link>
          <button type="button" data-bag className="icon-btn" onClick={onBag} aria-label={`Open bag, ${count} ${count === 1 ? 'item' : 'items'}`}>
            <BagIcon />
            {count > 0 && <span className="badge" key={count}>{count}</span>}
          </button>
        </div>
      </div>
    </header>
  )
}
