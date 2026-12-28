// One way to talk to the server. When the shop is crowded or the connection drops for a moment,
// it waits a little and tries again by itself before showing an error.

const wait = (ms) => new Promise((resolve) => { window.setTimeout(resolve, ms) })
const CROWDED = new Set([429, 502, 503, 504, 508])

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message)
    this.status = status
    this.data = data || {}
  }
}

/**
 * Only retry requests that are safe to repeat: reading, or an order that carries a requestId.
 * A 502 that carries our own message is a real answer (for example "the courier is down"), so it is shown at once.
 */
export async function api(url, { body, retries = 3, signal, onWait } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    let res = null
    let data = null
    try {
      res = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        credentials: 'same-origin',
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      })
      data = await res.json().catch(() => null)
    } catch (err) {
      if (err.name === 'AbortError') throw err
    }
    if (res?.ok && data) return data

    const ownAnswer = Boolean(data?.error || data?.message)
    const tryAgain = !res || (CROWDED.has(res.status) && (res.status === 503 ? !data?.unconfigured : !ownAnswer)) || (res.ok && !data)
    if (!tryAgain || attempt >= retries) {
      const fallback = res
        ? 'The shop is very busy right now. Please try again in a minute.'
        : 'No connection. Please check your internet and try again.'
      throw new ApiError(data?.error || data?.message || fallback, res?.status || 0, data)
    }
    onWait?.(attempt + 1)
    // 1.5 s, 3 s, 6 s, then 8 s, each a bit different per person so that everybody does not return at the same moment.
    await wait(Math.min(1500 * 2 ** attempt, 8000) * (0.75 + Math.random() * 0.6))
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  }
}

const REQUEST_KEY = 'jiajan_order_try'

/** The same order gets the same id until it goes through, so a second tap or a retry never orders twice. */
export function orderTryId(fingerprint) {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(REQUEST_KEY))
    if (saved?.fingerprint === fingerprint) return saved.id
  } catch {
    // Nothing saved yet.
  }
  const id = window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
  try {
    window.sessionStorage.setItem(REQUEST_KEY, JSON.stringify({ fingerprint, id }))
  } catch {
    // Private mode: a retry inside this request still uses the same id.
  }
  return id
}

export function forgetOrderTry() {
  try {
    window.sessionStorage.removeItem(REQUEST_KEY)
  } catch {
    // Private mode
  }
}
