/**
 * A deliberately hostile host page: global resets, !important everywhere, a max z-index sticky header,
 * and rules that target <dialog>, <textarea> and <button> directly. The feedback dialog must look the same anyway.
 */
export const HOSTILE_CSS = `
.hostile, .hostile * { font-family: "Comic Sans MS", cursive !important; letter-spacing: .08em; text-transform: uppercase; }
.hostile button { background: hotpink !important; color: yellow !important; padding: 18px 30px !important; border: 4px dashed lime !important; }
dialog { display: none !important; background: red !important; }
textarea, input { height: 8px !important; border: 3px solid orange !important; }
*, *::before, *::after { box-sizing: content-box !important; }
.hostile header { position: sticky; top: 0; z-index: 2147483647; background: #1e3a8a; color: white; padding: 14px 20px; }
.hostile main { padding: 24px; display: grid; gap: 16px; max-width: 760px; }
.hostile .card { background: linear-gradient(135deg, #fde68a, #fca5a5); padding: 20px; border-radius: 12px; }
.hostile .tall { height: 1400px; background: repeating-linear-gradient(#f0f9ff 0 40px, #e0f2fe 40px 80px); padding: 20px; }
`

export function hostilePage(controls: HTMLElement): HTMLElement {
  const root = document.createElement('div')
  root.className = 'hostile'
  root.innerHTML = `
    <style>${HOSTILE_CSS}</style>
    <header>ACME Dashboard · sticky header with z-index 2147483647</header>
    <main>
      <div class="card"><h2>Your order #4821</h2><p>Something on this page looks broken. Use the buttons below.</p></div>
      <div class="controls"></div>
      <label>Password (masked in screenshots) <input type="password" value="hunter2hunter2"></label>
      <div class="card" data-minalytics-mask>IBAN PL61 1090 1014 0000 0712 1981 2874 (masked: data-minalytics-mask)</div>
      <div class="tall">Scroll down and open the dialog: the screenshot shows the visible part of the page.</div>
    </main>`
  root.querySelector('.controls')!.append(controls)
  return root
}

export function button(label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button')
  b.textContent = label
  b.style.marginRight = '8px'
  b.onclick = onClick
  return b
}

/** Shows what would be sent, including the screenshot. */
export function outputPanel(): { el: HTMLElement; log: (title: string, data: unknown, img?: Blob) => void } {
  const el = document.createElement('div')
  el.style.cssText = 'font:12px/1.4 ui-monospace,monospace;background:#0f172a;color:#e2e8f0;padding:12px;border-radius:8px;white-space:pre-wrap;text-transform:none;letter-spacing:0;max-height:420px;overflow:auto'
  el.textContent = 'Sent payloads appear here.'
  return {
    el,
    log(title, data, img) {
      if (el.textContent === 'Sent payloads appear here.') el.textContent = ''
      const block = document.createElement('div')
      block.style.cssText = 'border-top:1px solid #334155;padding:8px 0;font-family:ui-monospace,monospace!important;text-transform:none!important'
      block.textContent = `▶ ${title}\n${JSON.stringify(data, null, 2)}`
      if (img) {
        const i = document.createElement('img')
        i.src = URL.createObjectURL(img)
        i.style.cssText = 'display:block;max-width:100%;margin-top:6px;border:1px solid #475569'
        const meta = document.createElement('div')
        meta.textContent = `screenshot: ${img.type}, ${(img.size / 1024).toFixed(1)} KB`
        i.onload = () => (meta.textContent += `, ${i.naturalWidth}×${i.naturalHeight}`)
        block.append(meta, i)
      }
      el.prepend(block)
    },
  }
}
