import { cut, text, whole } from '../common.js'
import { query, row } from '../db.js'
import { stop } from '../http.js'
import { isoTime, orderByReceipt, orderFromRow, ownOrders } from '../orders.js'
import { currentUser } from '../session.js'

const isSlug = (slug) => /^[a-z0-9-]+$/i.test(slug)

/**
 * The customer's own order with this product. A delivered one unlocks the review; otherwise the newest one on its way.
 * `receipt` is an order opened from a private review link: it counts too, unless it already belongs to someone else.
 */
async function orderForReview(user, slug, receipt) {
  const own = ownOrders(user)
  const [variants, orders] = await Promise.all([
    query('SELECT v.sku FROM product_variants v JOIN products p ON p.id = v.product_id WHERE p.slug = ?', [slug]),
    query(
      `SELECT * FROM orders WHERE ${own.where} AND status <> 'cancelled' AND payment_status IN ('paid', 'cod_confirmed') ORDER BY id DESC LIMIT 200`,
      own.params,
    ),
  ])
  const skus = new Set(variants.map((v) => v.sku))
  const withProduct = [...orders.map(orderFromRow), ...(receipt && (!receipt.userId || receipt.userId === user.id) ? [receipt] : [])]
    .filter((order) => order.items.some((item) => item.slug === slug || skus.has(item.sku)))
  return withProduct.find((order) => order.status === 'delivered')
    || withProduct.find((order) => ['confirmed', 'ready_to_pickup', 'shipped'].includes(order.status))
    || null
}

async function reviewsFor(slug, user, receipt) {
  const [found, order] = await Promise.all([
    query('SELECT * FROM product_reviews WHERE product_slug = ? ORDER BY updated_at DESC, id DESC', [slug]),
    user && orderForReview(user, slug, receipt),
  ])
  const reviews = found.map((r) => ({
    id: r.id,
    productSlug: r.product_slug,
    authorName: r.author_name,
    rating: r.rating,
    title: r.title,
    body: r.body,
    verified: true,
    createdAt: isoTime(r.created_at),
    updatedAt: isoTime(r.updated_at),
    isMine: r.user_id === user?.id,
  }))
  const count = reviews.length
  const existingReview = reviews.find((r) => r.isMine) || null
  const delivered = order?.status === 'delivered'
  return {
    reviews,
    summary: { count, average: count ? Math.round((reviews.reduce((sum, r) => sum + r.rating, 0) / count) * 10) / 10 : 0 },
    eligibility: {
      loggedIn: Boolean(user),
      canReview: delivered || Boolean(existingReview),
      onTheWay: Boolean(order) && !delivered,
      hasReviewed: Boolean(existingReview),
      orderNumber: order?.orderNumber ?? null,
      existingReview,
    },
  }
}

export async function getReviews(req) {
  const slug = text(req.query.product)
  if (!isSlug(slug)) stop(400, 'Valid product slug is required.')
  const [me, receipt] = await Promise.all([currentUser(req), orderByReceipt(text(req.query.order), text(req.query.token))])
  return reviewsFor(slug, me, receipt)
}

export async function postReviews(req) {
  const { body } = req
  const me = await currentUser(req)
  if (!me) stop(401, 'Please sign in to write a review.')
  const slug = text(body.productSlug)
  const rating = whole(body.rating)
  const words = text(body.body)
  if (!isSlug(slug)) stop(400, 'Invalid product.')
  if (rating < 1 || rating > 5) stop(400, 'Please select a star rating between 1 and 5.')
  if (words.length < 5 || words.length > 1000) stop(400, 'Please write a review between 5 and 1000 characters.')

  const receipt = await orderByReceipt(text(body.order), text(body.token))
  const order = await orderForReview(me, slug, receipt)
  const earlier = await row('SELECT order_id, order_number FROM product_reviews WHERE product_slug = ? AND user_id = ?', [slug, me.id])
  if (!earlier && !order) stop(403, 'Only customers who have ordered this product can write a review.')
  if (!earlier && order.status !== 'delivered') stop(403, 'You can write your review as soon as this order is delivered.')
  // Reviewing through the private link also puts that guest order into this account.
  if (receipt && !receipt.userId) {
    await query('UPDATE orders SET user_id = ? WHERE id = ? AND user_id IS NULL', [me.id, receipt.id])
    receipt.userId = me.id
  }
  const proof = order?.status === 'delivered' ? [order.id, order.orderNumber] : [earlier.order_id, earlier.order_number]
  await query(
    `INSERT INTO product_reviews (product_slug, user_id, order_id, order_number, author_name, rating, title, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE order_id = VALUES(order_id), order_number = VALUES(order_number), author_name = VALUES(author_name),
       rating = VALUES(rating), title = VALUES(title), body = VALUES(body), updated_at = CURRENT_TIMESTAMP`,
    [slug, me.id, ...proof, me.full_name.trim() || 'Verified Customer', rating, cut(text(body.title), 140), words],
  )
  return { ok: true, ...(await reviewsFor(slug, me, receipt)) }
}
