/**
 * "Report a problem" dialog, loaded lazily by `openFeedback()`. Vanilla DOM, no framework.
 *
 * Isolation from the host page: the dialog lives in a closed shadow root on its own element, whose inline
 * `all: initial !important` resets inherited styles; it opens with `showModal()`, so it's in the browser's top
 * layer (no z-index fights) and gets focus trapping and Escape for free.
 *
 * @module
 */
import { domToCanvas } from 'modern-screenshot'
import type { ErrorInfo } from './errors'
import type { FeedbackOptions, FeedbackTexts } from './index'

/** What the dialog hands back to the sender. */
export interface FeedbackSubmission {
  message: string
  email?: string
  screenshot?: Blob
}

export interface ShowFeedbackOptions extends Omit<FeedbackOptions, 'error' | 'extra'> {
  /** Error to show (collapsed) as "technical details" in the dialog. */
  error?: ErrorInfo
  /** Sends the report. Resolves `true` on success. */
  submit: (s: FeedbackSubmission) => Promise<boolean>
}

const EN: FeedbackTexts = {
  title: 'Report a problem',
  intro: 'Tell us what went wrong or what you expected to happen.',
  messageLabel: 'What happened?',
  messagePlaceholder: 'I clicked … and then …',
  emailLabel: 'Your email (optional, if you want a reply)',
  screenshot: 'Attach a screenshot of this page',
  screenshotLoading: 'Taking screenshot…',
  screenshotFailed: 'Screenshot unavailable',
  technical: 'Technical details are attached',
  contact: 'You can also email us at',
  cancel: 'Cancel',
  send: 'Send report',
  sending: 'Sending…',
  sent: 'Thank you!',
  sentText: 'Your report was sent.',
  failed: "Couldn't send the report. Please try again.",
  close: 'Close',
}

const PL: FeedbackTexts = {
  title: 'Zgłoś problem',
  intro: 'Opisz, co poszło nie tak albo czego się spodziewałeś.',
  messageLabel: 'Co się stało?',
  messagePlaceholder: 'Kliknąłem … i wtedy …',
  emailLabel: 'Twój email (opcjonalnie, jeśli chcesz odpowiedź)',
  screenshot: 'Dołącz zrzut ekranu tej strony',
  screenshotLoading: 'Robię zrzut ekranu…',
  screenshotFailed: 'Zrzut ekranu niedostępny',
  technical: 'Szczegóły techniczne zostaną dołączone',
  contact: 'Możesz też napisać na',
  cancel: 'Anuluj',
  send: 'Wyślij zgłoszenie',
  sending: 'Wysyłanie…',
  sent: 'Dziękujemy!',
  sentText: 'Zgłoszenie zostało wysłane.',
  failed: 'Nie udało się wysłać zgłoszenia. Spróbuj ponownie.',
  close: 'Zamknij',
}

const CSS = `
:host{all:initial}
*,*::before,*::after{box-sizing:border-box}
dialog{
  --bg:#fff;--fg:#18181b;--mut:#71717a;--line:#e4e4e7;--field:#fafafa;--acc:#18181b;--acc-fg:#fff;--err:#b91c1c;--focus:#2563eb;
  color-scheme:light;
  font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--fg);background:var(--bg);
  border:1px solid var(--line);border-radius:14px;padding:0;margin:auto;
  width:min(460px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow:auto;
  box-shadow:0 24px 64px -12px rgba(0,0,0,.35);text-align:left;letter-spacing:normal;text-transform:none;
}
dialog[data-theme=dark]{--bg:#18181b;--fg:#f4f4f5;--mut:#a1a1aa;--line:#3f3f46;--field:#202024;--acc:#f4f4f5;--acc-fg:#18181b;--err:#f87171;--focus:#60a5fa;color-scheme:dark}
@media (prefers-color-scheme:dark){dialog[data-theme=auto]{--bg:#18181b;--fg:#f4f4f5;--mut:#a1a1aa;--line:#3f3f46;--field:#202024;--acc:#f4f4f5;--acc-fg:#18181b;--err:#f87171;--focus:#60a5fa;color-scheme:dark}}
dialog::backdrop{background:rgba(9,9,11,.45)}
form{display:flex;flex-direction:column;gap:14px;padding:20px}
h2{font-size:17px;font-weight:600;margin:0;line-height:1.3}
p{margin:0;color:var(--mut)}
label{display:flex;flex-direction:column;gap:6px;font-weight:500}
textarea,input[type=email]{font:inherit;color:inherit;background:var(--field);border:1px solid var(--line);border-radius:8px;padding:8px 10px;width:100%;margin:0}
textarea{min-height:110px;resize:vertical}
textarea:focus,input:focus,button:focus-visible,summary:focus-visible{outline:2px solid var(--focus);outline-offset:1px}
.shot{display:flex;gap:10px;align-items:center;font-weight:400;flex-direction:row;cursor:pointer}
.shot input{width:16px;height:16px;margin:0;accent-color:var(--acc)}
.thumb{margin-left:auto;width:96px;height:54px;border:1px solid var(--line);border-radius:6px;background:var(--field) center/cover no-repeat;flex:none;display:flex;align-items:center;justify-content:center;font-size:11px;color:var(--mut);text-align:center;line-height:1.2;padding:2px}
details{color:var(--mut);font-size:12px}
summary{cursor:pointer}
pre{white-space:pre-wrap;word-break:break-word;max-height:120px;overflow:auto;background:var(--field);border:1px solid var(--line);border-radius:6px;padding:6px 8px;margin:6px 0 0;font:11px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace}
.contact{font-size:12px}
.contact a{color:inherit}
.status{color:var(--err);font-size:13px}
.status:empty{display:none}
.row{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}
button{font:inherit;font-weight:500;border-radius:8px;padding:8px 14px;cursor:pointer;border:1px solid var(--line);background:transparent;color:var(--fg);margin:0}
button[type=submit]{background:var(--acc);color:var(--acc-fg);border-color:var(--acc)}
button:disabled{opacity:.6;cursor:default}
.done{padding:28px 20px;text-align:center;display:flex;flex-direction:column;gap:10px;align-items:center}
.done svg{width:40px;height:40px}
[hidden]{display:none!important}
@media (prefers-reduced-motion:no-preference){dialog[open]{animation:in .16s ease-out}@keyframes in{from{opacity:0;transform:translateY(8px) scale(.98)}}}
`

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: Array<Node | string>) => {
  const e = document.createElement(tag)
  for (const k in attrs) e.setAttribute(k, attrs[k]!)
  e.append(...kids)
  return e
}

let open: Promise<boolean> | undefined

/** Shows the dialog. Only one can be open at a time; a second call returns the first one's promise. */
export function showFeedback(o: ShowFeedbackOptions): Promise<boolean> {
  return (open ??= render(o).finally(() => (open = undefined)))
}

function render(o: ShowFeedbackOptions): Promise<boolean> {
  const lang = o.lang && o.lang !== 'auto' ? o.lang : /^pl\b/i.test(navigator.language) ? 'pl' : 'en'
  const t: FeedbackTexts = { ...(lang === 'pl' ? PL : EN), ...o.texts }

  const host = document.createElement('minalytics-feedback')
  host.setAttribute('style', 'all:initial!important;display:block!important;position:fixed!important;width:0!important;height:0!important;')
  const root = host.attachShadow({ mode: 'closed' })
  const sheet = new CSSStyleSheet()
  try {
    sheet.replaceSync(CSS)
    root.adoptedStyleSheets = [sheet]
  } catch {
    root.append(el('style', {}, CSS)) // very old engines
  }

  const dialog = el('dialog', { 'data-theme': o.theme ?? 'auto', 'aria-labelledby': 'mf-title' })
  const message = el('textarea', { name: 'message', required: '', maxlength: '5000', placeholder: t.messagePlaceholder })
  message.value = o.message ?? ''
  const email = el('input', { type: 'email', name: 'email', maxlength: '254', autocomplete: 'email' })
  const status = el('div', { class: 'status', role: 'alert' })
  const cancel = el('button', { type: 'button' }, t.cancel)
  const submit = el('button', { type: 'submit' }, t.send)
  const form = el('form', { method: 'dialog', novalidate: '' },
    el('h2', { id: 'mf-title' }, t.title),
    el('p', {}, t.intro),
    el('label', {}, t.messageLabel, message),
    el('label', {}, t.emailLabel, email),
  )

  let shot: Promise<Blob | undefined> | undefined
  let shotBox: HTMLInputElement | undefined
  if (o.screenshot !== false) {
    const thumb = el('span', { class: 'thumb', 'aria-hidden': 'true' }, t.screenshotLoading)
    shotBox = el('input', { type: 'checkbox', checked: '' })
    form.append(el('label', { class: 'shot' }, shotBox, t.screenshot, thumb))
    // Taken right away, while the page still looks like what the user is reporting. The dialog's host is filtered out.
    shot = capture(host).then(
      (b) => {
        const u = URL.createObjectURL(b)
        thumb.textContent = ''
        thumb.style.backgroundImage = `url("${u}")`
        return b
      },
      () => {
        thumb.textContent = t.screenshotFailed
        shotBox!.checked = false
        shotBox!.disabled = true
        return undefined
      },
    )
  }
  if (o.error) {
    const pre = el('pre', {}, [o.error.type, o.error.message].filter(Boolean).join(': ') + (o.error.stack ? '\n' + o.error.stack.split('\n').slice(0, 6).join('\n') : ''))
    form.append(el('details', {}, el('summary', {}, t.technical), pre))
  }
  if (o.contactEmail) {
    form.append(el('p', { class: 'contact' }, t.contact + ' ', el('a', { href: 'mailto:' + o.contactEmail }, o.contactEmail)))
  }
  form.append(status, el('div', { class: 'row' }, cancel, submit))

  const okIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/></svg>'
  const closeBtn = el('button', { type: 'button' }, t.close)
  const done = el('div', { class: 'done', hidden: '' }, el('h2', {}, t.sent), el('p', {}, t.sentText), closeBtn)
  done.insertAdjacentHTML('afterbegin', okIcon)

  dialog.append(form, done)
  root.append(dialog)
  ;(document.body ?? document.documentElement).append(host)

  return new Promise<boolean>((resolve) => {
    let sent = false
    const finish = () => {
      if (dialog.open) dialog.close()
      host.remove()
      resolve(sent)
    }
    dialog.addEventListener('close', finish)
    // Click on the backdrop closes, but not while sending or after typing (no accidental loss of text).
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog && !submit.disabled && !message.value.trim()) dialog.close()
    })
    cancel.onclick = closeBtn.onclick = () => dialog.close()
    dialog.addEventListener('cancel', (e) => {
      if (submit.disabled && !sent) e.preventDefault()
    })
    form.addEventListener('submit', async (e) => {
      e.preventDefault()
      const text = message.value.trim()
      if (!text) {
        message.focus()
        return
      }
      if (email.value && !email.checkValidity()) {
        email.focus()
        return
      }
      status.textContent = ''
      submit.disabled = cancel.disabled = true
      submit.textContent = t.sending
      try {
        const screenshot = shotBox?.checked ? await shot : undefined
        if (await o.submit({ message: text, email: email.value.trim() || undefined, screenshot })) {
          sent = true
          form.hidden = true
          done.hidden = false
          closeBtn.focus()
          return
        }
      } catch {}
      status.textContent = t.failed
      submit.disabled = cancel.disabled = false
      submit.textContent = t.send
    })
    dialog.showModal()
    message.focus()
  })
}

/**
 * Screenshot of the visible viewport as a ≤720p (1280×720 box, either orientation) WebP, or JPEG where the
 * browser can't encode WebP (Safari). Password fields and `[data-minalytics-mask]` elements are blanked.
 */
export async function capture(exclude?: Element): Promise<Blob> {
  const w = innerWidth
  const h = innerHeight
  const scale = Math.min(devicePixelRatio || 1, 1280 / Math.max(w, h), 720 / Math.min(w, h))
  const root = document.documentElement
  const bg = getComputedStyle(document.body ?? root).backgroundColor
  const canvas = await domToCanvas(root, {
    width: w,
    height: h,
    scale,
    backgroundColor: bg && bg !== 'rgba(0, 0, 0, 0)' ? bg : getComputedStyle(root).backgroundColor || '#fff',
    // Show what the user sees: shift the clone by the scroll offset. Fixed elements stay in place.
    style: { transform: `translate(${-scrollX}px, ${-scrollY}px)`, transformOrigin: '0 0' },
    filter: (n) => n !== exclude,
    onCloneEachNode: (n) => {
      if (!(n instanceof HTMLElement)) return
      if (n.hasAttribute('data-minalytics-mask') || (n instanceof HTMLInputElement && n.type === 'password')) {
        n.style.setProperty('background', '#9ca3af', 'important')
        n.style.setProperty('color', 'transparent', 'important')
        if (n instanceof HTMLInputElement) n.value = ''
        else n.textContent = ''
      }
    },
    timeout: 8000,
    workerNumber: 0,
  })
  const blob = await toBlob(canvas, 'image/webp', 0.8)
  return blob.type === 'image/webp' ? blob : toBlob(canvas, 'image/jpeg', 0.8)
}

const toBlob = (c: HTMLCanvasElement, type: string, q: number) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob'))), type, q))
