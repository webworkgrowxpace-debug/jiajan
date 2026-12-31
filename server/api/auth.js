import crypto from 'node:crypto'
import { isValidPincode, stateFromPin } from '../../src/lib/shipping.js'
import {
  checkPassword, cut, hashPassword, isAdminEmail, isEmail, isMobile, isPhoneAccountEmail, phone10, phoneAccountEmail, sameSecret, stateFor, text, whole,
} from '../common.js'
import { query, row, transaction, value } from '../db.js'
import { Reply, stop } from '../http.js'
import { isEmailConfigured, sendSignupCode } from '../mailer.js'
import { RESEND_SECONDS, passwordTries, takeCodePlace } from '../limits.js'
import { currentUser, requireUser, signIn, signOut } from '../session.js'
import { settings } from '../settings.js'
import { canSendWhatsApp, sendWhatsAppLoginOtp } from '../whatsapp.js'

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
  return { user: user && await publicUser(user), otp: codeWays() }
}

/** Where a new customer can get the code. Without a mailbox or WhatsApp in the settings nobody could get one there. */
const codeWays = () => ({ email: isEmailConfigured(settings), phone: canSendWhatsApp(settings) })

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

/** Exactly one address is the default, and the account shows it. The account keeps its own name and number: an address can be a friend's, and the account's number can open it. */
async function syncDefaultAddress(userId, run) {
  const [first] = await run('SELECT * FROM user_addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC LIMIT 1', [userId])
  if (first && !first.is_default) await run('UPDATE user_addresses SET is_default = 1 WHERE id = ?', [first.id])
  await run('UPDATE users SET address = ?, town = ?, pin = ? WHERE id = ?', [first?.address ?? '', first?.town ?? '', first?.pin ?? '', userId])
}

const WHATSAPP = { table: 'whatsapp_otps', column: 'phone', name: 'number', minutes: 5, where: 'WhatsApp' }
const EMAIL = { table: 'email_otps', column: 'email', name: 'email', minutes: 10, where: 'your email' }

/** Sends a new 6-digit code to a number or an email, and keeps it only when it was sent. */
async function sendCode(req, { table, column, name, minutes }, to, send) {
  await query(`DELETE FROM ${table} WHERE created_at < NOW() - INTERVAL 1 DAY`)
  const giveBack = await takeCodePlace(req, to, name)
  const otp = String(crypto.randomInt(1_000_000)).padStart(6, '0')
  const hash = await hashPassword(otp)
  const sent = await send(otp)
  if (!sent.ok) await giveBack()
  else await query(`INSERT INTO ${table} (${column}, otp_hash, expires_at) VALUES (?, ?, NOW() + INTERVAL ${minutes} MINUTE)`, [to, hash])
  return sent
}

/** Goes on only with the right code. It works once. */
async function checkCode({ table, column, where }, to, otp) {
  const sent = await row(`SELECT * FROM ${table} WHERE ${column} = ? AND expires_at > NOW() ORDER BY id DESC LIMIT 1`, [to])
  if (!sent) stop(400, 'OTP expired or not found. Please request a new OTP.')
  // The try is counted before the code is compared, so guessing in parallel gives no extra tries.
  const { affectedRows } = await query(`UPDATE ${table} SET attempts = attempts + 1 WHERE id = ? AND attempts < 5`, [sent.id])
  if (affectedRows === 0) stop(429, 'Too many incorrect attempts. Please request a new OTP.')
  if (!(await checkPassword(otp, sent.otp_hash))) stop(401, `Incorrect OTP. Please check ${where} and try again.`)
  // A code works once, also when it is sent twice at the same moment.
  if ((await query(`DELETE FROM ${table} WHERE id = ?`, [sent.id])).affectedRows === 0) stop(400, 'OTP expired or not found. Please request a new OTP.')
  await query(`DELETE FROM ${table} WHERE ${column} = ?`, [to])
}

/** An account made only by a WhatsApp code, with nothing saved in it. */
async function isEmptyPhoneAccount(user) {
  return isPhoneAccountEmail(user.email) && !(await value(
    'SELECT 1 FROM orders WHERE user_id = ? UNION ALL SELECT 1 FROM user_addresses WHERE user_id = ? UNION ALL SELECT 1 FROM product_reviews WHERE user_id = ? LIMIT 1',
    [user.id, user.id, user.id],
  ))
}

/** The account a WhatsApp code opens: the one that proved this number, else the oldest one registered with it. */
async function accountFor(phone) {
  const all = await query('SELECT * FROM users WHERE phone = ? OR email = ? ORDER BY id', [phone, phoneAccountEmail(phone)])
  const proven = all.find((u) => u.phone_verified_at && u.phone === phone)
  const typed = all.filter((u) => !u.phone_verified_at)
  const registered = typed.find((u) => u.role !== 'admin') ?? typed[0]
  if (!proven) return registered ?? all[0] ?? null
  // Before, the code made a second, empty account next to the registered one. Then the registered one opens.
  return registered && registered.id < proven.id && await isEmptyPhoneAccount(proven) ? registered : proven
}

/** The first sign-in with ADMIN_EMAIL and ADMIN_PASSWORD makes the owner's account. After that its own password counts. */
async function firstOwner(email, pass) {
  const secret = settings.ADMIN_PASSWORD || ''
  // The example passwords are public, so they never open the owner's account.
  if (!isAdminEmail(settings, email) || secret.length < 6 || /^(admin123$|change_me|choose-a-long)/i.test(secret) || !sameSecret(secret, pass)) return null
  try {
    await query("INSERT INTO users (email, password_hash, role, full_name) VALUES (?, ?, 'admin', 'JiaJan Admin')", [email, await hashPassword(secret)])
  } catch (err) {
    if (err.code !== 'ER_DUP_ENTRY') throw err // the button was tapped twice
  }
  return row('SELECT * FROM users WHERE email = ?', [email])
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

    if (isAdminEmail(settings, email)) stop(403, 'This email is kept for the shop owner. Please sign in instead.')
    const taken = 'An account with this email already exists.'
    if (await value('SELECT 1 FROM users WHERE email = ?', [email])) stop(409, taken)

    // The customer chooses where the code goes: to the email or to the WhatsApp number.
    const can = codeWays()
    const by = ['email', 'phone'].find((way) => way === body.verifyBy && can[way]) ?? (can.email ? 'email' : can.phone ? 'phone' : null)
    if (by === 'phone' && !phone) stop(400, 'Please enter your WhatsApp number. The OTP goes there.')

    // An account made only with the WhatsApp code of this number gets the email and password below, once the code proves it is the same person.
    const holder = phone ? await row('SELECT * FROM users WHERE phone = ? AND phone_verified_at IS NOT NULL ORDER BY id LIMIT 1', [phone]) : null
    const phoneOnly = Boolean(holder) && isPhoneAccountEmail(holder.email)
    if (holder && !(phoneOnly && by === 'phone')) {
      stop(409, phoneOnly && can.phone
        ? 'This mobile number already has an account. Choose WhatsApp OTP to add your email to it, or leave the number empty.'
        : 'This mobile number already has an account. Please sign in, or leave the number empty.')
    }

    let phoneProven = by === 'phone'
    if (by) {
      const [way, to] = by === 'phone' ? [WHATSAPP, phone] : [EMAIL, email]
      const code = text(body.code).replace(/\D/g, '')
      if (!code) {
        const sent = await sendCode(req, way, to, (otp) => (by === 'phone' ? sendWhatsAppLoginOtp(settings, phone, otp) : sendSignupCode(settings, email, otp, EMAIL.minutes)))
        if (!sent.ok) {
          console.error('JiaJan sign-up code:', sent.error)
          if (by === 'email') stop(502, `We could not send the OTP to this email. Please check it${can.phone ? ', or choose WhatsApp' : ' and try again'}.`)
          if (can.email) stop(502, 'We could not send the OTP to this WhatsApp number. Please check it, or choose email.')
        }
        if (sent.ok) return new Reply(202, { needsCode: true, by, to, cooldownSeconds: RESEND_SECONDS, expiresInSeconds: way.minutes * 60 })
        // WhatsApp is down and there is no mailbox: nobody is turned away, but the number stays unproven.
        phoneProven = false
      } else {
        await checkCode(way, to, code)
      }
    }

    const hash = await hashPassword(pass)
    // Until now this person used only the number: that account goes on with the email and password, so its orders and addresses stay.
    const mine = phoneProven ? holder ?? await row('SELECT * FROM users WHERE email = ? AND phone_verified_at IS NULL', [phoneAccountEmail(phone)]) : null
    let id = mine?.id
    try {
      if (mine) {
        const home = mine.town ? [mine.address, mine.town, mine.pin] : [address, town, pin]
        await query(
          'UPDATE users SET email = ?, password_hash = ?, full_name = ?, phone = ?, phone_verified_at = NOW(), address = ?, town = ?, pin = ? WHERE id = ?',
          [email, hash, fullName, phone, ...home, id],
        )
        await query('DELETE FROM user_sessions WHERE user_id = ?', [id])
      } else {
        ({ insertId: id } = await query(
          `INSERT INTO users (email, password_hash, role, full_name, phone, phone_verified_at, address, town, pin) VALUES (?, ?, 'customer', ?, ?, ${phoneProven ? 'NOW()' : 'NULL'}, ?, ?, ?)`,
          [email, hash, fullName, phone, address, town, pin],
        ))
      }
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') stop(409, taken) // the button was tapped twice
      throw err
    }
    await firstAddress(await userById(id))
    await signIn(req, res, id)
    return new Reply(201, await answerWith(id))
  },

  async login(req, res) {
    const email = text(req.body.email).toLowerCase()
    const pass = password(req.body)
    const tries = await passwordTries(req, email)
    let user = await row('SELECT * FROM users WHERE email = ?', [email])
    if (user ? !(await checkPassword(pass, user.password_hash)) : !(user = await firstOwner(email, pass))) stop(401, 'Incorrect email or password.')
    await tries.right()
    await signIn(req, res, user.id)
    return { user: await publicUser(user) }
  },

  async 'send-whatsapp-otp'(req) {
    const phone = phone10(req.body.phone)
    if (!isMobile(phone)) stop(400, 'Please enter a valid 10-digit WhatsApp mobile number.')
    const sent = await sendCode(req, WHATSAPP, phone, (otp) => sendWhatsAppLoginOtp(settings, phone, otp))
    if (sent.unconfigured) stop(503, 'WhatsApp OTP is not configured yet. Please sign in with Email & Password.', { unconfigured: true })
    if (sent.limitReached) stop(503, 'WhatsApp OTP is not available right now. Please sign in with email.')
    if (!sent.ok) stop(502, sent.error || 'Could not send OTP on WhatsApp right now.', { unconfigured: false })

    return {
      ok: true,
      phone,
      isExistingUser: Boolean(await accountFor(phone)),
      cooldownSeconds: RESEND_SECONDS,
      expiresInSeconds: WHATSAPP.minutes * 60,
    }
  },

  async 'verify-whatsapp-otp'(req, res) {
    const phone = phone10(req.body.phone)
    const otp = text(req.body.otp).replace(/\D/g, '')
    const typedName = text(req.body.fullName)
    if (!isMobile(phone) || otp.length !== 6) stop(400, 'Enter a valid 10-digit mobile number and 6-digit OTP.')

    await checkCode(WHATSAPP, phone, otp)

    const me = await currentUser(req)
    if (me) {
      // Signed in already: this adds the number to the open account.
      const other = await row('SELECT * FROM users WHERE phone = ? AND phone_verified_at IS NOT NULL AND id <> ? ORDER BY id LIMIT 1', [phone, me.id])
      if (other) {
        if (!(await isEmptyPhoneAccount(other))) stop(409, 'This number already has its own account. Sign out, then sign in with WhatsApp to open it.')
        await query("UPDATE users SET phone = '', phone_verified_at = NULL WHERE id = ?", [other.id])
      }
      await query('UPDATE users SET phone = ?, phone_verified_at = NOW() WHERE id = ?', [phone, me.id])
      return answerWith(me.id)
    }

    let user = await accountFor(phone)
    if (user?.role === 'admin' && !user.phone_verified_at) stop(403, "This number is on the shop owner's account. Please sign in with email and password, then confirm this number there once.")
    // Registered with email: it opens, but its number stays unproven. So whoever typed in a stranger's number never gets that person's guest orders.
    if (!user || (isPhoneAccountEmail(user.email) && !(user.phone_verified_at && user.phone === phone))) {
      const hash = await hashPassword(crypto.randomBytes(24).toString('hex'))
      if (user) {
        // Made at checkout with this number but never proven. From now on only the holder of the number gets in.
        await query('UPDATE users SET phone = ?, phone_verified_at = NOW(), password_hash = ? WHERE id = ?', [phone, hash, user.id])
        await query('DELETE FROM user_sessions WHERE user_id = ?', [user.id])
      } else {
        const { insertId } = await query(
          "INSERT INTO users (email, password_hash, role, full_name, phone, phone_verified_at) VALUES (?, ?, 'customer', ?, ?, NOW())",
          [phoneAccountEmail(phone), hash, `JiaJan Customer ${phone.slice(-4)}`, phone],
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
    if (phone !== me.phone && (me.phone_verified_at || (phone && canSendWhatsApp(settings)))) stop(400, 'To change your number, please confirm the new one with a WhatsApp code.')
    if (phone && !isMobile(phone)) stop(400, 'Please enter a valid 10-digit mobile number, or leave it empty.')
    if (pin && !isValidPincode(pin)) stop(400, 'Enter a valid 6-digit PIN code.')
    if (fullName.length > 120 || address.length > 500 || town.length > 120) stop(400, 'One of the details is too long. Please shorten it.')
    await query('UPDATE users SET full_name = ?, phone = ?, address = ?, town = ?, pin = ? WHERE id = ?', [fullName, phone, address, town, pin, me.id])
    await firstAddress(await userById(me.id))
    return answerWith(me.id)
  },
}
