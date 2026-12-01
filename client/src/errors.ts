/** Error normalization, noise filtering and scrubbing shared by the client. Internal module. */

/** A normalized error, ready to send. */
export interface ErrorInfo {
  /** Error class name, e.g. `"TypeError"`. */
  type?: string
  /** Error message (PII-scrubbed, max 1024 chars). */
  message: string
  /** Stack trace (PII-scrubbed, max 16 KB). */
  stack?: string
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s)

/** Turns anything that can be thrown or rejected into an {@link ErrorInfo}. */
export function normalizeError(e: unknown): ErrorInfo {
  if (e instanceof Error || (e && typeof e === 'object' && 'message' in e && 'stack' in e)) {
    const err = e as Error
    let type = err.name || err.constructor?.name
    let message = String(err.message ?? '')
    // error.cause chains: keep the root message visible in the stack.
    let stack = err.stack ? String(err.stack) : undefined
    const cause = (err as { cause?: unknown }).cause
    if (cause instanceof Error && stack) stack += '\nCaused by: ' + (cause.stack || cause.message)
    return { type: type && type !== 'Object' ? clip(scrub(type), 64) : undefined, message: clip(scrub(message), 1024), stack: stack && clip(scrub(stack), 16384) }
  }
  let message: string
  if (typeof e === 'string') message = e
  else {
    try {
      message = JSON.stringify(e) ?? String(e)
    } catch {
      message = String(e)
    }
  }
  return { message: clip(scrub(message), 1024) }
}

/**
 * Errors that are never actionable: cross-origin "Script error.", ResizeObserver warnings, objects rejected
 * by third-party scripts, in-app browser/translator injections. The server keeps its own copy of this list.
 */
const NOISE = /^(uncaught )?(script error\.?$|resizeobserver loop|non-error promise rejection captured|.*\b(top\.GLOBALS|__gCrWeb|instantSearchSDKJSBridgeClearHighlight|webkit\.messageHandlers|zaloJSV2|ceCurrentVideo|ucbrowser)\b)/i
const EXTENSION = /(chrome|moz|safari|safari-web|ms-browser)-extension:\/\/|webkit-masked-url:\/\//
const FRAME = /(^\s*at |@|\.(m?js|ts|tsx|jsx)\b|:\d+:\d+)/

/** Whether the error is noise, or was thrown inside a browser extension (top stack frame). */
export function isNoise(e: ErrorInfo, ignore: Array<string | RegExp> = []): boolean {
  if (!e.message || NOISE.test(e.message)) return true
  for (const p of ignore) if (typeof p === 'string' ? e.message.includes(p) : p.test(e.message)) return true
  const top = e.stack?.split('\n').find((l) => FRAME.test(l))
  return !!top && EXTENSION.test(top)
}

/** Removes the obvious PII and secrets that end up in error messages and URLs. */
export function scrub(s: string): string {
  return s
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[jwt]')
    .replace(/([?&#](?:token|access_token|code|key|secret|password|auth|session|sig)[^=&#\s]*=)[^&#\s)]+/gi, '$1[redacted]')
}
