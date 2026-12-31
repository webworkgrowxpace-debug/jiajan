// Limits against guessing and against using up paid messages: password tries, codes per person, WhatsApp messages per month.

import { indianTime, sha256 } from './common.js'
import { query, row, value } from './db.js'
import { stop } from './http.js'
import { settings } from './settings.js'
import { setMessageCounter } from './whatsapp.js'

/**
 * Hostinger's web server adds the real address at the end of X-Forwarded-For.
 * Whatever a visitor writes there stays in front of it and is not used.
 */
const isInside = (ip) => !ip || /^(::1$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|f[cd]|fe80)/i.test(ip)
export function visitorIp(req) {
  const chain = [...String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean), req.socket.remoteAddress]
    .map((ip) => String(ip || '').replace(/^::ffff:/i, '')) // IPv4 written as IPv6
  while (chain.length > 1 && isInside(chain.at(-1))) chain.pop()
  return chain.at(-1) || ''
}

// Once an hour is enough, and keeps many visitors at the same moment from waiting for each other.
let cleanedAt = 0
async function forgetOld() {
  if (Date.now() - cleanedAt < 3600_000) return
  cleanedAt = Date.now()
  await query('DELETE FROM login_attempts WHERE created_at < NOW() - INTERVAL 1 DAY')
}

const note = async (key) => (await query('INSERT INTO login_attempts (attempt_key) VALUES (?)', [key])).insertId

const WRONG_PASSWORDS = 8 // per email and visitor, in 15 minutes
export async function passwordTries(req, email) {
  const key = sha256(`login|${email}|${visitorIp(req)}`)
  await forgetOld()
  const id = await note(key) // counted before the password is looked at, so guesses sent together count too
  const before = await value('SELECT COUNT(*) FROM login_attempts WHERE attempt_key = ? AND id < ? AND created_at > NOW() - INTERVAL 15 MINUTE', [key, id])
  if (before >= WRONG_PASSWORDS) {
    await query('DELETE FROM login_attempts WHERE id = ?', [id])
    stop(429, 'Too many wrong tries. Please wait 15 minutes and try again.')
  }
  return { right: () => query('DELETE FROM login_attempts WHERE attempt_key = ?', [key]) }
}

export const RESEND_SECONDS = 60
const PER_HOUR = 3
const PER_DAY = 6
const PER_HOUR_VISITOR = 20

/**
 * Takes one place for a code to this number or email. Every request is noted first and looks only at the ones
 * before it, so requests sent together cannot slip past. Returns how to give the place back when sending fails.
 */
export async function takeCodePlace(req, to, name) {
  await forgetOld()
  const keys = [sha256(`code|${to}`), sha256(`code-from|${visitorIp(req)}`)]
  const ids = []
  for (const key of keys) ids.push(await note(key))
  const giveBack = () => query('DELETE FROM login_attempts WHERE id IN (?, ?)', ids)

  const before = (i) => row(
    `SELECT COUNT(*) AS today, COALESCE(SUM(created_at > NOW() - INTERVAL 1 HOUR), 0) AS lately, TIMESTAMPDIFF(SECOND, MAX(created_at), NOW()) AS age
     FROM login_attempts WHERE attempt_key = ? AND id < ?`,
    [keys[i], ids[i]],
  )
  const [person, visitor] = [await before(0), await before(1)]
  const refuse = async (message, extra) => {
    await giveBack()
    stop(429, message, extra)
  }
  const wait = person.age === null ? 0 : RESEND_SECONDS - Number(person.age)
  if (wait > 0) await refuse(`Please wait ${wait}s before requesting another OTP.`, { retryAfter: wait })
  if (Number(person.today) >= PER_DAY) await refuse(`OTP limit for this ${name} reached today. Please try again tomorrow.`)
  if (Number(person.lately) >= PER_HOUR || Number(visitor.lately) >= PER_HOUR_VISITOR) await refuse('Too many OTP requests. Please try again in an hour.')
  return giveBack
}

// ---------------------------------------------------------------- WhatsApp messages per month

const month = () => indianTime().slice(0, 7)
const monthlyLimit = () => (/^\d+$/.test(settings.WHATSAPP_MONTHLY_LIMIT || '') ? Number(settings.WHATSAPP_MONTHLY_LIMIT) : 1000)

export const whatsAppUsage = async () => ({
  sent: Number(await value('SELECT sent FROM whatsapp_usage WHERE month = ?', [month()])) || 0,
  limit: monthlyLimit(),
})

setMessageCounter({
  // One step in the database, so messages sent together cannot pass the limit.
  async take() {
    await query('INSERT IGNORE INTO whatsapp_usage (month, sent) VALUES (?, 0)', [month()])
    return (await query('UPDATE whatsapp_usage SET sent = sent + 1 WHERE month = ? AND sent < ?', [month(), monthlyLimit()])).affectedRows === 1
  },
  giveBack: () => query('UPDATE whatsapp_usage SET sent = sent - 1 WHERE month = ? AND sent > 0', [month()]),
})
