/**
 * Tiny, cookieless analytics and error tracking client (~3.5 KB gzipped). Framework agnostic and SSR safe:
 * every function is a no-op when there is no `window`.
 *
 * Runs in regular websites and in desktop app renderers (Electron, Tauri, Capacitor): pages loaded
 * from `file:` or a custom `app://` scheme report clean routes instead of install paths, and hash
 * routers (`#/settings`) are tracked as real pages.
 *
 * @example Quick start (singleton)
 * ```ts
 * import { init, track } from 'minalytics'
 *
 * init({ endpoint: 'https://stats.example.com', site: 'blog' }) // pageviews are tracked automatically
 * track('signup', { plan: 'pro' })
 * ```
 *
 * @example Typed events
 * ```ts
 * import { createAnalytics } from 'minalytics'
 *
 * type Events = {
 *   signup: { plan: 'free' | 'pro' } // props required
 *   newsletter: { source?: string }   // props optional
 *   logout: void                      // no props
 * }
 * export const analytics = createAnalytics<Events>({ endpoint: '...', site: 'blog' })
 * analytics.track('signup', { plan: 'pro' }) // ✅
 * analytics.track('signin')                  // ❌ type error: unknown event
 * ```
 *
 * @example Errors and user feedback
 * ```ts
 * const analytics = createAnalytics({ endpoint: '...', site: 'app' }) // uncaught errors are reported automatically
 * try { risky() } catch (e) { analytics.captureError(e, { step: 'checkout' }) }
 * analytics.openFeedback() // lazy-loads a self-contained "Report a problem" dialog with an optional screenshot
 * ```
 *
 * @module
 */

import { normalizeError, isNoise, scrub, type ErrorInfo } from './errors'
export type { ErrorInfo } from './errors'

/** A single property value. `null`/`undefined` values are dropped. */
export type PropValue = string | number | boolean | null | undefined

/** Flat key/value properties attached to a custom event. Keep them short: they are stored as-is. */
export type Props = Record<string, PropValue>

/**
 * Map of event name → props shape. Use `void` for events without props.
 * Pass it as a generic to {@link createAnalytics} to get autocompletion and type checking for {@link Analytics.track}.
 */
export type EventMap = { [name: string]: Props | void | undefined }

/** Default, untyped event map: any event name, optional props. */
export type AnyEvents = Record<string, Props | undefined>

/** Resolves the rest-args of `track()`: props are optional when the shape allows `undefined`/`void` or has no required keys. */
export type TrackArgs<P> = undefined extends P
  ? [props?: Exclude<P, void>]
  : {} extends P
    ? [props?: P]
    : [props: P]

/** Options for {@link createAnalytics} / {@link init}. */
export interface AnalyticsOptions {
  /**
   * Base URL of your analytics server, e.g. `https://stats.example.com`.
   * Events are sent to `${endpoint}/e`.
   */
  endpoint: string
  /** Site key that groups data on the dashboard, e.g. `"blog"`. Must be allowed by the server's `SITES` (if set). */
  site: string
  /**
   * Automatically track the initial pageview and client-side navigations
   * (`history.pushState`, `popstate`). Works with React Router, Solid Router, Astro view transitions, etc.
   * @default true
   */
  autoPageviews?: boolean
  /**
   * Track clicks on elements with this attribute as custom events.
   * `<button data-track="signup" data-track-plan="pro">` sends event `signup` with `{ plan: "pro" }`.
   * Set `false` to disable.
   * @default "data-track"
   */
  clickAttribute?: string | false
  /**
   * Don't send anything from development hosts: `localhost`, `127.0.0.1`, `[::1]`, `*.local`, and `file:` pages
   * outside Electron. A packaged Electron app (loaded from `file:`) and custom app schemes (`app://`, `tauri://`)
   * count as production; an Electron app in dev mode (served from `localhost`) is ignored like any dev server.
   * @default true
   */
  ignoreLocalhost?: boolean
  /**
   * Master switch. `false` sends nothing at all (events still reach `debug` logging).
   * Use it for an "anonymous usage statistics" setting in a desktop app, or to gate on your own build flags.
   * @default true
   */
  enabled?: boolean
  /**
   * App or release version, e.g. `"1.4.0"` (max 32 chars). Shown as "App versions" on the dashboard, so you can see
   * which releases are in use. Most useful for desktop apps; in Electron pass `app.getVersion()` from the preload
   * script, or inject your `package.json` version at build time.
   */
  version?: string
  /**
   * Treat hash routes (`#/settings`, `#!/settings`) as pages. Plain anchors like `#pricing` are never tracked.
   * The route replaces the path when the page itself is `/`, otherwise it is appended: `/docs#/intro`.
   * Hash routing is the norm in desktop apps loaded from `file:`.
   * @default true
   */
  hashRoutes?: boolean
  /**
   * Don't send anything when the browser has Do Not Track / Global Privacy Control enabled.
   * @default false
   */
  respectDnt?: boolean
  /**
   * Hook to rewrite or drop events before sending. Return `false` to drop.
   * Useful to strip IDs from paths: `p => ({ ...p, path: p.path.replace(/\/\d+/g, '/:id') })`.
   */
  beforeSend?: (payload: Payload) => Payload | false
  /** Log events to the console instead of being silent. @default false */
  debug?: boolean
  /**
   * Error tracking. `true` (default) reports uncaught errors and unhandled promise rejections;
   * `false` turns that off ({@link Analytics.captureError} still works). Pass an object to tune it.
   * Errors follow the same switches as events: nothing is sent from dev hosts, when disabled, or from ignored browsers.
   * @default true
   */
  errors?: boolean | ErrorOptions
  /**
   * Optional id of the signed-in user (your own id, not an email), attached to errors and feedback reports only,
   * never to pageviews or events. Change it later with {@link Analytics.setUser}.
   */
  user?: string
  /** Defaults for {@link Analytics.openFeedback}, e.g. `{ contactEmail: 'me@example.com', lang: 'pl' }`. */
  feedback?: FeedbackOptions
  /** @internal Loads the feedback dialog module. The script-tag build loads it from the server. */
  loadFeedback?: () => Promise<typeof import('./feedback.js')>
}

/** Options for error tracking, see {@link AnalyticsOptions.errors}. */
export interface ErrorOptions {
  /** Listen to `window` `error` and `unhandledrejection`. @default true */
  global?: boolean
  /** Also report `console.error(...)` calls that include an `Error` object. Noisy in many apps. @default false */
  console?: boolean
  /** Extra message patterns to drop (substring or RegExp), on top of the built-in noise filter. */
  ignore?: Array<string | RegExp>
  /** Rewrite or drop an error before it's sent. Return `false` to drop. */
  beforeSendError?: (error: ErrorInfo & { extra?: Props }) => (ErrorInfo & { extra?: Props }) | false
  /** Max reports per page load (all errors together), to survive error loops. @default 25 */
  maxPerPage?: number
}

/** Texts of the feedback dialog. Missing keys fall back to the built-in English or Polish texts. */
export interface FeedbackTexts {
  title: string
  intro: string
  messageLabel: string
  messagePlaceholder: string
  emailLabel: string
  screenshot: string
  screenshotLoading: string
  screenshotFailed: string
  technical: string
  contact: string
  cancel: string
  send: string
  sending: string
  sent: string
  sentText: string
  failed: string
  close: string
}

/** Options for {@link Analytics.openFeedback}. */
export interface FeedbackOptions {
  /** UI language. `"auto"` picks Polish for `pl*` browsers, English otherwise. @default "auto" */
  lang?: 'auto' | 'en' | 'pl'
  /** Override any text of the dialog. */
  texts?: Partial<FeedbackTexts>
  /** Shown as "Or email us at …" in the dialog. */
  contactEmail?: string
  /** Offer to attach a screenshot of the page (≤720p WebP; the dialog itself is never in it). @default true */
  screenshot?: boolean
  /** Color scheme. @default "auto" */
  theme?: 'auto' | 'light' | 'dark'
  /** Prefill the message, e.g. from your own error screen. */
  message?: string
  /** Attach this error to the report (defaults to the last error reported on this page, if any, from the last 5 minutes). */
  error?: unknown
  /** Extra flat context to attach. */
  extra?: Props
}

/** The event about to be sent. Exposed to {@link AnalyticsOptions.beforeSend}. */
export interface Payload {
  /** `"pageview"` or `"event"`. */
  type: 'pageview' | 'event'
  /** Page path (no query string). Includes the hash route when {@link AnalyticsOptions.hashRoutes} applies. */
  path: string
  /** Event name (custom events only). */
  name?: string
  /** Referrer URL or `utm_source` (pageviews only, only for external referrers). */
  referrer?: string
  /** Event props (custom events only). */
  props?: Props
}

/** An analytics client. Create one with {@link createAnalytics}. */
export interface Analytics<E extends EventMap = AnyEvents> {
  /**
   * Record a pageview. Called automatically when `autoPageviews` is on;
   * call it manually only if you disabled that, or for virtual pages.
   * Consecutive duplicate paths are ignored.
   * @param path Defaults to the current route: `location.pathname`, or the hash route / file name in desktop apps.
   */
  pageview(path?: string): void
  /**
   * Record a custom named event.
   * @param name Event name, e.g. `"signup"` (max 128 chars).
   * @param props Optional flat props, e.g. `{ plan: "pro" }`.
   */
  track<K extends keyof E & string>(name: K, ...props: TrackArgs<E[K]>): void
  /**
   * Report an error you caught yourself. Anything can be passed: `Error`s, strings, rejected values.
   * Never throws. Noise, duplicates (same message 3+ times on a page) and errors past `maxPerPage` are dropped.
   * @param extra Optional flat context, e.g. `{ step: 'checkout' }`.
   */
  captureError(error: unknown, extra?: Props): void
  /** Set (or clear with `undefined`) the user id attached to errors and feedback reports. */
  setUser(id?: string): void
  /**
   * Open the "Report a problem" dialog. The dialog module (~20 KB gzipped, with the screenshot library) is
   * loaded on first use. Resolves to `true` once the report was sent, `false` if the user cancelled.
   * Feedback is sent even when the browser opted out of analytics (it's an explicit user action),
   * but not from dev hosts or with `enabled: false`.
   */
  openFeedback(options?: FeedbackOptions): Promise<boolean>
  /** Stop auto tracking and remove all listeners. */
  destroy(): void
}

const noop = () => {}
const NOOP: Analytics<any> = { pageview: noop, track: noop, destroy: noop, captureError: noop, setUser: noop, openFeedback: async () => false }

/**
 * Create an analytics client. Prefer one instance per app (or use {@link init}).
 * Safe to call during SSR: returns a no-op client when `window` is undefined.
 *
 * @typeParam E Optional {@link EventMap} for typed `track()` calls.
 */
export function createAnalytics<E extends EventMap = AnyEvents>(options: AnalyticsOptions): Analytics<E> {
  if (typeof window === 'undefined') return NOOP
  const {
    endpoint,
    site,
    autoPageviews = true,
    clickAttribute = 'data-track',
    ignoreLocalhost = true,
    enabled = true,
    respectDnt = false,
    hashRoutes = true,
    version,
    beforeSend,
    debug,
    errors = true,
    loadFeedback = () => import('./feedback.js'),
  } = options
  const base = endpoint.replace(/\/+$/, '')
  const url = base + '/e'
  let user = options.user
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean }
  const env = environment()
  const off =
    !enabled ||
    (ignoreLocalhost && env.dev) ||
    (respectDnt && (nav.doNotTrack === '1' || nav.globalPrivacyControl === true))
  // Read on every send, so ignoreThisBrowser() (e.g. an opt-out toggle) applies immediately.
  const isDisabled = () => off || safeGet(IGNORE_KEY) === '1'

  /** Route of the current page, never leaking query strings or local install paths. */
  const currentPath = () => {
    let p = location.pathname
    if (env.app) {
      // file:///C:/Users/me/app/resources/app.asar/dist/index.html → /  (settings.html → /settings.html)
      if (location.protocol === 'file:') p = p.slice(p.lastIndexOf('/'))
      p = p.replace(/\/index\.html?$/, '/') || '/'
    }
    const route = hashRoutes && /^#!?\//.test(location.hash) ? location.hash.replace(/^#!?/, '').split('?')[0]! : ''
    return !route ? p : p === '/' ? route : p + '#' + route
  }

  let lastPath: string | undefined
  let firstView = true

  const send = (p: Payload) => {
    const out = beforeSend ? beforeSend(p) : p
    if (out === false) return
    const disabled = isDisabled()
    if (debug) console.log('[minalytics]', disabled ? '(disabled)' : '', out)
    if (disabled) return
    const q = new URLSearchParams({ s: site, t: out.type[0]!, p: out.path, w: String(screen.width) })
    if (version) q.set('v', version)
    if (out.name) q.set('n', out.name)
    if (out.referrer) q.set('r', out.referrer)
    if (out.props) {
      const d = new URLSearchParams()
      for (const k in out.props) {
        const v = out.props[k]
        if (v != null) d.set(k, String(v))
      }
      if ([...d].length) q.set('d', d.toString())
    }
    const body = q.toString()
    // sendBeacon posts text/plain: a "simple" request, so no CORS preflight and survives page unload.
    if (!nav.sendBeacon?.(url, body)) {
      fetch(url, { method: 'POST', body, keepalive: true, mode: 'no-cors' }).catch(noop)
    }
  }

  // Last steps before an error, sent along with it. Never contains props or typed text.
  const crumbs: string[] = []
  const crumb = (c: string) => {
    const t = new Date()
    crumbs.push(`${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')} ${c.slice(0, 120)}`)
    if (crumbs.length > 20) crumbs.shift()
  }

  const pageview = (path = currentPath()) => {
    if (path === lastPath) return
    lastPath = path
    crumb('page ' + path)
    let referrer: string | undefined
    if (firstView) {
      firstView = false
      const utm = new URLSearchParams(location.search).get('utm_source') ?? new URLSearchParams(location.search).get('ref')
      const ref = document.referrer
      referrer = utm || (ref && !ref.startsWith(location.origin) ? ref : undefined)
    }
    send({ type: 'pageview', path, referrer })
  }

  const track = (name: string, props?: Props) => {
    crumb('event ' + name)
    send({ type: 'event', path: currentPath(), name, props })
  }

  // ---- errors -------------------------------------------------------------------------------
  const errOpts: ErrorOptions = typeof errors === 'object' ? errors : {}
  const maxPerPage = errOpts.maxPerPage ?? 25
  const seen = new Map<string, number>()
  let sentErrors = 0
  let lastError: { at: number; info: ErrorInfo } | undefined
  const loadedAt = Date.now()

  /** Context shared by errors and reports: url-encoded wire fields. */
  const context = (q: URLSearchParams) => {
    q.set('s', site)
    q.set('p', currentPath())
    q.set('w', String(screen.width))
    q.set('vp', `${innerWidth}x${innerHeight}`)
    q.set('dpr', String(Math.round(devicePixelRatio * 100) / 100))
    q.set('l', navigator.language || '')
    q.set('on', navigator.onLine ? '1' : '0')
    q.set('t', String(Date.now() - loadedAt))
    if (version) q.set('v', version)
    if (user) q.set('u', user)
    if (crumbs.length) q.set('b', crumbs.join('\n'))
    if (document.referrer && !document.referrer.startsWith(location.origin)) q.set('ref', document.referrer)
    return q
  }
  const setError = (q: URLSearchParams, e: ErrorInfo) => {
    q.set('m', e.message)
    if (e.type) q.set('y', e.type)
    if (e.stack) q.set('st', e.stack)
  }
  const encodeProps = (p?: Props) => {
    const d = new URLSearchParams()
    for (const k in p) if (p[k] != null) d.set(k, scrub(String(p[k])))
    return d.toString()
  }

  const report = (error: unknown, src: string, extra?: Props) => {
    try {
      let info: (ErrorInfo & { extra?: Props }) | false = { ...normalizeError(error), extra }
      if (isNoise(info, errOpts.ignore)) return
      if (errOpts.beforeSendError) info = errOpts.beforeSendError(info)
      if (!info) return
      const key = info.type + ':' + info.message
      const n = (seen.get(key) ?? 0) + 1
      seen.set(key, n)
      lastError = { at: Date.now(), info }
      const msg = info.message
      queueMicrotask(() => crumb('error ' + msg)) // for later errors and reports, not this one
      if (n > 3 || ++sentErrors > maxPerPage) return
      const disabled = isDisabled()
      if (debug) console.log('[minalytics]', disabled ? '(disabled)' : '', 'error', info)
      if (disabled) return
      const q = context(new URLSearchParams({ k: 'x', src }))
      setError(q, info)
      const x = encodeProps(info.extra)
      if (x) q.set('x', x)
      const body = q.toString()
      if (!nav.sendBeacon?.(base + '/x', body)) fetch(base + '/x', { method: 'POST', body, keepalive: true, mode: 'no-cors' }).catch(noop)
    } catch {
      // Error reporting must never throw into the app.
    }
  }

  const captureError = (error: unknown, extra?: Props) => report(error, 'manual', extra)

  const openFeedback = async (o: FeedbackOptions = {}): Promise<boolean> => {
    const opts = { ...options.feedback, ...o, texts: { ...options.feedback?.texts, ...o.texts } }
    let attached: ErrorInfo | undefined
    try {
      attached = o.error !== undefined ? normalizeError(o.error) : lastError && Date.now() - lastError.at < 300_000 ? lastError.info : undefined
    } catch {}
    const mod = await loadFeedback()
    return mod.showFeedback({
      ...opts,
      error: attached,
      submit: async ({ message, email, screenshot }) => {
        const q = context(new URLSearchParams({ k: 'r', src: 'feedback' }))
        q.set('c', message)
        if (email) q.set('em', email)
        if (attached) setError(q, attached)
        const x = encodeProps(opts.extra)
        if (x) q.set('x', x)
        if (debug) console.log('[minalytics]', 'feedback', Object.fromEntries(q), screenshot)
        if (!enabled || (ignoreLocalhost && env.dev)) return true
        const form = new FormData()
        q.forEach((v, k) => form.append(k, v))
        if (screenshot) form.append('img', screenshot, 'screenshot')
        // multipart/form-data is a CORS "simple" request: no preflight.
        const r = await fetch(base + '/x', { method: 'POST', body: form })
        return r.ok
      },
    })
  }

  const cleanup: Array<() => void> = []
  const on = <K extends keyof WindowEventMap>(t: EventTarget, ev: K | string, fn: (e: any) => void, opts?: AddEventListenerOptions) => {
    t.addEventListener(ev, fn, opts)
    cleanup.push(() => t.removeEventListener(ev, fn, opts))
  }

  if (autoPageviews) {
    // Run after the router has updated location (pushState is synchronous, but frameworks may update title etc. after).
    const onNav = () => setTimeout(() => pageview(), 0)
    const origPush = history.pushState
    history.pushState = function (this: History, ...args: Parameters<History['pushState']>) {
      origPush.apply(this, args)
      onNav()
    }
    cleanup.push(() => {
      history.pushState = origPush
    })
    on(window, 'popstate', onNav)
    // Hash routers driven by plain links (<a href="#/settings">) only fire hashchange. Duplicates are deduped.
    if (hashRoutes) on(window, 'hashchange', onNav)
    // Don't count pages prerendered by the browser until actually shown.
    const doc = document as Document & { prerendering?: boolean }
    if (doc.prerendering) on(document, 'prerenderingchange', () => pageview(), { once: true })
    else pageview()
  }

  if (errors !== false && errOpts.global !== false) {
    on(window, 'error', (e: ErrorEvent) => {
      // Resource load errors (img/script 404) bubble here without an ErrorEvent message; skip them.
      if (!(e instanceof ErrorEvent) || (!e.error && !e.message)) return
      report(e.error ?? e.message, 'onerror')
    })
    on(window, 'unhandledrejection', (e: PromiseRejectionEvent) => report(e.reason, 'promise'))
  }
  if (errors !== false && errOpts.console) {
    const orig = console.error
    console.error = function (...args: unknown[]) {
      const err = args.find((a) => a instanceof Error)
      if (err) report(err, 'console')
      return orig.apply(this, args)
    }
    cleanup.push(() => {
      console.error = orig
    })
  }
  // Clicks as breadcrumbs: element and its label only, never input values.
  on(document, 'click', (e: MouseEvent) => {
    const el = (e.target as Element | null)?.closest?.('a,button,[role=button],[data-track],input[type=submit]')
    if (!el) return
    const label = el.getAttribute('data-track') || el.getAttribute('aria-label') || el.id || (el.textContent || '').trim().slice(0, 30)
    crumb(`click ${el.tagName.toLowerCase()} "${label}"`)
  }, { capture: true, passive: true })

  if (clickAttribute) {
    const prefix = clickAttribute + '-'
    on(document, 'click', (e: MouseEvent) => {
      const el = (e.target as Element | null)?.closest?.(`[${clickAttribute}]`)
      if (!el) return
      const props: Props = {}
      for (const a of el.attributes) if (a.name.startsWith(prefix)) props[a.name.slice(prefix.length)] = a.value
      track(el.getAttribute(clickAttribute)!, props)
    }, { capture: true })
  }

  return {
    pageview,
    track: track as Analytics<E>['track'],
    captureError,
    setUser: (id?: string) => {
      user = id
    },
    openFeedback,
    destroy: () => cleanup.splice(0).forEach((f) => f()),
  }
}

const IGNORE_KEY = 'minalytics:ignore'

/**
 * Where the page runs.
 * - `app`: loaded from `file:` or a custom scheme (`app://`, `tauri://`, `capacitor://`), i.e. a desktop/mobile app shell.
 * - `dev`: a development host, which `ignoreLocalhost` skips.
 */
function environment(): { app: boolean; dev: boolean } {
  const { protocol, hostname } = location
  if (/^https?:$/.test(protocol)) return { app: false, dev: /^(localhost|127\.|\[::1\]$|.*\.local$)|^$/.test(hostname) }
  // file: is production only inside Electron (a packaged app); elsewhere it's a local file opened in a browser.
  if (protocol === 'file:') return { app: true, dev: !/\bElectron\//.test(navigator.userAgent) }
  // Custom app schemes have a host (app://bundle, tauri://localhost); about:, data:, blob: don't and are skipped.
  return { app: !!hostname, dev: !hostname }
}

function safeGet(k: string): string | null {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}

let instance: Analytics<any> = NOOP

/**
 * Initialize the shared (singleton) client used by {@link track} and {@link pageview}.
 * Call once at app startup, in the browser. Calling again replaces the previous instance.
 *
 * - **Vanilla / TS:** call in your entry module.
 * - **React:** call in `main.tsx` (outside components), or in a top-level `useEffect`.
 * - **Solid:** call in `index.tsx`, or in `onMount` of the root component.
 * - **Astro:** call in a `<script>` in your base layout (bundled, runs once per load; view transitions are tracked).
 */
export function init<E extends EventMap = AnyEvents>(options: AnalyticsOptions): Analytics<E> {
  instance.destroy()
  return (instance = createAnalytics<E>(options))
}

/** Track a custom event on the shared client. No-op before {@link init} or on the server. */
export function track(name: string, props?: Props): void {
  instance.track(name, props)
}

/** Track a pageview on the shared client. Usually automatic. No-op before {@link init} or on the server. */
export function pageview(path?: string): void {
  instance.pageview(path)
}

/**
 * Report a caught error on the shared client. Never throws. No-op before {@link init} or on the server.
 * @example
 * ```ts
 * try { await save() } catch (e) { captureError(e, { action: 'save' }); throw e }
 * ```
 */
export function captureError(error: unknown, extra?: Props): void {
  instance.captureError(error, extra)
}

/** Set (or clear) the user id attached to errors and feedback reports on the shared client. */
export function setUser(id?: string): void {
  instance.setUser(id)
}

/** Open the "Report a problem" dialog of the shared client. See {@link Analytics.openFeedback}. */
export function openFeedback(options?: FeedbackOptions): Promise<boolean> {
  return instance.openFeedback(options)
}

/**
 * Exclude (or re-include) the current browser from tracking, e.g. for yourself, or as the backing store for a
 * "send anonymous usage statistics" toggle in a desktop app. Persists in `localStorage` and takes effect immediately
 * for every client on this origin.
 * Tip: run `localStorage.setItem('minalytics:ignore', '1')` in the devtools console of your site.
 */
export function ignoreThisBrowser(ignore = true): void {
  try {
    ignore ? localStorage.setItem(IGNORE_KEY, '1') : localStorage.removeItem(IGNORE_KEY)
  } catch {}
}

/** Whether this browser is excluded via {@link ignoreThisBrowser}. Handy to render an opt-out toggle's state. */
export function isBrowserIgnored(): boolean {
  return safeGet(IGNORE_KEY) === '1'
}
