import { createElement, useEffect, useLayoutEffect, useState } from 'react'

const read = () => ({
  path: window.location.pathname.replace(/\/+$/, '') || '/',
  search: window.location.search,
})

// Where to scroll once the next page has rendered. A link from an email can open straight at "#reviews".
let pending = window.location.hash ? { id: window.location.hash.slice(1) } : null

/** "/account?next=…": go there, then come back to the page the person was on. */
export const signInLink = () => `/account?next=${encodeURIComponent(window.location.pathname + window.location.search + window.location.hash)}`

/** The page to return to after signing in. Only pages of this shop count. */
export function nextPage(search) {
  const next = new URLSearchParams(search).get('next') || ''
  return /^\/(?![/\\])/.test(next) && !next.startsWith('/account') ? next : ''
}

export function navigate(to, { keepScroll = false, replace = false } = {}) {
  const url = new URL(to, window.location.origin)
  // An open bag already has its own history entry; reuse it.
  const method = replace || window.history.state?.overlay ? 'replaceState' : 'pushState'
  if (method === 'pushState') window.history.replaceState({ ...window.history.state, y: window.scrollY }, '')
  window.history[method]({}, '', url)
  pending = url.hash ? { id: url.hash.slice(1) } : { y: keepScroll ? window.scrollY : 0 }
  window.dispatchEvent(new Event('route'))
}

export function useRoute() {
  const [route, setRoute] = useState(read)

  useEffect(() => {
    window.history.scrollRestoration = 'manual'
    const sync = (event) => {
      if (event.type === 'popstate') {
        const next = read()
        // Closing the bag steps back too, but stays on the same page.
        setRoute((current) => {
          if (current.path === next.path && current.search === next.search) return current
          pending = { y: window.history.state?.y || 0 }
          return next
        })
        return
      }
      setRoute(read())
    }
    window.addEventListener('popstate', sync)
    window.addEventListener('route', sync)
    return () => {
      window.removeEventListener('popstate', sync)
      window.removeEventListener('route', sync)
    }
  }, [])

  useLayoutEffect(() => {
    if (!pending) return
    const target = pending.id && document.getElementById(pending.id)
    if (target) target.scrollIntoView({ behavior: 'instant' })
    else window.scrollTo({ top: pending.y || 0, behavior: 'instant' })
    pending = null
  }, [route])

  return route
}

export function Link({ to, onClick, ...props }) {
  return createElement('a', {
    href: to,
    onClick: (event) => {
      onClick?.(event)
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return
      event.preventDefault()
      navigate(to)
    },
    ...props,
  })
}
