import { text } from '../common.js'
import { query, value } from '../db.js'
import { stop } from '../http.js'
import { findOrder, isReceiptToken, orderById, orderByReceipt, orderFromRow, orderOut, ownOrders, trackOrder } from '../orders.js'
import { currentUser, requireUser } from '../session.js'

/** ?order=JJ-...&token=...&track=1 gives one order (its customer, the admin, or anyone with the private link); without it, all orders of the signed-in customer. */
export async function getOrders(req) {
  const me = await currentUser(req)
  const isAdmin = me?.role === 'admin'
  const number = text(req.query.order)

  if (!number) {
    if (!me) stop(401, 'Please sign in to view your orders.')
    const own = ownOrders(me)
    const found = await query(`SELECT * FROM orders WHERE ${own.where} ORDER BY id DESC LIMIT 50`, own.params)
    return { orders: found.map((r) => orderOut(orderFromRow(r), isAdmin)) }
  }

  let order = await findOrder('order_number = ?', [number])
  if (!order) stop(404, 'Order not found.')
  const own = me && ownOrders(me)
  const isOwner = Boolean(own && await value(`SELECT 1 FROM orders WHERE id = ? AND ${own.where}`, [order.id, ...own.params]))
  const hasLink = isReceiptToken(order.orderNumber, text(req.query.token))
  if (!isAdmin && !isOwner && !hasLink) stop(403, 'Please sign in to view this order.')

  let tracking = null
  if (req.query.track && order.awbCode) {
    tracking = await trackOrder(order)
    order = await orderById(order.id)
  }
  return {
    order: orderOut(order, isAdmin),
    tracking,
    canAdmin: isAdmin,
    canClaim: Boolean(me && !isAdmin && hasLink && !order.userId && !isOwner),
  }
}

/** Puts a guest order into the signed-in customer's account. */
export async function postOrders(req) {
  if (req.body.action !== 'claim') stop(400, 'Unknown action.')
  const me = await requireUser(req)
  const found = await orderByReceipt(text(req.body.order), text(req.body.token))
  if (!found) stop(403, 'This order link is not valid.')
  await query('UPDATE orders SET user_id = ? WHERE id = ? AND user_id IS NULL', [me.id, found.id])
  const order = await orderById(found.id)
  if (order.userId !== me.id) stop(409, 'This order is already in another account.')
  return { ok: true, order: orderOut(order, me.role === 'admin') }
}
