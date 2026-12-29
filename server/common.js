// Small helpers that the live server and the local test server share.

import crypto from 'node:crypto'
import { promisify } from 'node:util'
import { stateFromPin } from '../src/lib/shipping.js'

/** Text typed by a person. Lists and objects never count as text. */
export const text = (value) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '')

export const whole = (value) => {
  const n = Math.trunc(Number(value))
  return Number.isSafeInteger(n) ? n : 0
}

/** Cuts between letters, so that an emoji or a Malayalam letter is never split in half. */
export const cut = (value, max) => Array.from(String(value ?? '')).slice(0, max).join('')

export const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')

export const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })

/** Lets only so many jobs run at the same moment; the others wait for their turn. */
export function limit(max) {
  let running = 0
  const waiting = []
  return async (work) => {
    if (running >= max) await new Promise((resolve) => { waiting.push(resolve) })
    else running += 1
    try {
      return await work()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running -= 1
    }
  }
}

// ---------------------------------------------------------------- secrets

export const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex')
export const hmac = (secret, value) => crypto.createHmac('sha256', secret).update(value).digest('hex')

/** Compares two secrets in the same time whether they match or not. */
export function sameSecret(a, b) {
  const left = Buffer.from(String(a))
  const right = Buffer.from(String(b))
  return left.length === right.length && crypto.timingSafeEqual(left, right)
}

const scrypt = promisify(crypto.scrypt)
// Hashing is slow on purpose. Two at a time leaves the rest of the machine free for the shop.
const hashing = limit(2)

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  return `${salt}:${(await hashing(() => scrypt(password, salt, 64))).toString('hex')}`
}

export async function checkPassword(password, stored) {
  const [salt, key] = String(stored || '').split(':')
  if (!salt || !key) return false
  return sameSecret(key, (await hashing(() => scrypt(password, salt, 64))).toString('hex'))
}

/** The secret part of the private link to one order. */
export function receiptToken(env, orderNumber) {
  const secret = env.RAZORPAY_KEY_SECRET || env.DB_PASS || env.WHATSAPP_VERIFY_TOKEN || 'jiajan_receipt_secret'
  return hmac(secret, `receipt:${orderNumber}`).slice(0, 24)
}

// ---------------------------------------------------------------- people and places

/** The 10 digits of an Indian mobile number, without +91 or a leading 0. */
export function phone10(raw) {
  const d = String(raw ?? '').replace(/\D/g, '')
  if (d.length === 12 && d.startsWith('91')) return d.slice(2)
  return d.length === 11 && d.startsWith('0') ? d.slice(1) : d
}

export const isMobile = (phone) => /^[6-9]\d{9}$/.test(phone)

export const isEmail = (email) => email.length <= 190
  && /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]*[a-z0-9])$/i.test(email)

/** The hidden email of an account that was made with a mobile number only. */
export const phoneAccountEmail = (phone) => `wa_${phone}@phone.jiajan.in`
export const isPhoneAccountEmail = (email) => String(email).toLowerCase().endsWith('@phone.jiajan.in')

export const isAdminEmail = (env, email) => Boolean(env.ADMIN_EMAIL) && email === env.ADMIN_EMAIL.trim().toLowerCase()

/** "Kerala" is only the form's starting value; a PIN from elsewhere knows better. */
export const stateFor = (state, pin) => (state && state !== 'Kerala' ? state : stateFromPin(pin) || state || 'Kerala')

/** A moment as Indian clock time: "2026-12-29 16:05". */
export const indianTime = (when = Date.now()) => new Date(new Date(when).getTime() + 5.5 * 3600_000).toISOString().slice(0, 16).replace('T', ' ')

/** JJ-20261223-7KQ2MX: about a billion numbers a day, without look-alikes such as 0/O and 1/I. */
export function newOrderNumber() {
  const letters = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
  const tail = Array.from({ length: 6 }, () => letters[crypto.randomInt(letters.length)]).join('')
  return `JJ-${indianTime().slice(0, 10).replace(/-/g, '')}-${tail}`
}
