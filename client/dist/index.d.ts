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
import { type ErrorInfo } from './errors';
export type { ErrorInfo } from './errors';
/** A single property value. `null`/`undefined` values are dropped. */
export type PropValue = string | number | boolean | null | undefined;
/** Flat key/value properties attached to a custom event. Keep them short: they are stored as-is. */
export type Props = Record<string, PropValue>;
/**
 * Map of event name → props shape. Use `void` for events without props.
 * Pass it as a generic to {@link createAnalytics} to get autocompletion and type checking for {@link Analytics.track}.
 */
export type EventMap = {
    [name: string]: Props | void | undefined;
};
/** Default, untyped event map: any event name, optional props. */
export type AnyEvents = Record<string, Props | undefined>;
/** Resolves the rest-args of `track()`: props are optional when the shape allows `undefined`/`void` or has no required keys. */
export type TrackArgs<P> = undefined extends P ? [props?: Exclude<P, void>] : {} extends P ? [props?: P] : [props: P];
/** Options for {@link createAnalytics} / {@link init}. */
export interface AnalyticsOptions {
    /**
     * Base URL of your analytics server, e.g. `https://stats.example.com`.
     * Events are sent to `${endpoint}/e`.
     */
    endpoint: string;
    /** Site key that groups data on the dashboard, e.g. `"blog"`. Must be allowed by the server's `SITES` (if set). */
    site: string;
    /**
     * Automatically track the initial pageview and client-side navigations
     * (`history.pushState`, `popstate`). Works with React Router, Solid Router, Astro view transitions, etc.
     * @default true
     */
    autoPageviews?: boolean;
    /**
     * Track clicks on elements with this attribute as custom events.
     * `<button data-track="signup" data-track-plan="pro">` sends event `signup` with `{ plan: "pro" }`.
     * Set `false` to disable.
     * @default "data-track"
     */
    clickAttribute?: string | false;
    /**
     * Don't send anything from development hosts: `localhost`, `127.0.0.1`, `[::1]`, `*.local`, and `file:` pages
     * outside Electron. A packaged Electron app (loaded from `file:`) and custom app schemes (`app://`, `tauri://`)
     * count as production; an Electron app in dev mode (served from `localhost`) is ignored like any dev server.
     * @default true
     */
    ignoreLocalhost?: boolean;
    /**
     * Master switch. `false` sends nothing at all (events still reach `debug` logging).
     * Use it for an "anonymous usage statistics" setting in a desktop app, or to gate on your own build flags.
     * @default true
     */
    enabled?: boolean;
    /**
     * App or release version, e.g. `"1.4.0"` (max 32 chars). Shown as "App versions" on the dashboard, so you can see
     * which releases are in use. Most useful for desktop apps; in Electron pass `app.getVersion()` from the preload
     * script, or inject your `package.json` version at build time.
     */
    version?: string;
    /**
     * Treat hash routes (`#/settings`, `#!/settings`) as pages. Plain anchors like `#pricing` are never tracked.
     * The route replaces the path when the page itself is `/`, otherwise it is appended: `/docs#/intro`.
     * Hash routing is the norm in desktop apps loaded from `file:`.
     * @default true
     */
    hashRoutes?: boolean;
    /**
     * Don't send anything when the browser has Do Not Track / Global Privacy Control enabled.
     * @default false
     */
    respectDnt?: boolean;
    /**
     * Hook to rewrite or drop events before sending. Return `false` to drop.
     * Useful to strip IDs from paths: `p => ({ ...p, path: p.path.replace(/\/\d+/g, '/:id') })`.
     */
    beforeSend?: (payload: Payload) => Payload | false;
    /** Log events to the console instead of being silent. @default false */
    debug?: boolean;
    /**
     * Error tracking. `true` (default) reports uncaught errors and unhandled promise rejections;
     * `false` turns that off ({@link Analytics.captureError} still works). Pass an object to tune it.
     * Errors follow the same switches as events: nothing is sent from dev hosts, when disabled, or from ignored browsers.
     * @default true
     */
    errors?: boolean | ErrorOptions;
    /**
     * Optional id of the signed-in user (your own id, not an email), attached to errors and feedback reports only,
     * never to pageviews or events. Change it later with {@link Analytics.setUser}.
     */
    user?: string;
    /** Defaults for {@link Analytics.openFeedback}, e.g. `{ contactEmail: 'me@example.com', lang: 'pl' }`. */
    feedback?: FeedbackOptions;
    /** @internal Loads the feedback dialog module. The script-tag build loads it from the server. */
    loadFeedback?: () => Promise<typeof import('./feedback.js')>;
}
/** Options for error tracking, see {@link AnalyticsOptions.errors}. */
export interface ErrorOptions {
    /** Listen to `window` `error` and `unhandledrejection`. @default true */
    global?: boolean;
    /** Also report `console.error(...)` calls that include an `Error` object. Noisy in many apps. @default false */
    console?: boolean;
    /** Extra message patterns to drop (substring or RegExp), on top of the built-in noise filter. */
    ignore?: Array<string | RegExp>;
    /** Rewrite or drop an error before it's sent. Return `false` to drop. */
    beforeSendError?: (error: ErrorInfo & {
        extra?: Props;
    }) => (ErrorInfo & {
        extra?: Props;
    }) | false;
    /** Max reports per page load (all errors together), to survive error loops. @default 25 */
    maxPerPage?: number;
}
/** Texts of the feedback dialog. Missing keys fall back to the built-in English or Polish texts. */
export interface FeedbackTexts {
    title: string;
    intro: string;
    messageLabel: string;
    messagePlaceholder: string;
    emailLabel: string;
    screenshot: string;
    screenshotLoading: string;
    screenshotFailed: string;
    technical: string;
    contact: string;
    cancel: string;
    send: string;
    sending: string;
    sent: string;
    sentText: string;
    failed: string;
    close: string;
}
/** Options for {@link Analytics.openFeedback}. */
export interface FeedbackOptions {
    /** UI language. `"auto"` picks Polish for `pl*` browsers, English otherwise. @default "auto" */
    lang?: 'auto' | 'en' | 'pl';
    /** Override any text of the dialog. */
    texts?: Partial<FeedbackTexts>;
    /** Shown as "Or email us at …" in the dialog. */
    contactEmail?: string;
    /** Offer to attach a screenshot of the page (≤720p WebP; the dialog itself is never in it). @default true */
    screenshot?: boolean;
    /** Color scheme. @default "auto" */
    theme?: 'auto' | 'light' | 'dark';
    /** Prefill the message, e.g. from your own error screen. */
    message?: string;
    /** Attach this error to the report (defaults to the last error reported on this page, if any, from the last 5 minutes). */
    error?: unknown;
    /** Extra flat context to attach. */
    extra?: Props;
}
/** The event about to be sent. Exposed to {@link AnalyticsOptions.beforeSend}. */
export interface Payload {
    /** `"pageview"` or `"event"`. */
    type: 'pageview' | 'event';
    /** Page path (no query string). Includes the hash route when {@link AnalyticsOptions.hashRoutes} applies. */
    path: string;
    /** Event name (custom events only). */
    name?: string;
    /** Referrer URL or `utm_source` (pageviews only, only for external referrers). */
    referrer?: string;
    /** Event props (custom events only). */
    props?: Props;
}
/** An analytics client. Create one with {@link createAnalytics}. */
export interface Analytics<E extends EventMap = AnyEvents> {
    /**
     * Record a pageview. Called automatically when `autoPageviews` is on;
     * call it manually only if you disabled that, or for virtual pages.
     * Consecutive duplicate paths are ignored.
     * @param path Defaults to the current route: `location.pathname`, or the hash route / file name in desktop apps.
     */
    pageview(path?: string): void;
    /**
     * Record a custom named event.
     * @param name Event name, e.g. `"signup"` (max 128 chars).
     * @param props Optional flat props, e.g. `{ plan: "pro" }`.
     */
    track<K extends keyof E & string>(name: K, ...props: TrackArgs<E[K]>): void;
    /**
     * Report an error you caught yourself. Anything can be passed: `Error`s, strings, rejected values.
     * Never throws. Noise, duplicates (same message 3+ times on a page) and errors past `maxPerPage` are dropped.
     * @param extra Optional flat context, e.g. `{ step: 'checkout' }`.
     */
    captureError(error: unknown, extra?: Props): void;
    /** Set (or clear with `undefined`) the user id attached to errors and feedback reports. */
    setUser(id?: string): void;
    /**
     * Open the "Report a problem" dialog. The dialog module (~20 KB gzipped, with the screenshot library) is
     * loaded on first use. Resolves to `true` once the report was sent, `false` if the user cancelled.
     * Feedback is sent even when the browser opted out of analytics (it's an explicit user action),
     * but not from dev hosts or with `enabled: false`.
     */
    openFeedback(options?: FeedbackOptions): Promise<boolean>;
    /** Stop auto tracking and remove all listeners. */
    destroy(): void;
}
/**
 * Create an analytics client. Prefer one instance per app (or use {@link init}).
 * Safe to call during SSR: returns a no-op client when `window` is undefined.
 *
 * @typeParam E Optional {@link EventMap} for typed `track()` calls.
 */
export declare function createAnalytics<E extends EventMap = AnyEvents>(options: AnalyticsOptions): Analytics<E>;
/**
 * Initialize the shared (singleton) client used by {@link track} and {@link pageview}.
 * Call once at app startup, in the browser. Calling again replaces the previous instance.
 *
 * - **Vanilla / TS:** call in your entry module.
 * - **React:** call in `main.tsx` (outside components), or in a top-level `useEffect`.
 * - **Solid:** call in `index.tsx`, or in `onMount` of the root component.
 * - **Astro:** call in a `<script>` in your base layout (bundled, runs once per load; view transitions are tracked).
 */
export declare function init<E extends EventMap = AnyEvents>(options: AnalyticsOptions): Analytics<E>;
/** Track a custom event on the shared client. No-op before {@link init} or on the server. */
export declare function track(name: string, props?: Props): void;
/** Track a pageview on the shared client. Usually automatic. No-op before {@link init} or on the server. */
export declare function pageview(path?: string): void;
/**
 * Report a caught error on the shared client. Never throws. No-op before {@link init} or on the server.
 * @example
 * ```ts
 * try { await save() } catch (e) { captureError(e, { action: 'save' }); throw e }
 * ```
 */
export declare function captureError(error: unknown, extra?: Props): void;
/** Set (or clear) the user id attached to errors and feedback reports on the shared client. */
export declare function setUser(id?: string): void;
/** Open the "Report a problem" dialog of the shared client. See {@link Analytics.openFeedback}. */
export declare function openFeedback(options?: FeedbackOptions): Promise<boolean>;
/**
 * Exclude (or re-include) the current browser from tracking, e.g. for yourself, or as the backing store for a
 * "send anonymous usage statistics" toggle in a desktop app. Persists in `localStorage` and takes effect immediately
 * for every client on this origin.
 * Tip: run `localStorage.setItem('minalytics:ignore', '1')` in the devtools console of your site.
 */
export declare function ignoreThisBrowser(ignore?: boolean): void;
/** Whether this browser is excluded via {@link ignoreThisBrowser}. Handy to render an opt-out toggle's state. */
export declare function isBrowserIgnored(): boolean;
