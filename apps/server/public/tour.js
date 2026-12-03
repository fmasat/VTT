// Tour guiado: resalta partes de la pantalla con una explicación corta. Se muestra solo una vez por pantalla
// (se puede volver a abrir desde la ayuda). Los pasos cuyo elemento no está en la pantalla se saltean.
import { h } from './session.js'

const seenKey = (id) => `vtt.tour.${id}`
export const tourSeen = (id) => { try { return localStorage.getItem(seenKey(id)) === '1' } catch { return true } }

/** steps: [{ sel, title, text }] */
export function runTour(id, steps) {
  const list = steps.filter(s => { const el = document.querySelector(s.sel); return el && el.getClientRects().length })
  if (!list.length) return
  let i = 0
  const shade = h('div', { class: 'tour-ring', 'aria-hidden': 'true' })
  const box = h('div', { class: 'tour-box', role: 'dialog', 'aria-modal': 'false', 'aria-live': 'polite' })
  const done = () => { shade.remove(); box.remove(); window.removeEventListener('resize', place); document.removeEventListener('keydown', key); try { localStorage.setItem(seenKey(id), '1') } catch { /* */ } }
  const key = (e) => { if (e.key === 'Escape') done(); else if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1) }
  function place() {
    const el = document.querySelector(list[i].sel); if (!el) return done()
    const r = el.getBoundingClientRect(), pad = 6
    Object.assign(shade.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` })
    const bw = Math.min(340, innerWidth - 20)
    let x = r.right + 14, y = r.top
    if (x + bw > innerWidth - 10) x = Math.max(10, Math.min(r.left, innerWidth - bw - 10))
    if (x < r.right && x + bw > r.left) y = r.bottom + 14 > innerHeight - 160 ? Math.max(10, r.top - 170) : r.bottom + 14
    Object.assign(box.style, { left: `${x}px`, top: `${Math.max(10, Math.min(y, innerHeight - 180))}px`, width: `${bw}px` })
  }
  function go(d) { i += d; if (i < 0) i = 0; if (i >= list.length) return done(); render() }
  function render() {
    const s = list[i]
    box.replaceChildren(h('div', { class: 'tour-step muted small' }, `${i + 1} de ${list.length}`), h('h3', {}, s.title), h('p', {}, s.text),
      h('div', { class: 'actions' }, i ? h('button', { class: 'mini', onclick: () => go(-1) }, 'Anterior') : null,
        h('button', { class: 'mini primary', onclick: () => go(1) }, i === list.length - 1 ? 'Listo' : 'Siguiente'),
        h('button', { class: 'mini', onclick: done }, 'Saltar')))
    place(); box.querySelector('.primary')?.focus()
  }
  document.body.append(shade, box); window.addEventListener('resize', place); document.addEventListener('keydown', key)
  render()
}
