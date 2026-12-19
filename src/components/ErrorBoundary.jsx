import { Component } from 'react'
import { HOUSE } from '../data/catalog'

// If a page breaks, the shopper still gets a way to order.
export class ErrorBoundary extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="wrap empty">
        <h1>This page did not load</h1>
        <p>Open the shop again, or order by phone: <a href={`tel:${HOUSE.phoneHref}`}>{HOUSE.phoneDisplay}</a>.</p>
        <a className="btn btn-primary" href="/shop">Open the shop</a>
      </div>
    )
  }
}
