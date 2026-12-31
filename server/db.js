import mysql from 'mysql2/promise'
import { sleep } from './common.js'
import { Reply } from './http.js'
import { settings } from './settings.js'

let pool = null
let ready = null

function openPool() {
  const { DB_HOST = '127.0.0.1', DB_PORT = 3306, DB_NAME, DB_USER, DB_PASS = '' } = settings
  if (!DB_NAME || !DB_USER) throw new Reply(500, { error: 'Database is not configured on the server.' })
  const made = mysql.createPool({
    // On Hostinger "localhost" can turn into ::1, which its database refuses.
    host: DB_HOST === 'localhost' ? '127.0.0.1' : DB_HOST,
    port: Number(DB_PORT),
    user: DB_USER,
    password: DB_PASS,
    database: DB_NAME,
    charset: 'utf8mb4_unicode_ci',
    connectTimeout: 8000,
    connectionLimit: 10,
    maxIdle: 3,
    idleTimeout: 30_000,
    dateStrings: true,
    jsonStrings: true,
  })
  made.on('connection', (connection) => {
    connection.query("SET time_zone = '+05:30'", (err) => { if (err) connection.destroy() })
  })
  return made
}

const LOST = new Set(['PROTOCOL_CONNECTION_LOST', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'])
const FULL = new Set(['ER_CON_COUNT_ERROR', 'ER_TOO_MANY_USER_CONNECTIONS', 'ER_USER_LIMIT_REACHED'])

async function open() {
  pool ??= openPool()
  const started = Date.now()
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await pool.getConnection()
    } catch (err) {
      if (!LOST.has(err.code) && !FULL.has(err.code)) throw err
      if (attempt >= 4 || Date.now() - started > 8000) {
        console.error('JiaJan database:', err.message)
        throw new Reply(503, { error: 'The shop is very busy right now. Please try again in a few seconds.', busy: true }, { 'Retry-After': '3' })
      }
      await sleep(150 + Math.random() * 300)
    }
  }
}

async function connect() {
  ready ??= upgradeTables().then(newPerfumePhotos).catch((err) => { ready = null; throw err })
  await ready
  return open()
}

const run = async (connection, sql, params) => (await connection.execute(sql, params))[0]

/** Rows for a SELECT, or { affectedRows, insertId } for a change. */
export async function query(sql, params = []) {
  for (let attempt = 1; ; attempt += 1) {
    const connection = await connect()
    try {
      return await run(connection, sql, params)
    } catch (err) {
      if (LOST.has(err.code)) connection.destroy()
      // Reading again is always safe. A change might have gone through, so it is never repeated.
      if (attempt >= 3 || !LOST.has(err.code) || !/^\s*SELECT/i.test(sql)) throw err
    } finally {
      connection.release()
    }
  }
}

export const row = async (sql, params) => (await query(sql, params))[0] ?? null
export const value = async (sql, params) => Object.values((await row(sql, params)) ?? {})[0] ?? null

/** All changes inside happen together or not at all. */
export async function transaction(work) {
  const connection = await connect()
  try {
    await connection.beginTransaction()
    const result = await work((sql, params = []) => run(connection, sql, params))
    await connection.commit()
    return result
  } catch (err) {
    await connection.rollback().catch(() => connection.destroy())
    throw err
  } finally {
    connection.release()
  }
}

async function lockOn(connection, name, waitSeconds, work) {
  const [[{ got }]] = await connection.query("SELECT GET_LOCK(CONCAT(LEFT(DATABASE(), 24), '.', ?), ?) AS got", [name, waitSeconds])
  if (Number(got) !== 1) return false
  try {
    await work()
    return true
  } finally {
    await connection.query("SELECT RELEASE_LOCK(CONCAT(LEFT(DATABASE(), 24), '.', ?))", [name]).catch(() => connection.destroy())
  }
}

/** Runs the work while nobody else, not even an older copy of this server, does the same. False when the wait was too long. */
export async function withLock(name, waitSeconds, work) {
  const connection = await connect()
  try {
    return await lockOn(connection, name, waitSeconds, work)
  } finally {
    connection.release()
  }
}

export const closeDatabase = () => pool?.end()

/** Adds the newer columns and tables to a database that was imported from an older schema.sql. */
async function upgradeTables() {
  const connection = await open()
  try {
    const upToDate = () => connection.query('SELECT u.phone_verified_at, o.tracked_at, r.fee_json, f.mime, c.otp_hash, a.attempt_key, w.sent FROM users u, orders o, courier_rates r, uploads f, email_otps c, login_attempts a, whatsapp_usage w LIMIT 0')
    try {
      await upToDate()
      return
    } catch (err) {
      if (err.code !== 'ER_NO_SUCH_TABLE' && err.code !== 'ER_BAD_FIELD_ERROR') throw err
    }
    await lockOn(connection, 'upgrade', 60, async () => {
      const has = async (table, column) => {
        const [found] = await connection.query('SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?', [table, column])
        return found.length > 0
      }
      if (!(await has('users', 'phone_verified_at'))) {
        await connection.query('ALTER TABLE users ADD COLUMN phone_verified_at DATETIME DEFAULT NULL')
      }
      if (!(await has('orders', 'tracked_at'))) {
        await connection.query(
          `ALTER TABLE orders
             ADD COLUMN request_id VARCHAR(64) DEFAULT NULL,
             ADD COLUMN confirmation_sent_at DATETIME DEFAULT NULL,
             ADD COLUMN tracked_at DATETIME DEFAULT NULL,
             ADD UNIQUE KEY uniq_orders_request (request_id),
             ADD INDEX idx_orders_phone (phone),
             ADD INDEX idx_orders_unsent (confirmation_sent_at, updated_at)`,
        )
        // Orders from before the upgrade already got their messages.
        await connection.query('UPDATE orders SET confirmation_sent_at = created_at, updated_at = updated_at WHERE confirmation_sent_at IS NULL')
      }
      await connection.query(
        `CREATE TABLE IF NOT EXISTS courier_rates (
           rate_key CHAR(64) PRIMARY KEY,
           fee_json TEXT NOT NULL,
           fetched_at DATETIME NOT NULL
         ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      )
      await connection.query(
        `CREATE TABLE IF NOT EXISTS email_otps (
           id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
           email VARCHAR(190) NOT NULL,
           otp_hash VARCHAR(255) NOT NULL,
           attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
           expires_at DATETIME NOT NULL,
           created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
           INDEX idx_otp_email_created (email, created_at)
         ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      )
      await connection.query(
        `CREATE TABLE IF NOT EXISTS login_attempts (
           id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
           attempt_key CHAR(64) NOT NULL,
           created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
           INDEX idx_attempts_key_created (attempt_key, created_at)
         ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      )
      await connection.query(
        `CREATE TABLE IF NOT EXISTS whatsapp_usage (
           month CHAR(7) PRIMARY KEY,
           sent INT UNSIGNED NOT NULL DEFAULT 0
         ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      )
      await connection.query(
        `CREATE TABLE IF NOT EXISTS uploads (
           name VARCHAR(160) PRIMARY KEY,
           mime VARCHAR(40) NOT NULL,
           data MEDIUMBLOB NOT NULL,
           created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
         ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      )
    })
    await upToDate()
  } finally {
    connection.release()
  }
}

/**
 * Three perfumes were first sold with a picture of their label. This gives them their jar photos, once:
 * a product that no longer has the label picture (changed in admin, or deleted) is left alone.
 */
async function newPerfumePhotos() {
  const connection = await open()
  try {
    for (const slug of ['strawberry-perfume', 'white-oud-perfume', 'midnight-brew-perfume']) {
      const file = (view, size) => `/media/products/${slug}/jiajan-${slug}-${view}-${size}.webp`
      const find = async () => (await connection.query(
        `SELECT m.product_id AS id, m.is_main FROM product_media m JOIN products p ON p.id = m.product_id
         WHERE p.slug = ? AND m.view_id = 'front' AND m.url_960 = ?`, [slug, file('front', 960)]))[0][0]
      if (!(await find())) continue
      await lockOn(connection, 'upgrade', 60, async () => {
        const old = await find()
        if (!old) return
        await connection.beginTransaction()
        try {
          const views = [['lid', 'Lid', 0], ['open', 'Open jar', 0], ['stack', 'Jars together', old.is_main]]
          for (const [i, [view, label, main]] of views.entries()) {
            await connection.query(
              'INSERT IGNORE INTO product_media (product_id, view_id, label, url_960, url_480, is_main, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)',
              [old.id, view, label, file(view, 960), file(view, 480), main, i + 1],
            )
          }
          await connection.query("DELETE FROM product_media WHERE product_id = ? AND view_id = 'front'", [old.id])
          await connection.query("UPDATE product_media SET sort_order = 4 WHERE product_id = ? AND view_id = 'label'", [old.id])
          await connection.commit()
        } catch (err) {
          await connection.rollback()
          throw err
        }
      })
    }
  } catch (err) {
    console.error('New perfume photos were not added:', err.message) // the shop still opens with the old ones
  } finally {
    connection.release()
  }
}

/** Lists are kept as JSON text. */
export function fromJson(stored, otherwise = []) {
  if (typeof stored !== 'string') return stored ?? otherwise
  try {
    return JSON.parse(stored) ?? otherwise
  } catch {
    return otherwise
  }
}
