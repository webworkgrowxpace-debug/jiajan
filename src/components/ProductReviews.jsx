import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { Link, signInLink } from '../lib/router'

function Stars({ value, size = 16 }) {
  const rounded = Math.round(Number(value) || 0)
  return (
    <span className="review-stars" aria-label={`${value} out of 5 stars`} style={{ '--star-size': `${size}px` }}>
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} className={n <= rounded ? 'is-filled' : ''} aria-hidden="true">★</span>
      ))}
    </span>
  )
}

export function ProductReviews({ product, onSummary }) {
  const { user } = useAuth()
  const [reviews, setReviews] = useState([])
  const [summary, setSummary] = useState({ count: 0, average: 0 })
  const [eligibility, setEligibility] = useState({ loggedIn: false, canReview: false, hasReviewed: false, orderNumber: null, existingReview: null })
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(false)
  const [rating, setRating] = useState(5)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)

  // A private review link carries the order, so somebody who ordered as a guest can review too.
  const linkParams = new URLSearchParams(window.location.search)
  const linkOrder = linkParams.get('order') || ''
  const linkToken = linkParams.get('token') || ''

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ product: product.slug })
      if (linkOrder && linkToken) {
        qs.set('order', linkOrder)
        qs.set('token', linkToken)
      }
      const data = await api(`/api/reviews.php?${qs}`)
      const nextSummary = data.summary || { count: 0, average: 0 }
      setReviews(data.reviews || [])
      setSummary(nextSummary)
      onSummary?.(nextSummary)
      const elig = data.eligibility || { loggedIn: false, canReview: false, hasReviewed: false, orderNumber: null, existingReview: null }
      setEligibility(elig)
      if (elig.existingReview) {
        setRating(elig.existingReview.rating)
        setTitle(elig.existingReview.title || '')
        setBody(elig.existingReview.body || '')
      } else {
        setRating(5)
        setTitle('')
        setBody('')
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [product.slug, onSummary, linkOrder, linkToken])

  useEffect(() => { load() }, [load, user?.id])

  const submit = async (e) => {
    e.preventDefault()
    setError(null)
    setNotice(null)
    if (body.trim().length < 5) {
      setError('Please write at least a short sentence about your experience.')
      return
    }
    setBusy(true)
    try {
      const data = await api('/api/reviews.php', {
        body: { productSlug: product.slug, rating, title: title.trim(), body: body.trim(), order: linkOrder, token: linkToken },
      })
      setReviews(data.reviews || [])
      const nextSummary = data.summary || { count: 0, average: 0 }
      setSummary(nextSummary)
      onSummary?.(nextSummary)
      setEligibility(data.eligibility || eligibility)
      setEditing(false)
      setNotice(eligibility.hasReviewed ? 'Your verified review has been updated.' : 'Thank you! Your verified review is now live.')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const showForm = eligibility.canReview && (!eligibility.hasReviewed || editing)

  return (
    <section className="reviews-section wrap" id="reviews" aria-labelledby="reviews-title">
      <div className="reviews-head">
        <div>
          <p className="reviews-eyebrow">Verified Buyer Reviews</p>
          <h2 id="reviews-title">What customers say</h2>
        </div>
        <div className="reviews-score">
          {summary.count > 0 ? (
            <>
              <strong className="reviews-avg">{summary.average.toFixed(1)}</strong>
              <div>
                <Stars value={summary.average} size={18} />
                <p className="meta">{summary.count} verified {summary.count === 1 ? 'review' : 'reviews'}</p>
              </div>
            </>
          ) : (
            <p className="meta">No reviews yet · Verified buyers only</p>
          )}
        </div>
      </div>

      <div className="reviews-layout">
        <div className="reviews-composer">
          {!eligibility.loggedIn ? (
            <div className="review-gate">
              <h3>Have you tried {product.name}?</h3>
              <p className="meta">{linkOrder && linkToken
                ? 'Sign in or create an account to post your review. This order will be saved in your account.'
                : 'Only customers who have ordered this product can leave a review. Sign in with the account you placed your order from.'}</p>
              <Link className="btn btn-line" to={signInLink()}>Sign in to review</Link>
            </div>
          ) : !eligibility.canReview && eligibility.onTheWay ? (
            <div className="review-gate">
              <h3>Your order is on its way</h3>
              <p className="meta">You can write your review here as soon as order <strong>#{eligibility.orderNumber}</strong> is delivered.</p>
            </div>
          ) : !eligibility.canReview ? (
            <div className="review-gate">
              <h3>Verified buyers only</h3>
              <p className="meta">Only customers who have ordered <strong>{product.name}</strong> from this account can write a review. The review box opens here once an order with this item is delivered. Ordered as a guest? Open the review link we sent you.</p>
            </div>
          ) : showForm ? (
            <form className="review-form" onSubmit={submit}>
              <div className="review-form-top">
                <h3>{eligibility.hasReviewed ? 'Update your review' : 'Write a review'}</h3>
                {eligibility.orderNumber && <span className="verified-pill">✓ Verified order #{eligibility.orderNumber}</span>}
              </div>

              <div className="star-picker" role="radiogroup" aria-label="Your rating">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={rating === n}
                    aria-label={`${n} ${n === 1 ? 'star' : 'stars'}`}
                    className={n <= rating ? 'is-on' : ''}
                    onClick={() => setRating(n)}
                  >
                    ★
                  </button>
                ))}
                <span className="meta">{rating} / 5</span>
              </div>

              <label className="field">
                Headline (optional)
                <input
                  type="text"
                  maxLength={140}
                  placeholder="e.g. Gentle lather and fresh natural scent"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>

              <label className="field">
                Your review
                <textarea
                  rows={4}
                  required
                  minLength={5}
                  maxLength={1000}
                  placeholder={`Share how ${product.name} worked for you…`}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              </label>

              {error && <p className="form-error" role="alert">{error}</p>}
              {notice && <p className="form-ok" role="status">{notice}</p>}

              <div className="actions">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Saving…' : eligibility.hasReviewed ? 'Save changes' : 'Post verified review'}
                </button>
                {editing && (
                  <button type="button" className="btn btn-line" onClick={() => setEditing(false)}>Cancel</button>
                )}
              </div>
            </form>
          ) : (
            <div className="review-gate">
              <div className="review-form-top">
                <h3>You reviewed this product</h3>
                <span className="verified-pill">✓ Verified buyer</span>
              </div>
              {notice && <p className="form-ok" role="status">{notice}</p>}
              <p className="meta">Thank you for sharing your honest feedback on {product.name}.</p>
              <button type="button" className="btn btn-line" onClick={() => { setNotice(null); setEditing(true) }}>Edit your review</button>
            </div>
          )}
        </div>

        <div className="reviews-list-wrap">
          {loading ? (
            <p className="meta">Loading verified reviews…</p>
          ) : error && !showForm ? (
            <p className="form-error" role="alert">{error}</p>
          ) : reviews.length === 0 ? (
            <div className="reviews-empty">
              <p>Be the first verified buyer to review <strong>{product.name}</strong>.</p>
              <p className="meta">Every review on JiaJan comes from a real customer order.</p>
            </div>
          ) : (
            <ul className="reviews-list">
              {reviews.map((rev) => (
                <li key={rev.id} className={`review-card ${rev.isMine ? 'is-mine' : ''}`}>
                  <div className="review-card-top">
                    <Stars value={rev.rating} size={16} />
                    <span className="verified-pill">✓ Verified Buyer</span>
                  </div>
                  {rev.title && <h3>{rev.title}</h3>}
                  <p className="review-body">{rev.body}</p>
                  <p className="review-meta">
                    <strong>{rev.authorName}</strong>
                    <span>·</span>
                    <time dateTime={rev.createdAt}>
                      {new Date(rev.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </time>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  )
}
