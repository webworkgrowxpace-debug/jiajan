/** An answer that ends the request at once, from however deep in the code. */
export class Reply extends Error {
  constructor(status, body, headers = {}) {
    super(body.error || `HTTP ${status}`)
    this.status = status
    this.body = body
    this.headers = headers
  }
}

export const stop = (status, error, more = {}) => { throw new Reply(status, { error, ...more }) }
