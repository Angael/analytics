/**
 * Drop-in `<script>` build. Configure with data attributes:
 *
 * ```html
 * <script defer src="https://stats.example.com/a.js" data-site="blog"></script>
 * ```
 *
 * `data-endpoint` defaults to the script's origin. Optional: `data-auto="false"`, `data-dnt="true"`,
 * `data-version="1.4.0"`, `data-hash="false"` (ignore `#/` hash routes), `data-errors="false"` (don't report
 * uncaught errors), `data-contact="me@example.com"` (shown in the feedback dialog).
 * Exposes `window.minalytics` with `track`, `pageview`, `captureError`, `setUser` and `openFeedback`.
 */
import { init, track, pageview, captureError, setUser, openFeedback } from './index'

const s = document.currentScript as HTMLScriptElement | null
if (s) {
  const d = s.dataset
  const endpoint = d.endpoint || new URL(s.src).origin
  init({
    endpoint,
    site: d.site || location.hostname,
    autoPageviews: d.auto !== 'false',
    respectDnt: d.dnt === 'true',
    hashRoutes: d.hash !== 'false',
    version: d.version,
    errors: d.errors !== 'false',
    feedback: d.contact ? { contactEmail: d.contact } : undefined,
    // The dialog is a separate ES module on the server, loaded on first openFeedback().
    loadFeedback: () => import(/* @vite-ignore */ endpoint.replace(/\/+$/, '') + '/f.js'),
  })
}
;(window as any).minalytics = { track, pageview, captureError, setUser, openFeedback }
