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

/** Hostinger gives the settings as environment variables; on a PC they come from .env. An empty one counts as not set. */
function loadSettings() {
  const out = readDotEnv(ENV_FILE)
  for (const [key, value] of Object.entries(process.env)) {
    if (value?.trim()) out[key] = value.trim()
  }
  return out
}

export const settings = loadSettings()
