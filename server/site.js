import { SITE_URL } from '../site.config.js'
import { receiptToken } from './common.js'
import { settings } from './settings.js'

const configured = (settings.SITE_URL || SITE_URL).trim().replace(/\/+$/, '')
let seen = ''

/** The shop's own address, for links in messages and link previews. Set SITE_URL so it never has to be guessed. */
export const siteUrl = () => configured || seen || 'http://localhost'
export const isSiteUrlSet = Boolean(configured)

export function rememberAddress(req, res, next) {
  if (!configured && req.headers.host) seen = `${req.protocol}://${req.headers.host}`
  next()
}

export const isHttps = (req) => req.secure || configured === `https://${req.headers.host}`

export const orderLink = (orderNumber) => `${siteUrl()}/order/${encodeURIComponent(orderNumber)}?token=${receiptToken(settings, orderNumber)}`
