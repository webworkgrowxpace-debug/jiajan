import compression from 'compression'
import express from 'express'
import { adminBody, getAdmin, onlyAdmin, postAdmin } from './api/admin.js'
import { getAuth, postAuth } from './api/auth.js'
import { postCheckout } from './api/checkout.js'
import { getOrders, postOrders } from './api/orders.js'
import { getReviews, postReviews } from './api/reviews.js'
import { getProducts, postShippingRate } from './api/shop.js'
import { razorpayWebhook, whatsappHandshake, whatsappWebhook } from './api/webhooks.js'
import { Reply } from './http.js'
import { files, page } from './pages.js'
import { rememberAddress } from './site.js'
import { sendUpload } from './uploads.js'

/** A page of the API returns its answer, or stops early with a Reply. */
const answer = (work) => async (req, res) => {
  const result = await work(req, res)
  if (result instanceof Reply) throw result
  res.json(result)
}

const wrongMethod = () => { throw new Reply(405, { error: 'Method not allowed' }) }

const body = [
  express.json({ limit: '100kb' }),
  (req, res, next) => {
    if (typeof req.body !== 'object' || req.body === null) req.body = {}
    next()
  },
]

/** `sorry` is what people read when something unexpected breaks on that page. */
function route(api, path, { get, post, before = [], bodyParser = body, sorry }) {
  const one = api.route(path)
  const failed = (err, req, res, next) => {
    if (!(err instanceof Reply) && !err.expose) console.error(`JiaJan ${req.method} ${req.baseUrl}:`, err)
    next(err instanceof Reply || err.expose ? err : new Reply(500, { error: sorry }))
  }
  one.all(...before, (req, res, next) => next())
  if (get) one.get(answer(get))
  if (post) one.post(...[bodyParser].flat(), answer(post))
  one.all(wrongMethod)
  api.use(path, failed)
}

const api = express.Router()
api.use((req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})

route(api, '/products', { get: getProducts, sorry: 'Could not load catalog' })
route(api, '/shipping-rate', { post: postShippingRate, sorry: 'Could not calculate the delivery fee just now. Please try again in a minute.' })
route(api, '/auth', { get: getAuth, post: postAuth, sorry: 'Something went wrong. Please try again in a minute.' })
route(api, '/checkout', { post: postCheckout, sorry: 'Something went wrong while placing the order. Please try again. If money was taken, message JiaJan on WhatsApp.' })
route(api, '/orders', { get: getOrders, post: postOrders, sorry: 'Could not load orders just now. Please try again in a minute.' })
route(api, '/reviews', { get: getReviews, post: postReviews, sorry: 'Could not load or save reviews just now. Please try again in a minute.' })
route(api, '/admin', { get: getAdmin, post: postAdmin, before: [onlyAdmin], bodyParser: adminBody, sorry: 'Admin operation failed. Please try again in a minute.' })

const raw = express.raw({ type: () => true, limit: '1mb' })
api.post('/razorpay-webhook', raw, answer(razorpayWebhook))
api.route('/whatsapp-webhook').get(whatsappHandshake).post(raw, answer(whatsappWebhook))

api.use(() => { throw new Reply(404, { error: 'Not found' }) })

// eslint-disable-next-line no-unused-vars -- Express knows an error handler by its four arguments
api.use((err, req, res, next) => {
  if (res.headersSent) return res.destroy()
  if (err instanceof Reply) return res.status(err.status).set(err.headers).json(err.body)
  if (err.expose) return res.status(err.status).json({ error: err.status === 413 ? 'This file is too large.' : 'The request could not be read.' })
  console.error(`JiaJan ${req.method} ${req.originalUrl.split('?')[0]}:`, err)
  return res.status(500).json({ error: 'Something went wrong. Please try again in a minute.' })
})

export const app = express()
app.disable('x-powered-by')
app.set('trust proxy', true)
app.use(rememberAddress, compression(), (req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff')
  next()
})
app.use('/api', api)
app.get('/media/uploads/:name', sendUpload)
app.use(files)
app.get('/{*path}', page)
app.use((req, res) => res.status(405).type('text/plain').send('Method not allowed'))

// eslint-disable-next-line no-unused-vars -- see above
app.use((err, req, res, next) => {
  if (res.headersSent) return res.destroy()
  const badAddress = err.status >= 400 && err.status < 500
  if (!badAddress) console.error(`JiaJan ${req.path}:`, err)
  return res.status(badAddress ? err.status : 500).type('text/plain').send(badAddress ? 'This address could not be read.' : 'Something went wrong. Please try again in a minute.')
})
