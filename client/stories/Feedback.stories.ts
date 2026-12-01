import type { Meta, StoryObj } from '@storybook/html-vite'
import { capture, showFeedback } from '../src/feedback'
import { createAnalytics } from '../src/index'
import { button, hostilePage, outputPanel } from './hostile-page'

type Args = {
  lang: 'auto' | 'en' | 'pl'
  theme: 'auto' | 'light' | 'dark'
  contactEmail: string
  screenshot: boolean
  withError: boolean
  failSend: boolean
  autoOpen: boolean
}

const meta: Meta<Args> = {
  title: 'Feedback dialog',
  args: { lang: 'auto', theme: 'auto', contactEmail: 'krzysztofwidacki@gmail.com', screenshot: true, withError: true, failSend: false, autoOpen: false },
  argTypes: {
    lang: { control: 'inline-radio', options: ['auto', 'en', 'pl'] },
    theme: { control: 'inline-radio', options: ['auto', 'light', 'dark'] },
  },
}
export default meta

/** The dialog on a page whose CSS tries hard to break it. Nothing is sent: the payload is printed below. */
export const OnHostilePage: StoryObj<Args> = {
  render: (args) => {
    const out = outputPanel()
    const err = new TypeError("Cannot read properties of undefined (reading 'total')")
    const open = () =>
      showFeedback({
        lang: args.lang,
        theme: args.theme,
        contactEmail: args.contactEmail || undefined,
        screenshot: args.screenshot,
        error: args.withError ? { type: err.name, message: err.message, stack: err.stack } : undefined,
        submit: async (s) => {
          await new Promise((r) => setTimeout(r, 700))
          if (args.failSend) return false
          out.log('report', { message: s.message, email: s.email }, s.screenshot)
          return true
        },
      }).then((sent) => out.log('dialog closed', { sent }))
    const controls = document.createElement('div')
    controls.append(
      button('Report a problem', open),
      button('Screenshot only', () => capture().then((b) => out.log('capture()', { scrollY }, b), (e) => out.log('capture failed', String(e)))),
      out.el,
    )
    const page = hostilePage(controls)
    if (args.autoOpen) setTimeout(open, 300)
    return page
  },
}

export const Polish: StoryObj<Args> = { ...OnHostilePage, args: { lang: 'pl', autoOpen: true } }
export const Dark: StoryObj<Args> = { ...OnHostilePage, args: { theme: 'dark', autoOpen: true } }
export const SendFails: StoryObj<Args> = { ...OnHostilePage, args: { failSend: true, autoOpen: true } }

/**
 * The real client wired to a fake transport: uncaught errors, rejections and captureError() land in the panel
 * exactly as they would be sent to /x, and "Report a problem" goes through openFeedback().
 */
export const ErrorCapture: StoryObj<Args> = {
  render: (args) => {
    const out = outputPanel()
    const realBeacon = navigator.sendBeacon.bind(navigator)
    navigator.sendBeacon = (url, body) => {
      if (String(url).endsWith('/x')) out.log('exception → /x', Object.fromEntries(new URLSearchParams(String(body))))
      return true
    }
    const realFetch = window.fetch
    window.fetch = async (url, init) => {
      if (String(url).endsWith('/x') && init?.body instanceof FormData) {
        const f = init.body
        const img = f.get('img') as Blob | null
        const data = Object.fromEntries([...f].filter(([k]) => k !== 'img'))
        out.log('report → /x', data, img ?? undefined)
        return new Response(null, { status: 204 })
      }
      return realFetch(url, init)
    }
    const a = createAnalytics({
      endpoint: 'https://pulse.example.com',
      site: 'storybook',
      ignoreLocalhost: false,
      autoPageviews: true,
      version: '1.2.3',
      user: 'user-42',
      feedback: { contactEmail: args.contactEmail || undefined, lang: args.lang, theme: args.theme },
      loadFeedback: () => import('../src/feedback'),
    })
    const controls = document.createElement('div')
    controls.append(
      button('Throw uncaught', () => setTimeout(() => (null as any).total.amount)),
      button('Reject promise', () => void Promise.reject(new Error('Payment API returned 502'))),
      button('captureError()', () => a.captureError(new RangeError('Quantity out of range: 1000'), { step: 'cart' })),
      button('Noise (dropped)', () => a.captureError('ResizeObserver loop completed with undelivered notifications.')),
      button('Report a problem', () => void a.openFeedback()),
      out.el,
    )
    // Storybook re-renders on arg changes: restore globals and listeners then.
    queueMicrotask(() =>
      addEventListener('beforeunload', () => {
        a.destroy()
        navigator.sendBeacon = realBeacon
        window.fetch = realFetch
      }),
    )
    return hostilePage(controls)
  },
}
