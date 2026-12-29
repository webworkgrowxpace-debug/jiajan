import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ENV_FILE = fileURLToPath(new URL('../.env', import.meta.url))

/** Reads a .env file exactly as written, because passwords may contain $ and #. */
function readDotEnv(path) {
  if (!existsSync(path)) return {}
  const out = {}
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim()
    const at = trimmed.indexOf('=')
    if (at < 1 || trimmed.startsWith('#')) continue
    const value = trimmed.slice(at + 1).trim()
    out[trimmed.slice(0, at).trim()] = /^(["']).*\1$/.test(value) && value.length > 1 ? value.slice(1, -1) : value
  }
  return out
}

const decode = (text) => { try { return decodeURIComponent(text) } catch { return text } }

/** Hostinger's "Add to app" button gives the database as mysql://user:password@host:port/name. The password may hold any sign. */
export function databaseFromUrl(url) {
  const [, user, password = '', host, port = '3306', name] = url.match(/^(?:mysql|mariadb):\/\/([^:@/]+)(?::(.*))?@([^@/:]+)(?::(\d+))?\/([^/?#@]+)(?:\?[^@]*)?$/) ?? []
  if (!user) return null
  return { DB_USER: decode(user), DB_PASS: decode(password), DB_HOST: host, DB_PORT: port, DB_NAME: decode(name) }
}

/** Hostinger gives the settings as environment variables; on a PC they come from .env. An empty one counts as not set. */
function loadSettings() {
  const out = readDotEnv(ENV_FILE)
  for (const [key, value] of Object.entries(process.env)) {
    if (value?.trim()) out[key] = value.trim()
  }
  // It wins over DB_NAME, DB_USER and DB_PASS, because Hostinger fills it in itself.
  if (out.DATABASE_URL) {
    const database = databaseFromUrl(out.DATABASE_URL)
    if (database) Object.assign(out, database)
    else console.error('JiaJan: DATABASE_URL is not a MySQL address, so it is not used.')
  }
  return out
}

export const settings = loadSettings()
