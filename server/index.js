// The live shop: website and API in one program. Start it with `npm start` after `npm run build`.

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from './app.js'
import { closeDatabase } from './db.js'
import { catchUp, finishJobs } from './orders.js'
import { DIST } from './pages.js'
import { settings } from './settings.js'
import { isSiteUrlSet } from './site.js'

const missing = [
  !existsSync(join(DIST, 'index.html')) && 'The website is not built yet. Run: npm run build',
  !(settings.DB_NAME && settings.DB_USER) && 'The database is not set (DATABASE_URL, or DB_NAME, DB_USER and DB_PASS), so nobody can order.',
  !isSiteUrlSet && 'SITE_URL is not set. Set it to the live address, for example https://example.com.',
].filter(Boolean)
for (const line of missing) console.warn(`JiaJan: ${line}`)

const port = process.env.PORT || 3000
const server = app.listen(port, (err) => {
  if (err) throw err
  console.log(`JiaJan runs on port ${port}`)
})
server.keepAliveTimeout = 120_000

// Messages that could not be sent and parcels on their way.
if (settings.DB_NAME) setInterval(() => catchUp({ now: true }), 60_000).unref()

let stopping = false
function stopServer() {
  if (stopping) return
  stopping = true
  // Orders that are being placed right now and their messages may finish first.
  server.close(async () => {
    await finishJobs()
    await closeDatabase()
    process.exit(0)
  })
  server.closeIdleConnections()
  setTimeout(() => process.exit(0), 10_000).unref()
}
process.on('SIGTERM', stopServer)
process.on('SIGINT', stopServer)
