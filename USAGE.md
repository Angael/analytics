# Using analytics

The server lives at `https://pulse.widacki.me`. The neutral hostname is deliberate: blocklists match hostnames like `analytics.*`, `stats.*` and `track.*`, and the paths `/a.js` and `/e` are neutral too.

Each site you track needs a **site key**, a short id such as `blog` or `portfolio`. If the server has `SITES` set, the key must be on that list (see [DOKPLOY.md](DOKPLOY.md#add-a-new-site)). Otherwise events are silently dropped.

## Option A: script tag (zero install, any site)

```html
<script defer src="https://pulse.widacki.me/a.js" data-site="blog"></script>
```

- Pageviews, including SPA navigations, are tracked automatically.
- Click tracking needs no JS: `<a href="/pricing" data-track="cta" data-track-place="hero">`.
- To track from code, call `window.minalytics.track('signup', { plan: 'pro' })`.
- Uncaught errors are reported automatically. Call `window.minalytics.captureError(err)` and `window.minalytics.openFeedback()` from code (see [Errors and user feedback](#errors-and-user-feedback)).
- Optional attributes: `data-endpoint` (defaults to the script's origin), `data-auto="false"` (no automatic pageviews), `data-dnt="true"` (respect Do Not Track / GPC), `data-version="1.4.0"` (release version), `data-hash="false"` (ignore `#/` hash routes), `data-errors="false"` (don't report uncaught errors), `data-contact="me@example.com"` (email shown in the feedback dialog).

## Option B: npm package (typed)

The repository is public, so install the package straight from git. No credentials are needed.

```sh
pnpm add "github:Angael/analytics#main&path:client"
```
The built `dist/` is committed, so nothing runs on install. npm and yarn can't install from a git subdirectory; use pnpm, or Option A.
> **CI/CD builds** (Vercel, Cloudflare Pages, Dokploy) install it the same way, with no token.

Create one module per app:

```ts
// src/analytics.ts
import { createAnalytics } from 'minalytics'

/** Every custom event this app sends. Use `void` for events without props. */
type Events = {
  signup: { plan: 'free' | 'pro' }   // props required
  newsletter: { source?: string }    // props optional
  logout: void                       // no props
}

export const analytics = createAnalytics<Events>({
  endpoint: 'https://pulse.widacki.me',
  site: 'blog',
})
```

```ts
analytics.track('signup', { plan: 'pro' }) // ✅ autocompleted
analytics.track('signin')                  // ❌ compile error: unknown event
analytics.track('signup')                  // ❌ compile error: props required
```

If you prefer a singleton without types, use `init(options)` once, then `track(name, props?)` and `pageview(path?)` anywhere.

### Per framework

Every function is SSR-safe: on the server it does nothing. Automatic pageviews hook `history.pushState` and `popstate`, so no router integration is needed.

**React (Vite, Next, React Router):** import the module once at the entry point.
```tsx
// main.tsx
import './analytics'
```
For Next.js App Router, do it in a client component rendered by the root layout:
```tsx
'use client'
import './analytics'
export function Analytics() { return null }
```

**Solid 2 / SolidStart:** import it in `index.tsx` / `entry-client.tsx`, or in the root component's `onMount(() => import('./analytics'))`.

**Astro:** add it to the base layout. Astro bundles the script and runs it once per full load, and view transitions (`<ClientRouter />`) are tracked automatically.
```astro
<script>
  import '../analytics'
</script>
```
Static Astro sites can also use Option A.

**Vanilla JS / TS:** `import { init } from 'minalytics'; init({ endpoint: 'https://pulse.widacki.me', site: 'blog' })`.

### Desktop apps (Electron, Tauri)

Use the npm package in the **renderer**, exactly like a web app. No extra options are needed for it to work:

- A packaged Electron app loads from `file://`. That counts as production, and instead of the install path (`/C:/Users/alice/…/index.html`, which would leak the username) the path is reported as the route: `/` for `index.html`, the file name for other windows (`/prefs.html`), or the hash route.
- Hash routers (`#/settings`, React Router's `HashRouter`, Vue's `createWebHashHistory`) are tracked as pages automatically.
- In dev mode the renderer is served from `localhost`, so it's ignored like any dev server.
- Custom schemes (`app://`, `tauri://localhost`, `capacitor://`) count as production too.
- The dashboard shows Electron as its own browser, and the app's name in its User-Agent can't get it misclassified as a bot.

Two options are worth setting in apps:

```ts
// src/renderer/analytics.ts
import { createAnalytics, ignoreThisBrowser, isBrowserIgnored } from 'minalytics'

export const analytics = createAnalytics<Events>({
  endpoint: 'https://pulse.widacki.me',
  site: 'my-app',
  version: window.appInfo.version,   // shows up under "App versions" on the dashboard
})

// An "anonymous usage statistics" setting: persists, and applies immediately.
export const setTelemetry = (on: boolean) => ignoreThisBrowser(!on)
export const telemetryEnabled = () => !isBrowserIgnored()
```
```ts
// preload.ts: expose the version (or inject package.json's version at build time, e.g. Vite `define`)
import { contextBridge, ipcRenderer } from 'electron'
contextBridge.exposeInMainWorld('appInfo', { version: ipcRenderer.sendSync('app-version') })
// main.ts: ipcMain.on('app-version', (e) => { e.returnValue = app.getVersion() })
```

If your app sets a Content Security Policy, allow the endpoint: `connect-src 'self' https://pulse.widacki.me`.
Tracking only runs in renderers (anything with a `window`). The main process is a no-op, so don't call it there.

### Options

| option | default | |
|---|---|---|
| `endpoint` | required | `https://pulse.widacki.me` |
| `site` | required | site key |
| `autoPageviews` | `true` | initial pageview, `pushState` and `popstate` |
| `clickAttribute` | `"data-track"` | `false` to disable declarative click events |
| `ignoreLocalhost` | `true` | nothing is sent from `localhost`, `127.*`, `*.local`, or `file:` outside Electron |
| `enabled` | `true` | master switch; `false` sends nothing |
| `version` | – | app/release version, e.g. `"1.4.0"`, shown under "App versions" |
| `hashRoutes` | `true` | track `#/route` hash routes as pages (plain `#anchors` are never tracked) |
| `respectDnt` | `false` | honour Do Not Track / Global Privacy Control |
| `beforeSend` | – | `(payload) => payload \| false`, to rewrite (for example `/user/123` → `/user/:id`) or drop events |
| `debug` | `false` | `console.log` each event and error |
| `errors` | `true` | report uncaught errors; `false`, or `{ global, console, ignore, beforeSendError, maxPerPage }` |
| `user` | – | your own user id, attached to errors and feedback reports only (change with `setUser`) |
| `feedback` | – | defaults for `openFeedback()`: `{ contactEmail, lang: 'auto'\|'en'\|'pl', theme, screenshot, texts }` |

**Exclude yourself:** on each of your sites, run `localStorage.setItem('minalytics:ignore', '1')` in devtools, or call `ignoreThisBrowser()`. It takes effect immediately; `isBrowserIgnored()` reads it back.

## Errors and user feedback

Both go to the **Errors** tab of the dashboard and are kept for **30 days**.

### App errors (like a tiny Sentry)

Uncaught errors (`window` `error`) and unhandled promise rejections are reported automatically. Report errors you catch yourself with `captureError`:

```ts
import { analytics } from './analytics'   // or: import { captureError } from 'minalytics' with init()

try {
  await save(order)
} catch (e) {
  analytics.captureError(e, { step: 'save' })   // never throws; extra props are flat and optional
  throw e
}
analytics.setUser(session.userId)               // optional; your own id (not an email), errors/reports only
```

Each error carries its type, message, stack, page, app version, browser/OS/device, viewport, language, online state, time on page, and the last 20 **breadcrumbs** (pageviews, events, clicked buttons/links; never typed text). Emails, JWTs and `?token=`-style URL params are scrubbed from messages and stacks.

The dashboard groups errors by **fingerprint** (type, normalized message and top 3 stack frames, ignoring line numbers, bundle hashes and ids), with counts and affected users. **Ignore** a group to drop its future occurrences.

**Not sent:** cross-origin `Script error.`, `ResizeObserver loop…`, non-Error rejections from third-party scripts, errors thrown inside browser extensions, known in-app-browser injections, repeats of the same error after 3 per page, and anything past 25 errors per page. Add your own patterns with `errors: { ignore: ['AbortError', /^Hydration/] }`, or rewrite or drop errors with `beforeSendError`. `errors: { console: true }` also reports `console.error(err)` calls that include an `Error`. Like events, nothing is sent from dev hosts or from opted-out browsers.

**React:** errors caught by an error boundary never reach `window`. Report them from the root:
```tsx
createRoot(el, {
  onCaughtError: (error) => analytics.captureError(error, { boundary: 1 }),
  onUncaughtError: (error) => analytics.captureError(error),
}).render(<App />)
```
In TanStack Router / Start, call `captureError` in the router's `defaultErrorComponent` (or in an `errorComponent`'s effect). In Solid, use an `<ErrorBoundary fallback={(e) => { captureError(e); … }}>`.

### "Report a problem" dialog

```ts
analytics.openFeedback()                         // → Promise<boolean>: true once sent
analytics.openFeedback({ message: 'Export failed', error: e, extra: { screen: 'export' } })
```

- It's plain DOM in a closed shadow root and a native `<dialog>` (top layer), so it looks the same on any page whatever its CSS. It follows light/dark mode and works on mobile.
- The module (about 12 KB gzipped, including the screenshot library) is **only loaded on the first `openFeedback()`**: a separate chunk with the npm package, `/f.js` with the script tag. Nothing is loaded up front.
- It asks what happened, takes an optional reply email, and **offers a screenshot** of the visible page, taken as it opens (the dialog itself isn't in it). The screenshot is downscaled to at most 720p (1280×720, either orientation) and encoded as WebP (JPEG on Safari), typically 20 to 150 KB. The user sees a thumbnail and can untick it.
- Password inputs and anything marked `data-minalytics-mask` are blanked in screenshots: `<div data-minalytics-mask>{iban}</div>`.
- It attaches the last error from the page (from the last 5 minutes), or the one you pass as `error`.
- Languages: English and Polish (`lang: 'auto'` picks from the browser), and every text can be overridden with `texts`. Set `contactEmail` to show "You can also email us at …".
- Feedback is an explicit user action, so it's sent even from browsers that opted out of analytics, but not from dev hosts (`ignoreLocalhost`) or with `enabled: false`.
- Wire it to a "Report a problem" menu item or button, or to your own error screen.

Limitations of the screenshot: it's a DOM re-render, not a pixel capture. Cross-origin images without CORS headers come out blank, `<canvas>`/WebGL content and video frames may be missing, and position-sticky/fixed elements may be missing when the page is scrolled.

**Storybook:** `cd client && pnpm storybook` shows the dialog on a deliberately hostile page (EN/PL, dark mode, a failed send) and the error capture wired to a fake transport.

**CSP:** the dialog needs `connect-src https://pulse.widacki.me` (same as events). With the script tag it also loads `https://pulse.widacki.me/f.js` (`script-src`). Constructable stylesheets are used, so no `style-src 'unsafe-inline'` is needed in Chromium/Firefox/Safari 16.4+. The thumbnail uses a `blob:` image (`img-src blob:`), and the screenshot library inlines page images and fonts as `data:` URLs while capturing.

## What is collected

| field | how |
|---|---|
| time | server clock |
| site, path | `location.pathname` plus a `#/` hash route if there is one (never the query string; in desktop apps never the install path) |
| version | only if you pass `version` |
| event name + props | flat `string \| number \| boolean`; keep values low-cardinality (no user ids) |
| referrer | host of an external referrer, or `?utm_source=` / `?ref=` |
| country | Cloudflare `CF-IPCountry` |
| device / browser / OS | coarse User-Agent buckets plus screen width (Electron counts as a browser) |
| visitor | `sha256(daily salt, IP, UA, site)`; the salt is deleted daily |

Errors and feedback reports additionally store what's described in [Errors and user feedback](#errors-and-user-feedback), the full User-Agent, and, only if the app sets it or the user types it, a user id or reply email. They're deleted after 30 days.

No cookies are set and raw IPs are never stored, so no consent banner is needed for this data. Uniques are **per day**, so a 30-day "visitors" number is the sum of daily uniques. Bots, headless browsers and prefetches are dropped server-side.

## Dashboard

Open `https://pulse.widacki.me/` and log in with basic auth (`DASHBOARD_USER` / `DASHBOARD_PASSWORD`). Pick the site and a range: today, 48h, 7d, 30d, 90d or 12 months.

The raw JSON is at `GET /api/stats?site=blog&from=<unix>&to=<unix>&tz=<getTimezoneOffset()>` (same auth).

## Wire protocol (for non-JS senders)

`POST https://pulse.widacki.me/e` with a url-encoded `text/plain` body, or the same fields as a `GET` query string (returns a 1×1 gif, usable as `<img>` in emails or noscript):

| key | value |
|---|---|
| `s` | site key |
| `t` | `p` pageview, `e` event |
| `p` | path |
| `n` | event name (`t=e`) |
| `r` | referrer (`t=p`) |
| `w` | screen width |
| `d` | url-encoded props, e.g. `plan%3Dpro` |
| `v` | app/release version (optional, max 32 chars) |

Errors and reports go to `POST /x`: exceptions as a url-encoded `text/plain` body (`sendBeacon`), and reports as `multipart/form-data` with an optional `img` file (WebP or JPEG, ≤1.5 MB). Fields: `s` site, `k` (`x` exception, `r` report), `m` message, `y` error type, `st` stack, `src`, `p` path, `v` version, `u` user id, `c` comment, `em` reply email, `b` breadcrumbs, `x` extra props (url-encoded), `w`, `vp`, `dpr`, `l`, `on`, `t`, `ref`. Reports get `204` on success and `429` when rate limited.

Compatibility: the server ignores fields it doesn't know and every field except `s` and `p`/`n` is optional, so older clients keep working against newer servers and newer clients against older servers (they just lose the newer fields). The database schema is migrated in place on startup.
