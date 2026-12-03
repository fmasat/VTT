// Ajustes de la interfaz (tema, idioma de menús, idioma de juego) y traducción de la interfaz.
//
// La interfaz está escrita en español; en inglés se traduce con un diccionario (i18n/en.json, generado con
// tools/i18n-extract.mjs y traducido a mano). La traducción se aplica sobre el DOM: textos y atributos visibles
// (title, placeholder, aria-label, alt) de lo que ya está y de lo que se agrega después (MutationObserver).
// Coincidencia exacta tras recortar espacios, más plantillas con huecos ({0}, {1}) para textos armados con datos.
//
// Alcance: cada nodo usa el idioma de menús o el de juego. Por defecto, el de menús; dentro de [data-lang="game"]
// (y en toda la página si <body data-lang="game">, como el combate), el de juego. [translate="no"] no se toca
// (chat, journal y textos que escriben los usuarios). El contenido del sistema lo traduce el servidor.
const KEY = 'vtt-settings'
export const DEFAULT_SETTINGS = { theme: 'dark', ui: 'es', game: 'es' }

/** @returns {{theme: string, ui: string, game: string}} */
export function getSettings() {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(KEY) || '{}') } } catch { return { ...DEFAULT_SETTINGS } }
}
export function storeSettings(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* sin almacenamiento */ }
  applyTheme(s)
}
export function applyTheme(s = getSettings()) {
  document.documentElement.dataset.theme = s.theme
  document.documentElement.lang = s.ui
}

const settings = getSettings()
applyTheme(settings)

// ---- diccionario
let exact = new Map(), buckets = new Map(), loose = []
const norm = (s) => s.replace(/\s+/g, ' ').trim()
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
function compile(dict) {
  for (const [src, dst] of Object.entries(dict.strings ?? {})) if (dst) exact.set(norm(src), dst)
  for (let [src, dst] of Object.entries(dict.templates ?? {})) {
    if (!dst) continue
    const numeric = src.startsWith('#'); if (numeric) src = src.slice(1) // '#': huecos solo numéricos
    const re = new RegExp('^' + norm(src).split(/\{\d+\}/).map(esc).join(numeric ? '(\\d+)' : '(.+?)') + '$', 's')
    const order = [...src.matchAll(/\{(\d+)\}/g)].map(m => Number(m[1]))
    const pre = norm(src).split('{')[0].slice(0, 4)
    const entry = { re, dst, order }
    if (pre.length >= 2) { const b = buckets.get(pre) ?? []; b.push(entry); buckets.set(pre, b) } else loose.push(entry)
  }
  for (const b of [...buckets.values(), loose]) b.sort((x, y) => y.re.source.length - x.re.source.length)
}
const needsEn = settings.ui === 'en' || settings.game === 'en'
if (needsEn) {
  try { compile(await (await fetch('/i18n/en.json')).json()) } catch { /* sin diccionario: queda en español */ }
}

/** Traduce un texto en español al idioma pedido ('es' lo deja igual). */
export function tr(text, lang) {
  if (lang !== 'en' || text == null) return text
  const s = String(text), k = norm(s)
  if (!k || !/[A-Za-zÁ-ú]/.test(k)) return s
  const wrapWs = (out) => (s.match(/^\s*/)?.[0] ?? '') + out + (s.match(/\s*$/)?.[0] ?? '') // conserva los espacios de los bordes
  const hit = exact.get(k)
  if (hit !== undefined) return wrapWs(hit)
  for (const e of [...(buckets.get(k.slice(0, 4)) ?? []), ...loose]) {
    const m = e.re.exec(k); if (!m) continue
    const out = e.dst.replace(/\{(\d+)\}/g, (_x, n) => { const v = m[e.order.indexOf(Number(n)) + 1] ?? ''; return exact.get(norm(v)) ?? v })
    return wrapWs(out)
  }
  return s
}
const pageLang = () => document.body?.dataset.lang === 'game' ? 'game' : 'ui'
/** Idioma ('es'|'en') que corresponde a un nodo según su alcance. */
export function langOf(node) {
  const el = node.nodeType === 1 ? node : node.parentElement
  const scope = el?.closest?.('[data-lang]')?.getAttribute('data-lang') ?? pageLang()
  return scope === 'game' ? settings.game : settings.ui
}
/** Texto en el idioma de menús (para lo que no pasa por el DOM: canvas, confirm, títulos). */
export const t = (s) => tr(s, settings.ui)
/** Texto en el idioma de juego. */
export const tg = (s) => tr(s, settings.game)

// ---- DOM
const ATTRS = ['title', 'placeholder', 'aria-label', 'alt']
const done = new WeakMap() // nodo de texto → último texto puesto por nosotros
const skip = (el) => !el || el.closest('[translate="no"], script, style, textarea, [contenteditable="true"]')
function doText(n) {
  const v = n.nodeValue; if (!v || done.get(n) === v || skip(n.parentElement)) return
  const lang = langOf(n); if (lang !== 'en') return
  const out = tr(v, lang); done.set(n, out); if (out !== v) n.nodeValue = out
}
function doEl(el) {
  if (skip(el)) return
  const lang = langOf(el); if (lang !== 'en') return
  for (const a of ATTRS) { const v = el.getAttribute(a); if (v) { const out = tr(v, lang); if (out !== v) el.setAttribute(a, out) } }
  if (el.tagName === 'INPUT' && (el.type === 'button' || el.type === 'submit') && el.value) el.value = tr(el.value, lang)
  if (el.tagName === 'OPTION' || el.tagName === 'OPTGROUP') { const l = el.getAttribute('label'); if (l) el.setAttribute('label', tr(l, lang)) }
}
export function translateTree(root) {
  if (!needsEn || !root) return
  if (root.nodeType === 3) return doText(root)
  if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return
  if (root.nodeType === 1) doEl(root)
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let n = w.nextNode(); n; n = w.nextNode()) n.nodeType === 3 ? doText(n) : doEl(n)
}
if (needsEn) {
  const start = () => {
    translateTree(document.body)
    if (document.title) document.title = tr(document.title, settings.ui)
    new MutationObserver(list => {
      for (const m of list) {
        if (m.type === 'characterData') doText(m.target)
        else if (m.type === 'attributes') doEl(m.target)
        else for (const n of m.addedNodes) translateTree(n)
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS })
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start)
  // Diálogos nativos del navegador
  const wrap = (fn) => (msg, ...rest) => fn.call(window, tr(msg, settings.ui), ...rest)
  window.alert = wrap(window.alert); window.confirm = wrap(window.confirm); window.prompt = wrap(window.prompt)
}

// ---- ventana de Ajustes
const LABELS = {
  title: 'Ajustes', theme: 'Tema', dark: 'Oscuro', light: 'Claro', ui: 'Idioma de los menús', game: 'Idioma de juego',
  uiHelp: 'Pantallas, formularios y botones fuera de la partida.',
  gameHelp: 'Todo lo que aporta el sistema (reglas, armas, sistemas, NPC, entornos…) y lo que pasa en la partida: combate, registro y fichas.',
  note: 'El contenido en español es traducción propia del proyecto, no oficial. Los nombres propios (frames, armas, sistemas, talentos, clases) quedan como en el libro.',
  save: 'Guardar', cancel: 'Cancelar',
}
/**
 * Abre la ventana de Ajustes. Guarda en el servidor si hay sesión (para que el ajuste siga al usuario) y en el
 * navegador; al cambiar un idioma recarga la página.
 */
export function openSettings({ loggedIn = true } = {}) {
  const L = (k) => t(LABELS[k])
  const sel = (name, opts, val) => {
    const s = document.createElement('select'); s.name = name
    for (const [v, txt] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = txt; if (v === val) o.selected = true; s.append(o) }
    return s
  }
  const field = (label, ctl, help) => { const f = document.createElement('label'); f.className = 'field'; const sp = document.createElement('span'); sp.textContent = label; f.append(sp, ctl); if (help) { const p = document.createElement('small'); p.className = 'muted'; p.textContent = help; f.append(p) } return f }
  const cur = getSettings()
  const theme = sel('theme', [['dark', L('dark')], ['light', L('light')]], cur.theme)
  const ui = sel('ui', [['es', 'Español'], ['en', 'English']], cur.ui)
  const game = sel('game', [['es', 'Español'], ['en', 'English']], cur.game)
  theme.onchange = () => applyTheme({ ...cur, theme: theme.value }) // vista previa
  const d = document.createElement('dialog'); d.className = 'tac-dlg settings-dlg'; d.setAttribute('aria-labelledby', 'settings-title')
  const h2 = document.createElement('h2'); h2.id = 'settings-title'; h2.textContent = L('title')
  const note = document.createElement('p'); note.className = 'muted small'; note.textContent = L('note')
  const bar = document.createElement('div'); bar.className = 'bar'; bar.style.justifyContent = 'flex-end'
  const ok = document.createElement('button'); ok.className = 'primary'; ok.textContent = L('save')
  const no = document.createElement('button'); no.textContent = L('cancel')
  bar.append(no, ok)
  d.append(h2, field(L('theme'), theme), field(L('ui'), ui, L('uiHelp')), field(L('game'), game, L('gameHelp')), note, bar)
  no.onclick = () => { applyTheme(cur); d.close() }
  d.addEventListener('cancel', () => applyTheme(cur))
  d.addEventListener('close', () => d.remove())
  ok.onclick = async () => {
    const next = { theme: theme.value, ui: ui.value, game: game.value }
    if (loggedIn) {
      try { await fetch('/api/me/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(next) }) } catch { /* queda en el navegador */ }
    }
    storeSettings(next); d.close()
    if (next.ui !== cur.ui || next.game !== cur.game) location.reload()
  }
  document.body.append(d); d.showModal()
  return d
}

/** Trae los ajustes guardados en el servidor (siguen al usuario entre dispositivos). Recarga si cambió un idioma. */
export async function syncSettings() {
  try {
    const r = await fetch('/api/me/settings'); if (!r.ok) return
    const j = await r.json(), cur = getSettings()
    // Nunca guardados en el servidor (p. ej. se eligieron en el login): se suben los del navegador.
    if (!j.saved) { if (localStorage.getItem(KEY)) await fetch('/api/me/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cur) }); return }
    const s = { theme: j.theme, ui: j.ui, game: j.game }
    storeSettings(s)
    if (s.ui !== cur.ui || s.game !== cur.game) location.reload()
  } catch { /* sin conexión */ }
}
