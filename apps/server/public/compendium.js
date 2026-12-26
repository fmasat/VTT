// Compendio: busca en todo el contenido del Ruleset (PJ, NPC, encuentros) y lista las reglas que cita el motor con su página.
import { $, h, api, requireUser, mountUserBadge } from './session.js'
import { getSettings } from './i18n.js'
const user = await requireUser()
mountUserBadge(user)

const data = await api('/api/lancer/compendium')
const BOOK = { lancer_core: 'Core Rulebook', core: 'Core Rulebook', core_rulebook: 'Core Rulebook', encounter_content: 'Enhanced Combat', enhanced_combat: 'Enhanced Combat', pc_creation_content: 'Enhanced Combat', dustgrave_templates: 'Dustgrave', sirens_song: "Siren's Song", no_room_for_a_wallflower: 'No Room for a Wallflower', ingflame: 'InGFlame', ows: 'OWS', homebrew: 'Homebrew', long_rim: 'The Long Rim', wallflower: 'No Room for a Wallflower', ktb: 'Karrakin Trade Baronies', solstice_rain: 'Solstice Rain', dustgrave: 'Dustgrave' }
const book = (b) => { const k = String(b ?? '').replace(/^pc_content\//, ''); return BOOK[k] ?? b ?? '' }
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const kinds = [...new Set(data.items.map(x => x.kind))].sort()
$('#kind').append(...kinds.map(k => h('option', { value: k }, k)))

/** Texto plano desde el HTML de las descripciones de los LCP (DOMParser no ejecuta nada). */
const plain = (html) => new DOMParser().parseFromString(String(html), 'text/html').body.textContent ?? ''
const SKIP = new Set(['id', 'name', 'license_id', 'counters', 'integrated', 'image_url', 'icon', 'brew', 'variant', 'y_pos', 'specialty', 'other_art', '_dataset'])
function block(v, depth = 0) {
  if (v === null || v === undefined || v === '') return null
  if (typeof v !== 'object') return h('span', {}, typeof v === 'string' && /<[a-z]/i.test(v) ? plain(v) : String(v))
  if (Array.isArray(v)) {
    if (!v.length) return null
    if (v.every(x => typeof x !== 'object')) return h('span', {}, v.join(', '))
    return h('div', { class: 'cp-sub' }, ...v.map(x => h('div', { class: 'cp-item' }, x?.name ? h('strong', {}, x.name) : null, depth < 3 ? fields(x, depth + 1) : null)))
  }
  return depth < 3 ? fields(v, depth + 1) : null
}
function fields(o, depth = 0) {
  if (!o || typeof o !== 'object') return block(o, depth)
  const rows = Object.entries(o).filter(([k, v]) => !SKIP.has(k) && !k.startsWith('_') && v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length))
  return h('dl', { class: 'cp-dl' }, ...rows.flatMap(([k, v]) => [h('dt', {}, k.replace(/_/g, ' ')), h('dd', {}, block(v, depth))]))
}
async function open(x, btn) {
  for (const b of document.querySelectorAll('.cp-r.on')) b.classList.remove('on'); btn?.classList.add('on')
  const d = $('#detail'); d.replaceChildren(h('p', { class: 'muted' }, 'Cargando…'))
  try {
    const full = await api(x.url)
    d.replaceChildren(h('h2', {}, x.name), h('p', { class: 'muted' }, [x.kind, x.sub, book(x.book)].filter(Boolean).join(' · ')),
      x.page ? h('p', { class: 'small' }, h('strong', {}, `Página ${x.page}`), ` · ${book(x.book) || 'manual'}`) : h('p', { class: 'muted small' }, 'Página del manual: no está registrada en el dataset de este contenido; buscala por nombre en el libro indicado.'),
      getSettings().game === 'es' ? h('p', { class: 'tag tr-note', title: 'Original en inglés (Massif Press). Cambialo en Ajustes → Idioma de juego.' }, 'Traducción propia, no oficial') : null,
      fields(full))
  } catch (e) { d.replaceChildren(h('p', { class: 'form-err' }, e.message)) }
}
function search() {
  const q = norm($('#q').value.trim()), k = $('#kind').value
  const hits = data.items.filter(x => (!k || x.kind === k) && (!q || norm(x.name).includes(q) || norm(x.sub).includes(q)))
  $('#count').textContent = `${hits.length} resultados${hits.length > 200 ? ' (se muestran 200)' : ''}`
  $('#results').replaceChildren(...hits.slice(0, 200).map(x => { const b = h('button', { class: 'cp-r', role: 'option', onclick: () => open(x, b) }, h('strong', {}, x.name), h('span', { class: 'muted small' }, [x.kind, x.sub, book(x.book), x.page ? `p. ${x.page}` : null].filter(Boolean).join(' · '))); return b }))
}
function rules() {
  const q = norm($('#qr').value.trim()), groups = new Map()
  for (const r of data.rules) if (!q || norm(r.text).includes(q) || r.pages.some(p => p.includes(q))) { if (!groups.has(r.term)) groups.set(r.term, []); groups.get(r.term).push(r) }
  $('#rules').replaceChildren(...[...groups].map(([t, list]) => h('div', { class: 'cp-rule' }, h('h3', {}, t, ' ', ...[...new Set(list.flatMap(r => r.pages))].map(p => h('span', { class: 'tag' }, 'p. ' + p))),
    h('ul', {}, ...list.map(r => h('li', {}, r.text))))))
}
$('#q').addEventListener('input', search); $('#kind').addEventListener('change', search); $('#qr').addEventListener('input', rules)
const tab = (k) => { $('#tab-content').setAttribute('aria-selected', String(k === 'content')); $('#tab-rules').setAttribute('aria-selected', String(k === 'rules')); $('#pane-content').hidden = k !== 'content'; $('#pane-rules').hidden = k !== 'rules' }
$('#tab-content').onclick = () => tab('content'); $('#tab-rules').onclick = () => tab('rules')
const q0 = new URLSearchParams(location.search).get('q'); if (q0) $('#q').value = q0
search(); rules()
