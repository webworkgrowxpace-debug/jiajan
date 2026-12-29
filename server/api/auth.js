import crypto from 'node:crypto'
import { isValidPincode, stateFromPin } from '../../src/lib/shipping.js'
import {
  checkPassword, cut, hashPassword, isAdminEmail, isEmail, isMobile, isPhoneAccountEmail, phone10, phoneAccountEmail, sameSecret, stateFor, text, whole,
} from '../common.js'
import { query, row, transaction, value } from '../db.js'
import { Reply, stop } from '../http.js'
import { currentUser, requireUser, signIn, signOut } from '../session.js'
import { settings } from '../settings.js'
import { sendWhatsAppLoginOtp } from '../whatsapp.js'

const userById = (id) => row('SELECT * FROM users WHERE id = ?', [id])

async function publicUser(user) {
  const addresses = await query('SELECT * FROM user_addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC', [user.id])
  return {
    id: user.id,
    email: isPhoneAccountEmail(user.email) ? '' : user.email,
    role: user.role,
    fullName: user.full_name,
    phone: user.phone,
    phoneVerified: Boolean(user.phone_verified_at),
    address: user.address || '',
    town: user.town,
    pin: user.pin,
    addresses: addresses.map((a) => ({
      id: a.id,
      label: a.label,
      fullName: a.full_name,
      phone: a.phone,
      address: a.address,
      town: a.town,
      state: a.state || 'Kerala',
      pin: a.pin,
      isDefault: Boolean(a.is_default),
    })),
  }
}

const answerWith = async (id) => ({ user: await publicUser(await userById(id)) })

export async function getAuth(req) {
  const user = await currentUser(req)
  return { user: user && await publicUser(user) }
}

export async function postAuth(req, res) {
  const action = Object.hasOwn(ACTIONS, text(req.body.action)) ? ACTIONS[req.body.action] : null
  return action ? action(req, res) : stop(400, 'Unknown action.')
}

const password = (body, key = 'password') => (typeof body[key] === 'string' ? body[key] : '')

/** The address book starts with the address from the account itself. */
async function firstAddress(user) {
  if (!user.town || !isValidPincode(user.pin) || await value('SELECT 1 FROM user_addresses WHERE user_id = ? LIMIT 1', [user.id])) return
  await query(
    "INSERT INTO user_addresses (user_id, label, full_name, phone, address, town, state, pin, is_default) VALUES (?, 'Home', ?, ?, ?, ?, ?, ?, 1)",
    [user.id, user.full_name || 'Customer', user.phone, user.address || user.town, user.town, stateFromPin(user.pin) || 'Kerala', user.pin],
  )
}

/** Exactly one address is the default, and the account shows it. The account keeps its own name and number: an address can be a friend's. */
async function syncDefaultAddress(userId, run) {
  const [first] = await run('SELECT * FROM user_addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC LIMIT 1', [userId])
  if (first && !first.is_default) await run('UPDATE user_addresses SET is_default = 1 WHERE id = ?', [first.id])
  await run('UPDATE users SET address = ?, town = ?, pin = ? WHERE id = ?', [first?.address ?? '', first?.town ?? '', first?.pin ?? '', userId])
  if (first) await run("UPDATE users SET phone = ? WHERE id = ? AND phone = ''", [first.phone, userId])
}

const ACTIONS = {
  async logout(req, res) {
    await signOut(req, res)
    return { ok: true, user: null }
  },

  async signup(req, res) {
    const { body } = req
    const email = text(body.email).toLowerCase()
    const pass = password(body)
    const fullName = text(body.fullName)
    const phone = phone10(body.phone)
    const town = text(body.town)
    const pin = text(body.pin)
    const address = text(body.address)
    if (!isEmail(email)) stop(400, 'Please enter a valid email address.')
    if (pass.length < 6) stop(400, 'Password must be at least 6 characters.')
    if (fullName.length < 2 || fullName.length > 120) stop(400, 'Please enter your name (up to 120 letters).')
    if (phone && !isMobile(phone)) stop(400, 'Please enter a valid 10-digit mobile number, or leave it empty.')
    if (town.length > 120 || address.length > 500) stop(400, 'One of the details is too long. Please shorten it.')
    if (pin && !isValidPincode(pin)) stop(400, 'PIN code must be 6 digits.')

    const taken = 'An account with this email already exists.'
    if (await value('SELECT 1 FROM users WHERE email = ?', [email])) stop(409, taken)

    // Signing up with ADMIN_EMAIL makes the owner's account, and only the holder of ADMIN_PASSWORD can do that.
    const role = isAdminEmail(settings, email) ? 'admin' : 'customer'
    if (role === 'admin' && !(settings.ADMIN_PASSWORD && sameSecret(settings.ADMIN_PASSWORD, pass))) {
      if (!settings.ADMIN_PASSWORD) console.error('JiaJan: set ADMIN_PASSWORD to make the owner\'s account.')
      stop(403, 'This email is kept for the shop owner.')
    }

    const hash = await hashPassword(pass)
    let id
    try {
      ({ insertId: id } = await query(
        'INSERT INTO users (email, password_hash, role, full_name, phone, address, town, pin) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [email, hash, role, fullName, phone, address, town, pin],
      ))
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') stop(409, taken) // the button was tapped twice
      throw err
    }
    await firstAddress(await userById(id))
    await signIn(req, res, id)
    return new Reply(201, await answerWith(id))
  },

  async login(req, res) {
    const user = await row('SELECT * FROM users WHERE email = ?', [text(req.body.email).toLowerCase()])
    if (!user || !(await checkPassword(password(req.body), user.password_hash))) stop(401, 'Incorrect email or password.')
    await signIn(req, res, user.id)
    return { user: await publicUser(user) }
  },

  async 'send-whatsapp-otp'(req) {
    const phone = phone10(req.body.phone)
    if (!isMobile(phone)) stop(400, 'Please enter a valid 10-digit WhatsApp mobile number.')
    await query('DELETE FROM whatsapp_otps WHERE created_at < NOW() - INTERVAL 1 DAY')

    const age = await value('SELECT TIMESTAMPDIFF(SECOND, MAX(created_at), NOW()) FROM whatsapp_otps WHERE phone = ?', [phone])
    if (age !== null && age < 30) stop(429, `Please wait ${30 - age}s before requesting another OTP.`, { retryAfter: 30 - age })
    if (await value('SELECT COUNT(*) FROM whatsapp_otps WHERE phone = ? AND created_at > NOW() - INTERVAL 1 HOUR', [phone]) >= 5) {
      stop(429, 'Too many OTP requests for this number. Please try again in an hour.')
    }

    const otp = String(crypto.randomInt(1_000_000)).padStart(6, '0')
    const hash = await hashPassword(otp)
    const sent = await sendWhatsAppLoginOtp(settings, phone, otp)
    if (sent.unconfigured) stop(503, 'WhatsApp OTP is not configured yet. Please sign in with Email & Password.', { unconfigured: true })
    if (!sent.ok) stop(502, sent.error || 'Could not send OTP on WhatsApp right now.', { unconfigured: false })
    await query('INSERT INTO whatsapp_otps (phone, otp_hash, expires_at) VALUES (?, ?, NOW() + INTERVAL 5 MINUTE)', [phone, hash])

    return {
      ok: true,
      phone,
      isExistingUser: Boolean(await value(
        'SELECT 1 FROM users WHERE (phone = ? AND phone_verified_at IS NOT NULL) OR email = ? LIMIT 1',
        [phone, phoneAccountEmail(phone)],
      )),
      cooldownSeconds: 30,
      expiresInSeconds: 300,
    }
  },

  async 'verify-whatsapp-otp'(req, res) {
    const phone = phone10(req.body.phone)
    const otp = text(req.body.otp).replace(/\D/g, '')
    const typedName = text(req.body.fullName)
    if (!isMobile(phone) || otp.length !== 6) stop(400, 'Enter a valid 10-digit mobile number and 6-digit OTP.')

    const sent = await row('SELECT * FROM whatsapp_otps WHERE phone = ? AND expires_at > NOW() ORDER BY id DESC LIMIT 1', [phone])
    if (!sent) stop(400, 'OTP expired or not found. Please request a new OTP.')
    // The try is counted before the code is compared, so guessing in parallel gives no extra tries.
    const { affectedRows } = await query('UPDATE whatsapp_otps SET attempts = attempts + 1 WHERE id = ? AND attempts < 5', [sent.id])
    if (affectedRows === 0) stop(429, 'Too many incorrect attempts. Please request a new OTP.')
    if (!(await checkPassword(otp, sent.otp_hash))) stop(401, 'Incorrect OTP. Please check WhatsApp and try again.')
    // A code works once, also when it is sent twice at the same moment.
    if ((await query('DELETE FROM whatsapp_otps WHERE id = ?', [sent.id])).affectedRows === 0) stop(400, 'OTP expired or not found. Please request a new OTP.')
    await query('DELETE FROM whatsapp_otps WHERE phone = ?', [phone])

    // The code proves who holds this number. Accounts that only typed it in are never opened with it.
    let user = await row('SELECT * FROM users WHERE phone = ? AND phone_verified_at IS NOT NULL ORDER BY id LIMIT 1', [phone])
    const me = await currentUser(req)
    if (me) {
      // Signed in already: this adds the number to the open account.
      if (user && user.id !== me.id) stop(409, 'This number already has its own account. Sign out, then sign in with WhatsApp to open it.')
      await query('UPDATE users SET phone = ?, phone_verified_at = NOW() WHERE id = ?', [phone, me.id])
      return answerWith(me.id)
    }

    if (!user) {
      const email = phoneAccountEmail(phone)
      const hash = await hashPassword(crypto.randomBytes(24).toString('hex'))
      user = await row('SELECT * FROM users WHERE email = ?', [email])
      if (user) {
        // Made at checkout with this number but never proven. From now on only the holder of the number gets in.
        await query('UPDATE users SET phone = ?, phone_verified_at = NOW(), password_hash = ? WHERE id = ?', [phone, hash, user.id])
        await query('DELETE FROM user_sessions WHERE user_id = ?', [user.id])
      } else {
        const { insertId } = await query(
          "INSERT INTO users (email, password_hash, role, full_name, phone, phone_verified_at) VALUES (?, ?, 'customer', ?, ?, NOW())",
          [email, hash, `JiaJan Customer ${phone.slice(-4)}`, phone],
        )
        user = await userById(insertId)
      }
    }
    if (typedName.length >= 2 && (!user.full_name || user.full_name.startsWith('JiaJan Customer '))) {
      await query('UPDATE users SET full_name = ? WHERE id = ?', [cut(typedName, 120), user.id])
    }
    await signIn(req, res, user.id)
    return answerWith(user.id)
  },

  async 'save-address'(req) {
    const { body } = req
    const { id: userId } = await requireUser(req)
    const label = text(body.label) || 'Home'
    const fullName = text(body.fullName)
    const phone = phone10(body.phone)
    const address = text(body.address)
    const town = text(body.town)
    const pin = text(body.pin)
    const state = stateFor(text(body.state), pin)
    if (fullName.length < 2) stop(400, 'Enter recipient full name.')
    if (label.length > 40 || fullName.length > 120 || address.length > 500 || town.length > 120 || state.length > 80) {
      stop(400, 'One of the details is too long. Please shorten it.')
    }
    if (!isMobile(phone)) stop(400, 'Enter a valid 10-digit mobile number.')
    if (address.length < 5) stop(400, 'Enter house / street address.')
    if (town.length < 2) stop(400, 'Enter town or city.')
    if (!isValidPincode(pin)) stop(400, 'Enter a valid 6-digit PIN code.')

    await transaction(async (run) => {
      const isDefault = body.isDefault ? 1 : 0
      if (isDefault) await run('UPDATE user_addresses SET is_default = 0 WHERE user_id = ?', [userId])
      const fields = [label, fullName, phone, address, town, state, pin]
      if (body.id) {
        await run(
          `UPDATE user_addresses SET label = ?, full_name = ?, phone = ?, address = ?, town = ?, state = ?, pin = ?${isDefault ? ', is_default = 1' : ''} WHERE id = ? AND user_id = ?`,
          [...fields, whole(body.id), userId],
        )
      } else {
        await run(
          'INSERT INTO user_addresses (label, full_name, phone, address, town, state, pin, is_default, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [...fields, isDefault, userId],
        )
      }
      await syncDefaultAddress(userId, run)
    })
    return answerWith(userId)
  },

  async 'delete-address'(req) {
    const { id: userId } = await requireUser(req)
    await transaction(async (run) => {
      await run('DELETE FROM user_addresses WHERE id = ? AND user_id = ?', [whole(req.body.id), userId])
      await syncDefaultAddress(userId, run)
    })
    return answerWith(userId)
  },

  async 'set-default-address'(req) {
    const { id: userId } = await requireUser(req)
    await transaction(async (run) => {
      await run('UPDATE user_addresses SET is_default = (id = ?) WHERE user_id = ?', [whole(req.body.id), userId])
      await syncDefaultAddress(userId, run)
    })
    return answerWith(userId)
  },

  async profile(req) {
    const { body } = req
    const me = await requireUser(req)
    const fullName = text(body.fullName)
    const phone = phone10(body.phone)
    const address = text(body.address)
    const town = text(body.town)
    const pin = text(body.pin)
    if (fullName.length < 2) stop(400, 'Enter your name.')
    if (me.phone_verified_at && phone !== me.phone) stop(400, 'To change your number, please confirm the new one with a WhatsApp code.')
    if (phone && !isMobile(phone)) stop(400, 'Please enter a valid 10-digit mobile number, or leave it empty.')
    if (pin && !isValidPincode(pin)) stop(400, 'Enter a valid 6-digit PIN code.')
    if (fullName.length > 120 || address.length > 500 || town.length > 120) stop(400, 'One of the details is too long. Please shorten it.')
    await query('UPDATE users SET full_name = ?, phone = ?, address = ?, town = ?, pin = ? WHERE id = ?', [fullName, phone, address, town, pin, me.id])
    await firstAddress(await userById(me.id))
    return answerWith(me.id)
  },
}
