import crypto from 'node:crypto'
import { sha256 } from './common.js'
import { query, row } from './db.js'
import { stop } from './http.js'
import { isHttps } from './site.js'

const COOKIE = 'jiajan_auth'
const DAYS = 365 // signed in until the person signs out

const cookieOptions = (req) => ({ path: '/', httpOnly: true, sameSite: 'lax', secure: isHttps(req) })

function readToken(req) {
  const found = (req.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`))
  const token = found?.slice(COOKIE.length + 1) || ''
  return /^[0-9a-f]{64}$/.test(token) ? token : ''
}

/** The signed-in person's row from the users table, or null. */
export async function currentUser(req) {
  const token = readToken(req)
  if (!token) return null
  return row(
    'SELECT u.* FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP()',
    [sha256(token)],
  )
}

export const requireUser = async (req) => (await currentUser(req)) || stop(401, 'Please sign in first.')

export async function signIn(req, res, userId) {
  if (Math.random() < 0.01) await query('DELETE FROM user_sessions WHERE expires_at < UTC_TIMESTAMP()')
  const token = crypto.randomBytes(32).toString('hex')
  await query(`INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES (?, ?, UTC_TIMESTAMP() + INTERVAL ${DAYS} DAY)`, [sha256(token), userId])
  res.cookie(COOKIE, token, { ...cookieOptions(req), maxAge: DAYS * 86400_000 })
}

export async function signOut(req, res) {
  const token = readToken(req)
  if (token) await query('DELETE FROM user_sessions WHERE token_hash = ?', [sha256(token)])
  res.clearCookie(COOKIE, cookieOptions(req))
}
