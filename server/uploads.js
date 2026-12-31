// Photos the owner uploads in Admin. They live in the database, because Hostinger replaces the website's folder on every update.
// data/uploads only holds copies, so that the database is asked once per photo.

import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { row } from './db.js'

const FOLDER = '/media/uploads/'
const COPIES = fileURLToPath(new URL('../data/uploads/', import.meta.url))

export const uploadUrl = (name) => FOLDER + name
export const uploadName = (url) => (url?.startsWith(FOLDER) ? url.slice(FOLDER.length) : null)

export const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

/** What the file really is, whatever its name says. */
export function imageType(bytes) {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg'
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  return null
}

/** Removes the copies of photos that were deleted from the database. */
export const forgetUploads = (names) => Promise.all(names.map((name) => rm(join(COPIES, name), { force: true }).catch(() => {})))

/** The name changes with every upload, so browsers may keep a photo for good. */
const forever = { maxAge: '1y', immutable: true }

export async function sendUpload(req, res, next) {
  const { name } = req.params
  if (!/^[a-z0-9_-]+\.(jpg|png|webp)$/.test(name)) return next()
  const copy = await new Promise((resolve) => {
    res.sendFile(name, { root: COPIES, ...forever }, (err) => resolve(!err || res.headersSent))
  })
  if (copy) return undefined
  const photo = await row('SELECT mime, data FROM uploads WHERE name = ?', [name])
  if (!photo) return next()
  await mkdir(COPIES, { recursive: true })
    .then(() => writeFile(join(COPIES, name), photo.data))
    .catch((err) => console.error('JiaJan photo copy:', err.message))
  return res.set('Cache-Control', 'public, max-age=31536000, immutable').type(photo.mime).send(photo.data)
}
