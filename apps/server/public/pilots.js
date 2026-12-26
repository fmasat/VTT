// Character Manager y Mech Roster (Lancer). Las reglas se ejecutan en el servidor: esta interfaz edita y muestra resultados.
import { mountModuleHeader, withCampaign, toLogin } from './session.js'
import { openSheet } from './sheet.js'
const $ = (s) => document.querySelector(s)
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (k === 'class') e.className = v
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v)
    else if (v === true) e.setAttribute(k, '')
    else if (v !== false && v != null) e.setAttribute(k, v)
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)))
  return e
}
const api = async (path, opts) => {
  const r = await fetch(path, opts && opts.body !== undefined ? { ...opts, headers: { 'content-type': 'application/json' }, body: JSON.stringify(opts.body) } : opts)
  if (r.status === 401) { toLogin(); throw new Error('Sesión vencida') }
  if (r.status === 204) return null
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(j.error || `Error ${r.status}`), { details: j.errors })
  return j
}
const uid = () => crypto.randomUUID ? crypto.randomUUID() : 'm' + Math.random().toString(16).slice(2)
const status = (msg, err = false) => { const s = $('#status'); s.textContent = msg; s.className = err ? 'err' : '' }
let timer; const later = (fn, ms = 250) => { clearTimeout(timer); timer = setTimeout(fn, ms) }
let toastTimer
function toast(msg, bad = false) { const t = $('#toast'); t.textContent = msg; t.style.background = bad ? 'var(--bad)' : ''; try { t.showPopover() } catch {} clearTimeout(toastTimer); toastTimer = setTimeout(() => { try { t.hidePopover() } catch {} }, 2200) }
/** El contenido trae HTML simple (<br>, <ul>…): se convierte a texto plano, sin inyectar marcado. */
const plain = (html) => { const d = document.createElement('div'); d.innerHTML = String(html ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|li|ul|ol)>/gi, '\n').replace(/<li>/gi, '• ').replace(/<(ul|ol)>/gi, '\n'); return (d.textContent || '').replace(/\n{3,}/g, '\n\n').trim() }
const SRC = { lancer_core: 'Core', long_rim: 'Long Rim', wallflower: 'Wallflower', ktb: 'KTB', dustgrave: 'Dustgrave', pc_creation_content: 'Enhanced Combat' }
const srcName = (s) => SRC[String(s ?? '').replace(/^pc_content\//, '')] ?? s
const isCore = (s) => srcName(s) === 'Core'
const roman = (n) => ['', 'I', 'II', 'III'][n] ?? String(n)
const sign = (n) => (n > 0 ? '+' : '') + n

const S = { c: {}, meta: null, pilot: null, id: null, val: null, avail: null, list: [], tab: 'pilot', mech: 0, onlyAvail: true }
const KINDS = { frames: 'frames', weapons: 'weapons', systems: 'systems', mods: 'mods', talents: 'talents', cbs: 'core-bonuses', skills: 'skills', backgrounds: 'backgrounds', gear: 'pilot-gear', reserves: 'reserves' }
const by = (list) => Object.fromEntries(list.map(x => [x.id, x]))
const newPilot = () => ({ name: '', callsign: '', playerName: '', status: 'ACTIVE', licenseLevel: 0, background: '', skills: [], talents: [], mechSkills: { hull: 0, agi: 0, sys: 0, eng: 0 }, licenses: [], coreBonuses: [], reserves: [], specialEquipment: [], loadout: { armor: [], weapons: [], gear: [] }, appearance: '', history: '', notes: '', mechs: [] })
const newMech = () => ({ id: uid(), name: 'Nuevo mecha', frameId: 'mf_standard_pattern_i_everest', notes: '', weapons: [], systems: [] })

// ---------- validación en vivo (servidor)
function changed() { later(validate) }
async function validate() {
  try { const v = await api('/api/lancer/pc/validate', { method: 'POST', body: S.pilot }); S.val = v; S.avail = Object.fromEntries(Object.entries(v.available).map(([k, ids]) => [k, new Set(ids)])); renderState(); if (S.tab === 'mechs' || S.tab === 'bond') renderTab() } catch (e) { status(e.message, true) }
}

// ---------- detalle de ítems
const DET = {}, DET_WAIT = {}
/** Detalle completo de un ítem (con caché). */
const getDetail = (kind, id) => DET[kind + '/' + id] ? Promise.resolve(DET[kind + '/' + id]) : (DET_WAIT[kind + '/' + id] ??= api(`/api/lancer/pc/${kind}/${encodeURIComponent(id)}`).then(d => (DET[kind + '/' + id] = d)))
/** Versión síncrona: devuelve el detalle si ya está cargado; si no, lo pide y vuelve a dibujar la pestaña al llegar. */
function det(kind, id) {
  const d = DET[kind + '/' + id]; if (d) return d
  getDetail(kind, id).then(() => renderTab()).catch(() => {}); return null
}
const KIND_PATH = { frame: 'frames', mech_weapon: 'weapons', mech_system: 'systems', weapon_mod: 'mods' }
async function showItem(kind, id) {
  const d = await getDetail(kind, id)
  $('#item-title').textContent = d.name ?? id
  const b = $('#item-body'); b.replaceChildren(); renderItem(d, b)
  $('#dlg-item').showModal()
}
/** Dibuja el detalle completo de un ítem dentro de `b`. Todo va desplegado: es lo que se viene a leer. */
/** Core stats con el formato del manual: Size/Armor, HULL, AGILITY | Save/Sensors, SYSTEMS, ENGINEERING. */
function coreStats(st, tip = (/** @type {string} */ _k) => '') {
  const row = (l, k, v, ind) => h('div', { class: 'cs-row' + (ind ? ' ind' : ''), title: tip(k) }, h('strong', {}, l + ': '), String(v ?? '-'))
  const sec = (t) => h('div', { class: 'cs-sec' }, t)
  const ta = st.tech_attack, atk = st.attack_bonus
  const more = [['Structure', st.structure], ['Stress', st.stress], atk != null ? ['Bonus de ataque', sign(atk)] : null, st.limited_bonus != null ? ['Usos Limited extra', st.limited_bonus] : null].filter(x => x && x[1] != null)
  return h('div', {}, h('div', { class: 'core-stats' },
    h('div', {}, row('Size', 'size', st.size), row('Armor', 'armor', st.armor), sec('HULL'), row('HP', 'hp', st.hp, 1), row('Repair Cap', 'repcap', st.repcap, 1), sec('AGILITY'), row('Evasion', 'evasion', st.evasion, 1), row('Speed', 'speed', st.speed, 1)),
    h('div', {}, row('Save Target', 'save', st.save), row('Sensors', 'sensor_range', st.sensor_range), sec('SYSTEMS'), row('E-Defense', 'edef', st.edef, 1), row('Tech Attack', 'tech_attack', ta == null ? '-' : sign(ta), 1), row('SP', 'sp', st.sp, 1), sec('ENGINEERING'), row('Heat Cap', 'heatcap', st.heatcap, 1))),
    more.length ? h('p', { class: 'muted cs-more' }, more.map(([l, v]) => `${l}: ${v}`).join('  ·  ')) : null)
}

function renderItem(d, b) {
  if (d.image || d.img || d.image_url) b.append(h('img', { class: 'item-img', src: d.image || d.img || d.image_url, alt: d.name ?? '', onerror: (e) => e.target.remove() }))
  const tags = (d.tags ?? []).map(t => h('span', { class: 'tag' }, (S.c.tags?.[t.id]?.name ?? t.id.replace(/^tg_/, '')).replace(/\{VAL\}/g, t.val ?? 'X') + (t.val != null && !String(S.c.tags?.[t.id]?.name ?? '').includes('{VAL}') ? ` ${t.val}` : '')))
  const line = [d.source, d.license && `${d.license} ${roman(d.license_level)}`, d.mount, d.type, d.sp != null && `${d.sp} SP`].filter(Boolean).join(' · ')
  b.append(h('p', { class: 'muted' }, line, ' ', h('span', { class: 'muted' }, `· ${srcName(d._dataset)}`)), h('div', {}, tags))
  if (d.damage || d.range) b.append(h('p', {}, [...(d.range ?? []).map(r => `${r.type} ${r.val}`), ...(d.damage ?? []).map(x => `${x.val} ${x.type}`)].join(' · ')))
  for (const pr of d.profiles ?? []) b.append(h('details', { open: true }, h('summary', {}, pr.name), h('p', {}, [...(pr.range ?? []).map(r => `${r.type} ${r.val}`), ...(pr.damage ?? []).map(x => `${x.val} ${x.type}`)].join(' · ')), pr.effect ? h('p', {}, plain(pr.effect)) : null))
  if (d.stats) { if (d.stats.hp != null) b.append(coreStats(d.stats)); else b.append(h('div', { class: 'sgrid' }, Object.entries(d.stats).map(([k, v]) => h('div', {}, h('strong', {}, k), ': ', v)))) }
  for (const k of ['effect', 'terse', 'text', 'detail']) if (d[k]) b.append(h('p', {}, plain(d[k])))
  for (const [i, r] of (d.ranks ?? []).entries()) b.append(h('details', { open: true }, h('summary', {}, `Rango ${roman(i + 1)}: ${r.name}`), h('p', {}, plain(r.description))))
  for (const t of d.traits ?? []) b.append(h('details', { open: true }, h('summary', {}, `Trait: ${t.name}`), h('p', {}, plain(t.description))))
  if (d.core_system) { const c = d.core_system; b.append(h('details', { open: true }, h('summary', {}, `Core system: ${c.name}`), c.passive_effect ? h('p', {}, plain(c.passive_effect)) : null, h('p', {}, h('strong', {}, c.active_name ?? ''), ' ', plain(c.active_effect))))}
  for (const a of d.actions ?? []) b.append(h('details', { open: true }, h('summary', {}, `${a.name ?? 'Acción'} (${a.activation ?? ''})`), h('p', {}, plain(a.detail))))
  if (d.description) b.append(h('details', { open: true }, h('summary', {}, 'Descripción'), h('p', {}, plain(d.description))))
}
const info = (kind, id) => h('button', { class: 'mini', title: 'Ver detalle', onclick: (e) => { e.preventDefault(); showItem(kind, id) } }, 'ⓘ')

// ---------- controles comunes
const field = (label, el) => h('div', { class: 'field' }, h('span', {}, label), el)
const text = (obj, key, o = {}) => h(o.area ? 'textarea' : 'input', { value: obj[key] ?? '', placeholder: o.ph ?? '', oninput: (e) => { obj[key] = e.target.value }, onchange: (e) => { obj[key] = e.target.value; changed(); if (o.rerender) renderTab() } }, o.area ? obj[key] ?? '' : null)
const num = (v, set, o = {}) => h('input', { type: 'number', value: v, min: o.min ?? 0, max: o.max, onchange: (e) => { set(Number(e.target.value)); changed(); if (o.rerender) renderTab() } })
const select = (opts, value, onchange, o = {}) => h('select', { onchange: (e) => onchange(e.target.value), ...(o.attrs ?? {}) },
  o.empty !== undefined ? h('option', { value: '' }, o.empty) : null,
  ...opts.map(x => x.group ? h('optgroup', { label: x.group }, ...x.items.map(i => h('option', { value: i.value, selected: i.value === value, disabled: i.disabled }, i.label))) : h('option', { value: x.value, selected: x.value === value, disabled: x.disabled }, x.label)))
const remove = (fn) => h('button', { class: 'danger mini', title: 'Quitar', onclick: () => { fn(); changed(); renderTab() } }, '✕')
const rankPicker = (cur, max, set) => h('span', { class: 'ranks' }, ...Array.from({ length: max }, (_, i) => h('button', { class: 'mini' + (i < cur ? ' on' : ''), onclick: () => { set(i + 1); changed(); renderTab() } }, roman(i + 1))))

// ---------- pestañas
const TABS = [['pilot', 'Piloto'], ['talents', 'Talentos'], ['licenses', 'Licencias y core bonuses'], ['gear', 'Equipo y reservas'], ['bond', 'Bond (KTB)'], ['mechs', 'Mechas']]
function renderTabs() { $('#tabs').replaceChildren(...TABS.map(([k, l]) => h('button', { role: 'tab', class: S.tab === k ? 'on' : '', 'aria-selected': S.tab === k ? 'true' : 'false', onclick: () => { S.tab = k; renderTabs(); renderTab() } }, l))) }
function renderTab() { const b = $('#tab-body'); b.replaceChildren(({ pilot: tabPilot, talents: tabTalents, licenses: tabLicenses, gear: tabGear, bond: tabBond, mechs: tabMechs })[S.tab]()) }

function tabPilot() {
  const p = S.pilot, box = h('div')
  box.append(h('div', { class: 'grid2' }, field('Nombre', text(p, 'name')), field('Callsign', text(p, 'callsign')), field('Jugador', text(p, 'playerName')),
    field('License Level (0–12)', h('div', { class: 'line' }, num(p.licenseLevel, v => p.licenseLevel = Math.max(0, Math.min(12, v)), { max: 12, rerender: true }),
      p.licenseLevel < 12 ? h('button', { class: 'mini', title: 'Asistente de subida de nivel (p. 18)', onclick: openLevelUp }, `Subir a LL${p.licenseLevel + 1}`) : null))))
  const bgs = Object.values(S.c.backgrounds)
  const isList = !!S.c.backgrounds[p.background]
  box.append(h('h3', {}, 'Background'), h('div', { class: 'grid2' },
    field('De la lista (p. 20)', select(bgs.map(b => ({ value: b.id, label: b.name })), isList ? p.background : '', v => { p.background = v; changed(); renderTab() }, { empty: '— propio —' })),
    field('O propio', h('input', { value: isList ? '' : p.background, placeholder: 'Escribe un background', oninput: (e) => { p.background = e.target.value }, onchange: () => changed() }))))
  if (isList) box.append(h('p', { class: 'muted' }, 'Triggers sugeridos: ', S.c.backgrounds[p.background].skills.map(id => S.c.skills[id]?.name ?? id).join(', ')))
  // triggers
  box.append(h('h3', {}, 'Triggers (pilot skills): +2 / +4 / +6'))
  for (const s of p.skills) box.append(h('div', { class: 'line' }, h('span', { class: 'grow' }, s.custom ? `${s.custom.name} (propio)` : S.c.skills[s.id]?.name ?? s.id, s.custom ? null : info('skills', s.id)), rankPicker(s.rank, 3, v => s.rank = v), h('span', { class: 'val' }, sign(2 * s.rank)), remove(() => p.skills.splice(p.skills.indexOf(s), 1))))
  const taken = new Set(p.skills.map(s => s.id))
  const fams = { str: 'Fuerza', dex: 'Destreza', int: 'Intelecto', cha: 'Carisma' }
  box.append(h('div', { class: 'line' }, select(Object.entries(fams).map(([f, l]) => ({ group: l, items: Object.values(S.c.skills).filter(s => s.family === f).map(s => ({ value: s.id, label: s.name, disabled: taken.has(s.id) })) })), '', v => { if (v) { p.skills.push({ id: v, rank: 1 }); changed(); renderTab() } }, { empty: 'Agregar trigger…' }),
    h('button', { onclick: () => { const n = prompt('Nombre del trigger propio'); if (n) { p.skills.push({ id: 'custom', rank: 1, custom: { name: n, description: '' } }); changed(); renderTab() } } }, 'Trigger propio')))
  // mech skills
  box.append(h('h3', {}, 'Mech skills (0–6)'), h('div', { class: 'ms' }, ...[['hull', 'HULL'], ['agi', 'AGILITY'], ['sys', 'SYSTEMS'], ['eng', 'ENGINEERING']].map(([k, l]) => field(l, num(p.mechSkills[k], v => p.mechSkills[k] = v, { max: 6 })))))
  box.append(h('h3', {}, 'Notas'), field('Apariencia', text(p, 'appearance', { area: true })), field('Historia', text(p, 'history', { area: true })), field('Notas', text(p, 'notes', { area: true })))
  return box
}

// ---------- subida de nivel (p. 18)
function openLevelUp() {
  const p = S.pilot, ll = p.licenseLevel + 1, plan = {}
  const body = $('#level-body'); body.replaceChildren()
  $('#level-title').textContent = `Subir a LL${ll}`
  const opt = (value, label, disabled = false) => ({ value, label, disabled })
  // trigger
  const trig = [{ group: 'Mejorar (+2)', items: p.skills.filter(s => s.rank < 3).map(s => opt(s.custom ? 'c:' + s.custom.name : s.id, `${s.custom?.name ?? S.c.skills[s.id]?.name ?? s.id}: +${2 * s.rank} → +${2 * s.rank + 2}`)) },
    { group: 'Nuevo a +2', items: Object.values(S.c.skills).filter(s => !p.skills.some(x => x.id === s.id)).map(s => opt(s.id, s.name)) }]
  const talentsNew = Object.values(S.c.talents).filter(t => !p.talents.some(x => x.id === t.id))
  const licNew = (S.c.licenses ?? []).filter(l => !p.licenses.some(x => x.id === l.id))
  const tname = (id) => S.c.talents[id]?.name ?? id, lname = (id) => (S.c.licenses ?? []).find(l => l.id === id)?.name ?? id
  body.append(h('p', { class: 'muted' }, 'Elegí cada mejora (p. 18). Lo que dejes sin elegir queda pendiente en el piloto para completarlo después.'),
    field('Trigger: +2 a uno existente o uno nuevo', select(trig, '', v => { if (!v) delete plan.trigger; else plan.trigger = v.startsWith('c:') ? { custom: v.slice(2) } : { id: v } }, { empty: '— elegir —' })),
    field('Mech skill +1', select([['hull', 'HULL'], ['agi', 'AGILITY'], ['sys', 'SYSTEMS'], ['eng', 'ENGINEERING']].map(([k, l]) => opt(k, `${l} ${p.mechSkills[k]} → ${p.mechSkills[k] + 1}`, p.mechSkills[k] >= 6)), '', v => { if (v) plan.mechSkill = v; else delete plan.mechSkill }, { empty: '— elegir —' })),
    field('Talento: +1 rango o uno nuevo', select([{ group: 'Subir rango', items: p.talents.map(t => opt(t.id, `${tname(t.id)} ${roman(t.rank)} → ${roman(t.rank + 1)}`, t.rank >= Math.min(3, S.c.talents[t.id]?.ranks?.length ?? 3))) },
      { group: 'Nuevo (rango I)', items: talentsNew.map(t => opt(t.id, t.name)) }], '', v => { if (v) plan.talent = v; else delete plan.talent }, { empty: '— elegir —' })),
    field('Licencia: +1 rango', select([{ group: 'Subir rango', items: p.licenses.map(l => opt(l.id, `${lname(l.id)} ${roman(l.rank)} → ${roman(l.rank + 1)}`, l.rank >= 3)) },
      { group: 'Nueva (rango I)', items: licNew.map(l => opt(l.id, `${l.manufacturer} ${l.name}`)) }], '', v => { if (v) plan.license = v; else delete plan.license }, { empty: '— elegir —' })))
  if (ll % 3 === 0) body.append(field(`Core bonus nuevo (LL${ll})`, select(Object.values(S.c.cbs).filter(c => !p.coreBonuses.includes(c.id)).map(c => opt(c.id, `${c.manufacturer} · ${c.name}`)), '', v => { if (v) plan.coreBonus = v; else delete plan.coreBonus }, { empty: '— elegir —' })))
  // reasignación (una, opcional)
  const rbox = h('div')
  const drawRealloc = (kind) => {
    rbox.replaceChildren(); if (!kind) { delete plan.realloc; return }
    plan.realloc = { kind, from: '', to: '' }
    const src = kind === 'talent' ? p.talents.map(t => opt(t.id, `${tname(t.id)} (${roman(t.rank)})`)) : kind === 'license' ? p.licenses.map(l => opt(l.id, `${lname(l.id)} (${roman(l.rank)})`)) : p.coreBonuses.map(id => opt(id, S.c.cbs[id]?.name ?? id))
    const dst = kind === 'talent' ? Object.values(S.c.talents).map(t => opt(t.id, t.name)) : kind === 'license' ? (S.c.licenses ?? []).map(l => opt(l.id, `${l.manufacturer} ${l.name}`)) : Object.values(S.c.cbs).filter(c => !p.coreBonuses.includes(c.id)).map(c => opt(c.id, `${c.manufacturer} · ${c.name}`))
    rbox.append(h('div', { class: 'grid2' }, field('Desde', select(src, '', v => { plan.realloc.from = v }, { empty: '— elegir —' })), field('Hacia', select(dst, '', v => { plan.realloc.to = v }, { empty: '— elegir —' }))))
    if (kind === 'license') rbox.append(h('p', { class: 'muted small' }, 'Si así dejás de calificar para un core bonus, hay que reemplazarlo (p. 18): queda marcado como error para corregirlo.'))
  }
  body.append(h('h3', {}, 'Reasignar (opcional, una)'), field('Tipo', select([opt('talent', 'Todos los rangos de un talento a otro'), opt('license', 'Todos los rangos de una licencia a otra'), opt('core_bonus', 'Cambiar un core bonus')], '', drawRealloc, { empty: '— nada —' })), rbox)
  const out = h('p', { class: 'muted', role: 'status' })
  body.append(h('div', { class: 'line' }, h('button', { class: 'primary', onclick: async () => {
    if (plan.realloc && (!plan.realloc.from || !plan.realloc.to)) delete plan.realloc
    try {
      const r = await api('/api/lancer/pc/level-up', { method: 'POST', body: { pilot: p, plan } })
      S.pilot = r.pilot; $('#dlg-level').close(); renderTab(); validate()
      toast(`LL${ll}: ${r.notes.join(' · ') || 'sin elecciones; completalas en las pestañas'}`)
    } catch (e) { out.textContent = e.message; out.className = 'form-err' }
  } }, `Aplicar LL${ll}`), out))
  $('#dlg-level').showModal()
}

// ---------- armas configurables (Prototype Weapon del Engineer)
/** Tirada de dados simple ("1d6+2", "2d6"): propone el valor y el jugador lo puede cambiar. */
function rollExpr(expr) {
  const m = /^(\d*)d(\d+)([+-]\d+)?$/i.exec(String(expr).replace(/\s+/g, '')); if (!m) return null
  const n = Number(m[1] || 1), f = Number(m[2]), rolls = Array.from({ length: n }, () => 1 + Math.floor(Math.random() * f))
  return { total: rolls.reduce((a, b) => a + b, 0) + Number(m[3] || 0), rolls }
}
function weaponConfigEditor(w, wd) {
  const spec = wd.config, cfg = (w.config ??= {}), box = h('div', { class: 'wcfg' })
  if (spec.weaponTypes) box.append(select(spec.weaponTypes.map(t => ({ value: t, label: `${t} (${t === 'Melee' ? 'Threat 1' : 'Range 10'})` })), cfg.weaponType ?? '', v => { if (v) cfg.weaponType = v; else delete cfg.weaponType; changed() }, { empty: 'Tipo de arma…' }))
  if (spec.dice) {
    const inp = h('input', { type: 'number', min: 0, max: 99, value: cfg.maxUses ?? '', placeholder: spec.dice, style: 'width:5em', 'aria-label': `Usos LIMITED (${spec.dice})`, onchange: (e) => { if (e.target.value === '') delete cfg.maxUses; else cfg.maxUses = Number(e.target.value); changed() } })
    box.append(h('label', { class: 'small' }, `Usos (${spec.dice}) `, inp), h('button', { class: 'mini', title: 'Tira y propone el resultado; lo podés cambiar', onclick: () => { const r = rollExpr(spec.dice); if (!r) return; cfg.maxUses = r.total; inp.value = String(r.total); changed(); toast(`${spec.dice}: ${r.rolls.join(' + ')} → ${r.total}`) } }, 'Tirar'))
  }
  if (spec.tweaks) {
    const sel = new Set(cfg.tweaks ?? [])
    box.append(h('div', { class: 'small' }, `Mejoras (elegí ${spec.tweaks.choose}): `, ...spec.tweaks.options.map(o => h('label', { title: o.text }, h('input', { type: 'checkbox', checked: sel.has(o.id), onchange: (e) => { if (e.target.checked) sel.add(o.id); else sel.delete(o.id); cfg.tweaks = [...sel]; changed() } }), ' ', o.name, ' '))))
  }
  return box
}

// ---------- Bond (KTB)
const newClock = (title, segments) => ({ id: uid(), title, description: '', resolution: '', segments, progress: 0, linear: false, gmOnly: false })
/** Reloj editable: título, segmentos y progreso con un clic por segmento. */
function clockEditor(c, onRemove) {
  const segs = h('span', { class: 'clock-segs', role: 'group', 'aria-label': `Progreso ${c.progress} de ${c.segments}` }, ...Array.from({ length: c.segments }, (_, i) =>
    h('button', { class: 'mini' + (i < c.progress ? ' on' : ''), title: `${i + 1}/${c.segments}`, onclick: () => { c.progress = c.progress === i + 1 ? i : i + 1; changed(); renderTab() } }, i < c.progress ? '■' : '□')))
  return h('div', { class: 'line' }, h('input', { value: c.title, 'aria-label': 'Título', onchange: (e) => { c.title = e.target.value; changed() } }),
    h('label', { class: 'small' }, 'Segmentos ', h('input', { type: 'number', min: 2, max: 20, value: c.segments, style: 'width:4em', onchange: (e) => { c.segments = Math.max(2, Math.min(20, Number(e.target.value) || 4)); c.progress = Math.min(c.progress, c.segments); changed(); renderTab() } })),
    segs, remove(onRemove))
}
function tabBond() {
  const p = S.pilot, box = h('div'), bonds = Object.values(S.c.bonds)
  box.append(h('p', { class: 'muted' }, 'Bonds de Karrakin Trade Baronies (datos oficiales de Massif). Las reglas de avance (poderes por LL, XP, stress y cargas) siguen a COMP/CON: el libro de KTB no está en la biblioteca, así que solo avisan y siempre se pueden editar a mano.'))
  box.append(field('Bond', select(bonds.map(b => ({ value: b.id, label: b.name })), p.bond?.bondId ?? '', v => {
    if (!v) delete p.bond
    else if (!p.bond || confirm('Cambiar de bond borra los poderes y respuestas elegidos. ¿Seguir?')) {
      const b = S.c.bonds[v]
      p.bond = { bondId: v, xp: 0, stress: 0, maxStress: 8, powerSelections: 0, isBroken: false, answers: (b.questions ?? []).map(() => ''), minorIdeal: '', powers: [], burdens: [], clocks: [] }
    }
    changed(); renderTab()
  }, { empty: '— sin bond —' })))
  const b = p.bond && S.c.bonds[p.bond.bondId]; if (!b) return box
  const bs = p.bond, st = S.val?.bond
  // ideales
  box.append(h('h3', {}, 'Ideales'), h('p', { class: 'muted small' }, 'Mayores (todos):'), h('ul', {}, ...(b.major_ideals ?? []).map(x => h('li', {}, x))),
    field('Ideal menor', select((b.minor_ideals ?? []).map(x => ({ value: x, label: x })), bs.minorIdeal, v => { bs.minorIdeal = v; changed() }, { empty: '— elegí uno —' })))
  // preguntas
  box.append(h('h3', {}, 'Preguntas'))
  ;(b.questions ?? []).forEach((q, i) => {
    const list = 'bq-' + i
    box.append(field(q.question, h('div', { class: 'bond-q' }, h('input', { list, value: bs.answers[i] ?? '', placeholder: 'Elegí una opción o escribí la tuya', onchange: (e) => { bs.answers[i] = e.target.value; changed() } }),
      h('datalist', { id: list }, ...(q.options ?? []).map(o => h('option', { value: o }))))))
  })
  // XP, stress
  const lvlUp = h('button', { disabled: bs.xp < 8, title: 'COMP/CON: con 8 XP se vuelve a 0 y se gana una selección de poder', onclick: () => { bs.xp = 0; bs.powerSelections++; changed(); renderTab(); toast('Ganaste una selección de poder') } }, 'Canjear 8 XP por un poder')
  const burden = h('button', { disabled: bs.stress < bs.maxStress || bs.burdens.length >= 3, title: 'COMP/CON: al llegar al máximo de stress, vuelve a 0 y se agrega una carga (4, 6 y 10 segmentos)', onclick: () => {
    const name = prompt('Nombre de la carga'); if (name === null) return
    bs.stress = 0; bs.burdens.push(newClock(name || 'Carga', [4, 6, 10][bs.burdens.length] ?? 10)); changed(); renderTab() } }, 'Agregar carga (stress al máximo)')
  box.append(h('h3', {}, 'XP y stress'), h('div', { class: 'grid2' },
    field('XP (0–8)', num(bs.xp, v => bs.xp = Math.max(0, Math.min(8, v)), { max: 8, rerender: true })),
    field('Selecciones de poder ganadas', num(bs.powerSelections, v => bs.powerSelections = Math.max(0, v), { rerender: true })),
    field(`Stress (0–${bs.maxStress})`, num(bs.stress, v => bs.stress = Math.max(0, Math.min(bs.maxStress, v)), { max: bs.maxStress, rerender: true })),
    field('Stress máximo', num(bs.maxStress, v => bs.maxStress = Math.max(1, Math.min(20, v)), { min: 1, max: 20, rerender: true }))),
    h('div', { class: 'line' }, lvlUp, burden, h('label', {}, h('input', { type: 'checkbox', checked: bs.isBroken, onchange: (e) => { bs.isBroken = e.target.checked; changed() } }), ' Quebrado (broken)')))
  // poderes
  const has = (name, origin) => bs.powers.some(x => x.name === name && x.origin === origin)
  box.append(h('h3', {}, 'Poderes'), st ? h('p', { class: 'muted small' }, `Elegidos ${st.counted} de ${st.expected} (referencia COMP/CON; el poder veteran no cuenta).`) : null)
  for (const x of bs.powers) {
    const pw = (S.c.bonds[x.origin]?.powers ?? []).find(y => y.name === x.name)
    box.append(h('div', { class: 'rank-card' }, h('div', { class: 'line' }, h('strong', { class: 'grow' }, x.name, pw?.veteran ? ' (veteran)' : '', pw?.master ? ' (master)' : '', x.origin !== bs.bondId ? ` · de ${S.c.bonds[x.origin]?.name ?? x.origin}` : '', pw?.frequency ? ` · ${pw.frequency}` : ''),
      remove(() => bs.powers.splice(bs.powers.indexOf(x), 1))), pw ? h('p', { class: 'small' }, plain(pw.description)) : null))
  }
  const opt = (bond) => (bond.powers ?? []).filter(x => !has(x.name, bond.id)).map(x => {
    const why = st?.eligibility?.[bond.id + '|' + x.name]
    return { value: bond.id + '|' + x.name, label: `${x.name}${x.veteran ? ' (veteran)' : ''}${x.master ? ' (master)' : ''}${why ? ' — no disponible' : ''}`, disabled: !!why && !S.free }
  })
  const add = (v) => { if (!v) return; const [origin, ...n] = v.split('|'); bs.powers.push({ name: n.join('|'), origin }); changed(); renderTab() }
  box.append(h('div', { class: 'line' }, select([{ group: b.name, items: opt(b) }, ...bonds.filter(o => o.id !== b.id).map(o => ({ group: `Otro bond: ${o.name}`, items: opt(o) }))], '', add, { empty: '— agregar poder —' }),
    h('label', { class: 'small', title: 'Permite elegir poderes aunque no cumplan el prerrequisito (decisión del GM)' }, h('input', { type: 'checkbox', checked: !!S.free, onchange: (e) => { S.free = e.target.checked; renderTab() } }), ' Ignorar prerrequisitos (GM)')))
  // motivos
  const blocked = (b.powers ?? []).filter(x => !has(x.name, b.id) && st?.eligibility?.[b.id + '|' + x.name])
  if (blocked.length) box.append(h('details', {}, h('summary', {}, `Poderes de ${b.name} no disponibles todavía (${blocked.length})`), h('ul', {}, ...blocked.map(x => h('li', {}, h('strong', {}, x.name), ': ', st.eligibility[b.id + '|' + x.name])))))
  // burdens y relojes
  box.append(h('h3', {}, 'Cargas'), ...bs.burdens.map(c => clockEditor(c, () => bs.burdens.splice(bs.burdens.indexOf(c), 1))),
    h('h3', {}, 'Relojes'), ...bs.clocks.map(c => clockEditor(c, () => bs.clocks.splice(bs.clocks.indexOf(c), 1))),
    h('button', { onclick: () => { bs.clocks.push(newClock('Nuevo reloj', 6)); changed(); renderTab() } }, 'Agregar reloj'))
  return box
}

function tabTalents() {
  const p = S.pilot, box = h('div')
  box.append(h('p', { class: 'muted' }, 'LL0: tres talentos de rango I; cada LL suma un rango (p. 34). Los rangos en gris todavía no están desbloqueados.'))
  for (const t of p.talents) {
    const s = S.c.talents[t.id], d = det('talents', t.id), n = Math.min(3, s?.ranks?.length ?? 3)
    const card = h('div', { class: 'talent' },
      h('div', { class: 'line' }, h('span', { class: 'grow' }, h('strong', {}, s?.name ?? t.id), info('talents', t.id), s?.terse ? h('div', { class: 'muted small' }, s.terse) : null), rankPicker(t.rank, n, v => t.rank = v), remove(() => p.talents.splice(p.talents.indexOf(t), 1))))
    for (let i = 0; i < n; i++) {
      const r = d?.ranks?.[i]
      card.append(h('div', { class: 'rank-card' + (i < t.rank ? '' : ' locked'), title: i < t.rank ? 'Desbloqueado' : 'Aún no desbloqueado' },
        h('strong', {}, `${roman(i + 1)} · ${r?.name ?? s?.ranks?.[i] ?? ''}`), r ? h('p', {}, plain(r.description)) : h('p', { class: 'muted' }, 'Cargando…')))
    }
    box.append(card)
  }
  const have = new Set(p.talents.map(t => t.id))
  box.append(select(Object.values(S.c.talents).map(t => ({ value: t.id, label: `${t.name}${isCore(t.source) ? '' : ` (${srcName(t.source)})`}`, disabled: have.has(t.id) })), '', v => { if (v) { p.talents.push({ id: v, rank: 1 }); changed(); renderTab() } }, { empty: 'Agregar talento…' }))
  return box
}

function tabLicenses() {
  const p = S.pilot, box = h('div')
  box.append(h('p', { class: 'muted' }, 'Un rango por LL; los rangos se compran en orden. El rango II da el frame (p. 30).'))
  const byMan = {}
  for (const l of S.c.licenses) (byMan[l.manufacturer] ??= []).push(l)
  for (const [man, list] of Object.entries(byMan)) {
    const d = h('details', { open: list.some(l => p.licenses.some(x => x.id === l.id)) }, h('summary', {}, man, ' ', h('span', { class: 'muted' }, `· ${p.licenses.filter(x => list.some(l => l.id === x.id)).reduce((a, x) => a + x.rank, 0)} rangos`)))
    for (const l of list) {
      const cur = p.licenses.find(x => x.id === l.id)?.rank ?? 0
      d.append(h('div', { class: 'line' }, h('span', { class: 'grow' }, h('button', { class: 'linkbtn', title: 'Ver el detalle completo de la licencia', onclick: () => showLicense(l) }, l.name), isCore(l.source) ? null : h('span', { class: 'tag' }, srcName(l.source)), h('br'),
        h('small', { class: 'muted' }, [1, 2, 3].map(r => `${roman(r)}: ${l.ranks[r].map(i => i.name).join(', ')}`).join('  ·  '))),
        h('span', { class: 'ranks' }, ...[1, 2, 3].map(r => h('button', { class: 'mini' + (r <= cur ? ' on' : ''), onclick: () => { const i = p.licenses.findIndex(x => x.id === l.id); const nr = cur === r ? r - 1 : r; if (nr === 0) p.licenses.splice(i, 1); else if (i >= 0) p.licenses[i].rank = nr; else p.licenses.push({ id: l.id, rank: nr }); changed(); renderTab() } }, roman(r))))))
    }
    box.append(d)
  }
  box.append(h('h3', {}, 'Core bonuses'), h('p', { class: 'muted' }, 'Uno cada 3 LL. GMS siempre; otro fabricante: 3 rangos de licencia por bonus (p. 34).'))
  for (const id of p.coreBonuses) { const c = S.c.cbs[id]; box.append(h('div', { class: 'line' }, h('span', { class: 'grow' }, `${c?.name ?? id} `, h('span', { class: 'tag' }, c?.manufacturer ?? ''), info('core-bonuses', id), h('br'), h('small', { class: 'muted' }, plain(c?.effect))), remove(() => p.coreBonuses.splice(p.coreBonuses.indexOf(id), 1)))) }
  const groups = {}; for (const c of Object.values(S.c.cbs)) (groups[c.manufacturer] ??= []).push(c)
  box.append(select(Object.entries(groups).map(([g, items]) => ({ group: g, items: items.map(c => ({ value: c.id, label: c.name, disabled: p.coreBonuses.includes(c.id) })) })), '', v => { if (v) { p.coreBonuses.push(v); changed(); renderTab() } }, { empty: 'Agregar core bonus…' }))
  return box
}

function tabGear() {
  const p = S.pilot, box = h('div'), gear = Object.values(S.c.gear)
  const label = (g) => `${g.name}${g.brief ? ` (${g.brief})` : ''}${isCore(g.source) ? '' : ` · ${srcName(g.source)}`}`
  /** Una casilla del loadout: armadura (1), armas de piloto (2) y equipo (3), como en Comp/Con. */
  const slot = (title, key, type, i) => {
    const arr = p.loadout[key], x = arr[i], id = x == null ? null : typeof x === 'string' ? x : x.id, g = id ? S.c.gear[id] : null
    const needsType = (g?.tags ?? []).some(t => t.id === 'tg_set_damage_type')
    const card = h('div', { class: 'slot-card' + (g ? '' : ' empty') }, h('div', { class: 'slot-head' }, title, g ? h('span', { class: 'slot-tools' }, info('pilot-gear', id), remove(() => arr.splice(i, 1))) : null))
    const pick = select(gear.filter(q => q.type === type).map(q => ({ value: q.id, label: label(q), disabled: key === 'gear' && arr.some((y, j) => j !== i && y === q.id) })), id ?? '', v => {
      if (!v) { if (g) arr.splice(i, 1) } else if (g) arr[i] = key === 'weapons' ? { id: v } : v
      else arr.push(key === 'weapons' ? { id: v } : v)
      changed(); renderTab() }, { empty: g ? '— vaciar —' : '— vacío —' })
    card.append(pick)
    if (g) {
      if (g.brief) card.append(h('div', { class: 'slot-stats' }, g.brief))
      const dd = det('pilot-gear', id); const nar = h('div', { class: 'slot-detail' }); if (dd) renderItem(dd, nar); else nar.append(h('p', { class: 'muted' }, 'Cargando…')); card.append(nar)
      if (needsType) card.append(select(['Kinetic', 'Explosive', 'Energy'].map(t => ({ value: t, label: t })), x.damageType ?? '', v => { x.damageType = v; changed() }, { empty: 'Tipo de daño…' }))
    }
    return card
  }
  box.append(h('h3', {}, 'Loadout de piloto'), h('div', { class: 'loadout' },
    slot('Armadura de piloto', 'armor', 'Armor', 0), slot('Arma de piloto', 'weapons', 'Weapon', 0), slot('Arma de piloto', 'weapons', 'Weapon', 1),
    slot('Equipo de piloto', 'gear', 'Gear', 0), slot('Equipo de piloto', 'gear', 'Gear', 1), slot('Equipo de piloto', 'gear', 'Gear', 2)))
  box.append(h('h3', {}, 'Reservas'), h('p', { class: 'muted' }, 'Las de Enhanced Combat se usan una vez por misión y se pierden al terminarla.'))
  p.reserves.forEach((id, i) => { const r = S.c.reserves[id]; box.append(h('div', { class: 'line' }, h('span', { class: 'grow' }, r?.name ?? id, ' ', h('span', { class: 'tag' }, srcName(r?.source)), info('reserves', id)), remove(() => p.reserves.splice(i, 1)))) })
  const rg = {}; for (const r of Object.values(S.c.reserves)) (rg[srcName(r.source)] ??= []).push(r)
  box.append(select(Object.entries(rg).map(([g, items]) => ({ group: g, items: items.map(r => ({ value: r.id, label: r.name })) })), '', v => { if (v) { p.reserves.push(v); changed(); renderTab() } }, { empty: 'Agregar reserva…' }))
  box.append(h('h3', {}, 'Equipo especial otorgado por el GM'), h('p', { class: 'muted' }, 'Exóticos u otros ítems fuera de licencia. Quedan disponibles sin licencia.'))
  p.specialEquipment.forEach((id, i) => box.append(h('div', { class: 'line' }, h('span', { class: 'grow' }, S.c.weapons[id]?.name ?? S.c.systems[id]?.name ?? S.c.mods[id]?.name ?? S.c.frames[id]?.name ?? S.c.gear[id]?.name ?? id), remove(() => p.specialEquipment.splice(i, 1)))))
  const exo = [...Object.values(S.c.weapons), ...Object.values(S.c.systems), ...Object.values(S.c.frames), ...Object.values(S.c.mods)].filter(x => !p.specialEquipment.includes(x.id))
  box.append(select([{ group: 'Exóticos', items: exo.filter(x => x.manufacturer === 'EXOTIC').map(x => ({ value: x.id, label: x.name })) }, { group: 'Otros', items: exo.filter(x => x.manufacturer !== 'EXOTIC').map(x => ({ value: x.id, label: `${x.name} (${x.manufacturer ?? x.source})` })) }], '', v => { if (v) { p.specialEquipment.push(v); changed(); renderTab() } }, { empty: 'Otorgar ítem…' }))
  return box
}

/** Detalle completo de una licencia: cada rango con todo lo que desbloquea (armas, sistemas, frame, mods). */
async function showLicense(l) {
  $('#lic-title').textContent = `${l.name} · ${l.manufacturer}`
  const b = $('#lic-body'); b.replaceChildren(h('p', { class: 'muted' }, 'Cargando…')); $('#dlg-lic').showModal()
  const have = S.pilot.licenses.find(x => x.id === l.id)?.rank ?? 0
  const all = await Promise.all([1, 2, 3].map(async r => ({ r, items: await Promise.all((l.ranks[r] ?? []).map(async it => ({ it, r, d: await getDetail(KIND_PATH[it.kind] ?? it.kind, it.id).catch(() => null) }))) })))
  b.replaceChildren(h('p', { class: 'muted' }, have ? `Este piloto tiene hasta el rango ${roman(have)}.` : 'Este piloto no tiene rangos de esta licencia.'))
  const frames = all.flatMap(x => x.items).filter(x => x.it.kind === 'frame')
  if (frames.length) {
    b.append(h('h3', { class: 'lic-rank' }, frames.length > 1 ? 'Frames de la licencia' : 'Frame'))
    const tabs = h('div', { class: 'tabs' }), view = h('div', { class: 'lic-item' })
    const draw = (i) => {
      tabs.replaceChildren(...frames.map((f, j) => h('button', { class: j === i ? 'on' : '', onclick: () => draw(j) }, f.it.name)))
      view.replaceChildren(); view.className = 'lic-item' + (frames[i].r <= have ? '' : ' locked')
      const { d, it } = frames[i]; if (!d) return view.append(h('p', { class: 'muted' }, 'Sin detalle disponible.'))
      view.append(h('div', { class: 'lic-head' }, h('strong', {}, it.name), h('span', { class: 'tag' }, (d.mechtype ?? []).join(' / ')), h('span', { class: 'tag' }, `Rango ${roman(frames[i].r)}`)))
      renderItem({ ...d, description: d.description }, view)
    }
    b.append(tabs, view); draw(0)
  }
  for (const { r, items } of all) {
    const rest = items.filter(x => x.it.kind !== 'frame'); if (!rest.length) continue
    b.append(h('h3', { class: 'lic-rank' + (r <= have ? '' : ' locked') }, `Armas y sistemas · Rango ${roman(r)}`, r <= have ? h('span', { class: 'tag ok' }, 'desbloqueado') : null))
    for (const { it, d } of rest) {
      const card = h('div', { class: 'lic-item' + (r <= have ? '' : ' locked') }, h('div', { class: 'lic-head' }, h('strong', {}, it.name), h('span', { class: 'tag' }, ({ mech_weapon: 'Arma', mech_system: 'Sistema', weapon_mod: 'Mod' })[it.kind] ?? it.kind)))
      if (d) renderItem(d, card); else card.append(h('p', { class: 'muted' }, 'Sin detalle disponible.'))
      b.append(card)
    }
  }
}

// ---------- mechas
const FITS = { Main: [['Main', 'Auxiliary']], Heavy: [['Superheavy', 'Heavy', 'Main', 'Auxiliary']], 'Aux/Aux': [['Auxiliary'], ['Auxiliary']], 'Main/Aux': [['Main', 'Auxiliary'], ['Auxiliary']], Flex: [['Main', 'Auxiliary'], ['Auxiliary']], Aux: [['Auxiliary']] }
const ok = (kind, id) => !S.avail || S.avail[kind]?.has(id)
/** Orden del selector de armas: GMS primero, luego fabricante y licencia; dentro, tamaño (Aux → Superheavy), Melee, CQB, a distancia y nombre. */
const W_SIZE = ['Auxiliary', 'Main', 'Heavy', 'Superheavy'], W_TYPE = ['Melee', 'CQB', 'Rifle', 'Cannon', 'Launcher', 'Nexus']
const rankOf = (list, v) => { const i = list.indexOf(v); return i < 0 ? list.length : i }
const wLic = (x) => !x.license || x.license === 'GMS' ? [x.manufacturer && x.manufacturer !== 'GMS' ? x.manufacturer : 'GMS'] : [x.manufacturer ?? '?', x.license]
const byWeaponOrder = (a, b) => { const la = wLic(a), lb = wLic(b); return (la[0] === 'GMS' ? 0 : 1) - (lb[0] === 'GMS' ? 0 : 1) || la.join('|').localeCompare(lb.join('|')) || bySizeType(a, b) }
const bySizeType = (a, b) => rankOf(W_SIZE, a.mount) - rankOf(W_SIZE, b.mount) || rankOf(W_TYPE, a.type) - rankOf(W_TYPE, b.type) || a.name.localeCompare(b.name)
/** Arte propio para el token del mecha y de sus desplegables/drones (opcional; si no, se usa el de la app). */
function tokensSection(m, dv) {
  const box = h('div', { class: 'tokens-sec' }, h('h3', {}, 'Tokens'))
  if (!S.id) { box.append(h('p', { class: 'muted' }, 'Guardá el personaje para poder subir arte propio.')); return box }
  if (S.artFor !== S.id) { S.artFor = S.id; S.art = {}; api(`/api/pilots/${S.id}/art`).then(r => { S.art = r; renderTab() }).catch(() => {}) }
  const url = (slot) => S.art?.[slot] ? `/api/pilots/${S.id}/art/${encodeURIComponent(slot)}?v=${encodeURIComponent(S.art[slot].updatedAt)}` : null
  const slotRow = (slot, label, fallback) => {
    const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', hidden: true, onchange: async (e) => {
      const f = e.target.files?.[0]; e.target.value = ''; if (!f) return
      try { const r = await fetch(`/api/pilots/${S.id}/art/${encodeURIComponent(slot)}`, { method: 'PUT', headers: { 'content-type': f.type || 'image/png' }, body: f, credentials: 'same-origin' }); const j = await r.json(); if (!r.ok) throw new Error(j.error); S.art = j; renderTab(); status('Arte guardado') } catch (err) { status(err.message, true) } } })
    const src = url(slot) ?? fallback
    return h('div', { class: 'tok-row' }, src ? h('img', { src, alt: '', class: 'tok-prev' }) : h('span', { class: 'tok-prev empty' }, '—'),
      h('div', { class: 'grow' }, h('strong', {}, label), h('div', { class: 'muted small' }, url(slot) ? 'Arte propio' : fallback ? 'Arte de la app' : 'Sin arte: se dibuja la forma con el nombre')),
      h('label', { class: 'btn mini' }, input, url(slot) ? 'Cambiar' : 'Subir imagen'),
      url(slot) ? h('button', { class: 'mini', onclick: async () => { try { S.art = await api(`/api/pilots/${S.id}/art/${encodeURIComponent(slot)}`, { method: 'DELETE' }); renderTab() } catch (err) { status(err.message, true) } } }, 'Usar el de la app') : null)
  }
  box.append(h('p', { class: 'muted small' }, 'PNG, JPEG, WebP o GIF de hasta 2048 px y 4 MB. Mejor con fondo transparente: se recorta a la forma del SIZE.'),
    slotRow(`mech:${m.id}`, `Mecha: ${m.name}`, `/tokens/frames/${m.frameId}.png`))
  const deps = [...m.systems.map(id => S.c.systems[id]).filter(Boolean), ...(dv?.integratedSystems ?? []).map(x => S.c.systems[x.id] ?? x)]
    .filter((x, i, a) => a.findIndex(y => y.id === x.id) === i && (x.tags ?? []).some(t => t.id === 'tg_deployable' || t.id === 'tg_drone'))
  for (const d of deps) box.append(slotRow(`dep:${d.id}`, `${(d.tags ?? []).some(t => t.id === 'tg_drone') ? 'Dron' : 'Desplegable'}: ${d.name}`, null))
  if (!deps.length) box.append(h('p', { class: 'muted small' }, 'Este mecha no tiene sistemas con drones ni desplegables.'))
  return box
}
/** Loadouts del mecha (como en COMP/CON): el activo se edita abajo; los guardados se activan intercambiándolos. */
function loadoutBar(m) {
  const take = () => ({ weapons: m.weapons, systems: m.systems, retrofitMount: m.retrofitMount, stabilizedMount: m.stabilizedMount })
  const put = (l) => { m.weapons = l.weapons; m.systems = l.systems; if (l.retrofitMount) m.retrofitMount = l.retrofitMount; else delete m.retrofitMount; if (l.stabilizedMount) m.stabilizedMount = l.stabilizedMount; else delete m.stabilizedMount }
  const alts = m.loadouts ?? []
  const activate = (l) => { const cur = { id: uid(), name: m.loadoutName || 'Primary', ...structuredClone(take()) }; put(structuredClone(l)); m.loadoutName = l.name; m.loadouts = alts.filter(x => x !== l).concat(cur); changed(); renderTab() }
  return h('div', { class: 'line loadouts', role: 'group', 'aria-label': 'Loadouts' },
    h('span', { class: 'muted small' }, 'Loadout: '),
    h('input', { value: m.loadoutName || 'Primary', 'aria-label': 'Nombre del loadout activo', style: 'width:10em', onchange: (e) => { m.loadoutName = e.target.value.trim() || 'Primary'; changed() } }),
    ...alts.map(l => h('span', { class: 'tag' }, l.name, ' ', h('button', { class: 'mini', title: 'Usar este loadout', onclick: () => activate(l) }, 'Activar'), h('button', { class: 'mini danger', title: 'Borrar', onclick: () => { if (confirm(`¿Borrar el loadout ${l.name}?`)) { m.loadouts = alts.filter(x => x !== l); if (!m.loadouts.length) delete m.loadouts; changed(); renderTab() } } }, '✕'))),
    h('button', { class: 'mini', title: 'Guarda una copia del loadout activo para armar otra variante', onclick: () => { const n = prompt('Nombre del nuevo loadout', `Loadout ${alts.length + 2}`); if (!n) return; m.loadouts = alts.concat({ id: uid(), name: n.trim() || 'Loadout', ...structuredClone(take()) }); changed(); renderTab() } }, '+ Loadout'))
}

function tabMechs() {
  const p = S.pilot, box = h('div')
  if (!p.mechs.length) { box.append(h('p', { class: 'muted' }, 'Sin mechas. En LL0 solo está disponible el GMS Everest.')) }
  S.mech = Math.min(S.mech, Math.max(0, p.mechs.length - 1))
  box.append(h('div', { class: 'tabs' }, ...p.mechs.map((m, i) => h('button', { class: i === S.mech ? 'on' : '', onclick: () => { S.mech = i; renderTab() } }, m.name, p.activeMechId === m.id ? ' ★' : '')),
    h('button', { onclick: () => { p.mechs.push(newMech()); S.mech = p.mechs.length - 1; changed(); renderTab() } }, '+ Mecha')))
  const m = p.mechs[S.mech]; if (!m) return box
  const dv = S.val?.mechs?.find(x => x.mechId === m.id)
  const frames = Object.values(S.c.frames).filter(f => !S.onlyAvail || ok('frame', f.id) || f.id === m.frameId)
  const fg = {}; for (const f of frames) (fg[f.manufacturer] ??= []).push(f)
  box.append(h('div', { class: 'grid2' }, field('Nombre', text(m, 'name', { rerender: true })),
    field('Frame', h('div', { class: 'line' }, select(Object.entries(fg).map(([g, items]) => ({ group: g, items: items.map(f => ({ value: f.id, label: `${f.name}${f.variant ? ` (variante de ${f.variant})` : ''}${ok('frame', f.id) ? '' : ' — sin licencia'}` })) })), m.frameId, v => { m.frameId = v; m.weapons = []; m.retrofitMount = undefined; m.stabilizedMount = undefined; changed(); renderTab() }), info('frames', m.frameId)))),
    h('div', { class: 'opts' }, h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: S.onlyAvail, onchange: (e) => { S.onlyAvail = e.target.checked; renderTab() } }), 'Mostrar solo lo disponible para este piloto'),
      h('label', { class: 'chk' }, h('input', { type: 'radio', name: 'activemech', checked: p.activeMechId === m.id, onchange: () => { p.activeMechId = m.id; changed(); renderTab() } }), 'Mecha activo'),
      h('button', { onclick: () => { const c = structuredClone(m); c.id = uid(); c.name += ' (copia)'; p.mechs.push(c); S.mech = p.mechs.length - 1; changed(); renderTab() } }, 'Duplicar'),
      h('button', { class: 'danger', onclick: () => { if (confirm(`¿Quitar ${m.name}?`)) { p.mechs.splice(S.mech, 1); if (p.activeMechId === m.id) delete p.activeMechId; changed(); renderTab() } } }, 'Quitar mecha')))
  box.append(loadoutBar(m))
  if (!dv) { box.append(h('p', { class: 'muted' }, 'Calculando…')); return box }
  // stats derivados
  box.append(h('h3', {}, `${dv.frame?.name ?? ''} · ${(dv.frame?.mechtype ?? []).join(' / ')}`),
    coreStats(dv.stats, k => (dv.breakdown?.[k] ?? []).map(x => `${x.label}: ${sign(x.val)}`).join('\n')))
  // montajes
  box.append(h('h3', {}, 'Montajes'))
  const allW = Object.values(S.c.weapons), mods = Object.values(S.c.mods)
  const regular = dv.mounts.filter(x => x.type !== 'Integrated')
  if (p.coreBonuses.includes('cb_mount_retrofitting')) box.append(field('Mount Retrofitting: montaje a reemplazar por Main/Aux', select(dv.mounts.filter(x => x.key.startsWith('m')).map(x => ({ value: x.key, label: `${x.key} · ${S.c.frames[m.frameId]?.mounts?.[Number(x.key.slice(1))] ?? x.type}` })), m.retrofitMount ?? '', v => { m.retrofitMount = v || undefined; changed() }, { empty: '— elegir —' })))
  if (p.coreBonuses.includes('cb_auto_stabilizing_hardpoints')) box.append(field('Auto-Stabilizing Hardpoints: montaje con +1 Accuracy', select(regular.map(x => ({ value: x.key, label: `${x.key} · ${x.type}` })), m.stabilizedMount ?? '', v => { m.stabilizedMount = v || undefined; changed() }, { empty: '— elegir —' })))
  for (const mt of dv.mounts) {
    const row = h('div', { class: 'mount' + (mt.lockedBy ? ' locked' : '') }, h('div', { class: 'mount-head' }, h('strong', {}, mt.type), h('span', { class: 'muted' }, ` · ${mt.source}${mt.accuracy ? ' · +1 Accuracy' : ''}${mt.lockedBy ? ` · ocupado por ${S.c.weapons[mt.lockedBy]?.name}` : ''}`)))
    if (mt.type === 'Integrated') { row.append(h('div', { class: 'line' }, h('span', { class: 'grow' }, S.c.weapons[mt.integratedId]?.name ?? mt.integratedId, info('weapons', mt.integratedId)), h('span', { class: 'muted' }, 'integrada'))); box.append(row); continue }
    const fits = FITS[mt.type] ?? []
    fits.forEach((sizes, slot) => {
      const w = m.weapons.find(x => x.mount === mt.key && x.slot === slot)
      const first = m.weapons.find(x => x.mount === mt.key && x.slot === 0)
      if (slot === 1 && mt.type === 'Flex' && first && S.c.weapons[first.id]?.mount === 'Main') return
      if (slot === 1 && mt.type === 'Main/Aux' && first && S.c.weapons[first.id]?.mount === 'Main') sizes = ['Auxiliary']
      if (slot === 1 && !first) return
      const opts = allW.filter(x => sizes.includes(x.mount) && (!S.onlyAvail || ok('mech_weapon', x.id) || x.id === w?.id))
      const wg = {}; for (const x of opts.sort(byWeaponOrder)) (wg[[...wLic(x), x.mount].join(' · ')] ??= []).push(x)
      const set = (v) => { const i = m.weapons.indexOf(w); if (!v) { if (i >= 0) m.weapons.splice(i, 1); if (slot === 0) m.weapons = m.weapons.filter(x => x.mount !== mt.key) } else if (w) { w.id = v; delete w.modId; delete w.damageType; delete w.lockMount; delete w.config } else m.weapons.push({ mount: mt.key, slot, id: v }); changed(); renderTab() }
      const line = h('div', { class: 'line' }, h('span', { class: 'slot muted' }, `Ranura ${slot + 1}`),
        select(Object.entries(wg).map(([g, items]) => ({ group: g, items: items.map(x => ({ value: x.id, label: `${x.name}${x.brief ? ` (${x.brief})` : ''} · ${x.mount} ${x.type}${wLic(x).length > 1 && x.license_level ? ` · ${roman(x.license_level)}` : ''}${x.sp ? ` · ${x.sp} SP` : ''}${ok('mech_weapon', x.id) ? '' : ' — no disponible'}` })) })), w?.id ?? '', set, { empty: '— vacío —' }),
        w ? info('weapons', w.id) : null)
      row.append(line)
      if (w) {
        const wd = S.c.weapons[w.id]
        const extra = h('div', { class: 'line sub' })
        if (!mt.noMods) {
          const mopts = mods.filter(x => (!x.allowed_types || x.allowed_types.includes(wd?.type)) && !(x.restricted_sizes ?? []).includes(wd?.mount) && (!S.onlyAvail || ok('weapon_mod', x.id) || x.id === w.modId))
          extra.append(select(mopts.map(x => ({ value: x.id, label: `${x.name} · ${x.sp} SP` })), w.modId ?? '', v => { if (v) w.modId = v; else delete w.modId; changed(); renderTab() }, { empty: 'Sin mod' }))
        }
        if (/variable/i.test(wd?.brief ?? '') || (wd?.tags ?? []).some(t => t.id === 'tg_set_damage_type')) extra.append(select(['Kinetic', 'Explosive', 'Energy'].map(t => ({ value: t, label: t })), w.damageType ?? '', v => { if (v) w.damageType = v; else delete w.damageType; changed() }, { empty: 'Tipo de daño…' }))
        if (wd?.config) extra.append(weaponConfigEditor(w, wd))
        if ((wd?.tags ?? []).length) extra.append(h('span', { class: 'muted' }, (wd.tags).map(t => (S.c.tags?.[t.id]?.name ?? t.id).replace('{VAL}', t.val ?? '')).join(', ')))
        if (wd?.mount === 'Superheavy') extra.append(select(regular.filter(x => x.key !== mt.key).map(x => ({ value: x.key, label: `Bloquear ${x.type} (${x.key})` })), w.lockMount ?? '', v => { if (v) w.lockMount = v; else delete w.lockMount; changed(); renderTab() }, { empty: 'Montaje adicional…' }))
        row.append(extra)
      }
    })
    box.append(row)
  }
  // sistemas
  // SP a la vista antes de elegir sistemas (armas con SP y mods también suman: el total es el del mecha)
  box.append(h('h3', {}, 'Sistemas'),
    h('p', { class: 'sp-bar ' + (dv.sp.used > dv.sp.total ? 'bad' : 'muted') }, h('strong', { class: 'mono' }, `SP ${dv.sp.used} / ${dv.sp.total}`), ` · libres: ${dv.sp.total - dv.sp.used}`))
  m.systems.forEach((id, i) => { const d = S.c.systems[id]; box.append(h('div', { class: 'line' }, h('span', { class: 'grow' }, d?.name ?? id, info('systems', id), ' ', h('span', { class: 'muted' }, `${d?.sp ?? 0} SP${ok('mech_system', id) ? '' : ' · no disponible'}`)), remove(() => m.systems.splice(i, 1)))) })
  for (const s of dv.integratedSystems ?? []) box.append(h('div', { class: 'line' }, h('span', { class: 'grow' }, s.name ?? s.id, info('systems', s.id)), h('span', { class: 'muted' }, `integrado · ${s.source}`)))
  const sopts = Object.values(S.c.systems).filter(x => !x.talent_id && (!S.onlyAvail || ok('mech_system', x.id)))
  const sg = {}; for (const x of sopts) (sg[x.license === 'GMS' || !x.license ? 'GMS' : `${x.manufacturer ?? ''} ${x.license} ${roman(x.license_level)}`] ??= []).push(x)
  box.append(select(Object.entries(sg).map(([g, items]) => ({ group: g, items: items.map(x => ({ value: x.id, label: `${x.name} · ${x.sp ?? 0} SP${(x.tags ?? []).some(t => t.id === 'tg_unique') && m.systems.includes(x.id) ? ' (Unique, ya instalado)' : ''}` })) })), '', v => { if (v) { m.systems.push(v); changed(); renderTab() } }, { empty: 'Agregar sistema…' }))
  if (dv.limited?.length) box.append(h('h3', {}, 'Usos Limited'), h('p', {}, dv.limited.map(l => `${l.name}: ${l.max} (base ${l.base})`).join(' · ')))
  // traits y core
  box.append(h('h3', {}, 'Traits y core system'))
  for (const t of dv.frame?.traits ?? []) box.append(h('details', {}, h('summary', {}, t.name), h('p', {}, plain(t.description))))
  if (dv.frame?.core_system) { const c = dv.frame.core_system; box.append(h('details', {}, h('summary', {}, `Core: ${c.name}`), c.passive_effect ? h('p', {}, plain(c.passive_effect)) : null, h('p', {}, h('strong', {}, c.active_name ?? ''), ' ', plain(c.active_effect)))) }
  if (dv.conditionalBonuses?.length || dv.accuracyBonuses?.length) box.append(h('details', {}, h('summary', {}, 'Bonificaciones condicionales (no sumadas a los stats)'), h('p', {}, [...dv.conditionalBonuses.map(b => `${b.source}: ${b.id} ${b.val ?? ''}`), ...dv.accuracyBonuses.map(b => `${b.source}: ${b.accuracy > 0 ? '+' : ''}${b.accuracy} Accuracy en ${b.id}`)].join('\n'))))
  box.append(field('Notas del mecha', text(m, 'notes', { area: true })))
  box.append(tokensSection(m, dv))
  return box
}

// ---------- panel de estado
function meterRow(label, b, maxNote) {
  const pct = b.total ? Math.min(100, (b.used / b.total) * 100) : (b.used ? 100 : 0)
  const cls = b.used > b.total ? 'lethal' : b.used === b.total ? 'balanced' : 'easy'
  return h('div', { class: 'meter' }, h('div', { class: 'lbl' }, h('span', {}, label), h('span', { class: 'val' }, `${b.used} / ${b.total}${maxNote ? ` · máx. ${maxNote}` : ''}`)), h('div', { class: 'track' }, h('div', { class: `fill ${cls}`, style: `width:${pct}%` })))
}
function renderState() {
  const v = S.val, box = $('#state'); box.replaceChildren(); if (!v) return
  const B = v.budgets, pr = B.progression
  const word = !v.valid ? ['lethal', 'Con errores'] : v.complete ? ['balanced', 'Completo'] : ['easy', 'Faltan elecciones']
  box.append(h('div', { class: `verdict ${word[0]}` }, h('span', { class: 'word' }, word[1]), h('span', { class: 'num' }, `LL${S.pilot.licenseLevel} · GRIT ${sign(pr.grit)}`)))
  box.append(meterRow('Puntos de trigger', B.triggers, '+6'), meterRow('Mech skills', B.mechSkills, '6'), meterRow('Rangos de talento', B.talents, 'III'), meterRow('Rangos de licencia', B.licenses, 'III'), meterRow('Core bonuses', B.coreBonuses))
  box.append(h('p', { class: 'muted' }, `Equipo de piloto: armadura ${B.pilotArmor.used}/${B.pilotArmor.total} · armas ${B.pilotWeapons.used}/${B.pilotWeapons.total} · equipo ${B.pilotGear.used}/${B.pilotGear.total}`))
  const ps = v.pilot
  box.append(h('h3', {}, 'Piloto a pie'), h('div', { class: 'sgrid' }, h('div', {}, h('strong', {}, 'HP'), ': ', ps.hp), h('div', {}, h('strong', {}, 'Armor'), ': ', ps.armor), h('div', {}, h('strong', {}, 'Evasion'), ': ', ps.evasion), h('div', {}, h('strong', {}, 'E-Defense'), ': ', ps.edef), h('div', {}, h('strong', {}, 'Speed'), ': ', ps.speed), h('div', {}, h('strong', {}, 'Size'), ': ½')))
  const groups = [['error', 'Errores', 'alert bad'], ['pending', 'Pendientes', 'alert'], ['warning', 'Avisos', 'alert']]
  for (const [lvl, title, cls] of groups) {
    const list = v.issues.filter(i => i.level === lvl); if (!list.length) continue
    box.append(h('h3', {}, `${title} (${list.length})`), ...list.map(i => h('div', { class: cls }, i.message, i.page ? h('span', { class: 'muted' }, ` · ${i.page}`) : null)))
  }
}

// ---------- guardar / abrir / exportar / importar
async function listPilots() {
  S.list = await api(withCampaign('/api/pilots'))
  const sel = $('#sel-open'); sel.replaceChildren(h('option', { value: '' }, 'Abrir piloto…'), ...S.list.map(p => h('option', { value: p.id, selected: p.id === S.id }, `${p.name} · LL${p.licenseLevel}${p.valid ? '' : ' · con errores'}`)))
}
async function save() {
  try {
    const r = S.id ? await api('/api/pilots/' + S.id, { method: 'PUT', body: S.pilot }) : await api(withCampaign('/api/pilots'), { method: 'POST', body: S.pilot })
    S.id = r.id; await listPilots(); toast(`Guardado (v${r.version})`); status(r.validation.valid ? '' : 'Guardado con errores de reglas', !r.validation.valid)
  } catch (e) { status(e.message, true) }
}
async function open(id) {
  if (!id) return
  const r = await api('/api/pilots/' + id); S.id = r.id; S.pilot = r.data; S.mech = 0; renderTab(); await validate(); status('')
}
async function exportJson() {
  if (!S.id) return status('Guarda el piloto antes de exportar', true)
  await save()
  let r = await fetch(`/api/pilots/${S.id}/export`)
  if (r.status === 422) { const j = await r.json(); if (!confirm(`${j.error}:\n\n${(j.errors ?? []).join('\n')}\n\n¿Exportar de todos modos?`)) return; r = await fetch(`/api/pilots/${S.id}/export?force=1`) }
  if (!r.ok) return status(`Error ${r.status}`, true)
  const blob = await r.blob(), a = h('a', { href: URL.createObjectURL(blob), download: `${(S.pilot.callsign || S.pilot.name || 'piloto').replace(/[^\w.-]+/g, '_')}.json` }); a.click(); URL.revokeObjectURL(a.href)
}
async function importJson(file) {
  try { const json = JSON.parse(await file.text()); const r = await api(withCampaign('/api/pilots/import'), { method: 'POST', body: json }); await open(r.id); await listPilots(); toast('Piloto importado') } catch (e) { status(`No se pudo importar: ${e.message}`, true) }
}
async function showRoster() {
  const rows = await api(withCampaign('/api/roster')), box = $('#roster'); box.replaceChildren()
  $('#roster-msg').textContent = `${rows.length} mechas en ${new Set(rows.map(r => r.pilotId)).size} pilotos`
  if (!rows.length) box.append(h('p', { class: 'muted' }, 'No hay mechas guardados.'))
  else box.append(h('table', { class: 'roster' }, h('thead', {}, h('tr', {}, ...['Piloto', 'LL', 'Mecha', 'Frame', 'HP', 'Armor', 'Evasion', 'E-Def', 'Speed', 'Heat', 'SP', 'Estado'].map(x => h('th', {}, x)))),
    h('tbody', {}, ...rows.map(r => h('tr', { class: 'click', onclick: async () => { $('#dlg-roster').close(); await open(r.pilotId); S.tab = 'mechs'; S.mech = Math.max(0, S.pilot.mechs.findIndex(m => m.id === r.mechId)); renderTabs(); renderTab() } },
      h('td', {}, r.pilot), h('td', {}, r.licenseLevel), h('td', {}, r.name, r.active ? ' ★' : ''), h('td', {}, r.frame ? `${r.frame.source} ${r.frame.name}` : '—'),
      ...['hp', 'armor', 'evasion', 'edef', 'speed', 'heatcap'].map(k => h('td', { class: 'n' }, r.stats?.[k] ?? '—')), h('td', { class: 'n' }, `${r.sp?.used ?? 0}/${r.sp?.total ?? 0}`),
      h('td', { class: r.errors ? 'bad' : r.pending ? 'warn' : 'good' }, r.errors ? `${r.errors} errores` : r.pending ? `${r.pending} pendientes` : 'OK'))))))
  $('#dlg-roster').showModal()
}

// ---------- inicio
async function init() {
  await mountModuleHeader()
  const get = (k) => api(`/api/lancer/pc/${k}`)
  const [meta, frames, weapons, systems, mods, talents, cbs, skills, backgrounds, gear, reserves, licenses, tags, bondList] = await Promise.all([api('/api/lancer/pc/meta'), ...Object.values(KINDS).map(get), get('licenses'), get('tags'), get('bonds')])
  const bonds = await Promise.all(bondList.map(b => getDetail('bonds', b.id)))
  S.meta = meta
  S.c = { frames: by(frames), weapons: by(weapons), systems: by(systems), mods: by(mods), talents: by(talents), cbs: by(cbs), skills: by(skills), backgrounds: by(backgrounds), gear: by(gear), reserves: by(reserves), licenses, tags: by(tags), bonds: by(bonds) }
  S.pilot = newPilot()
  $('#btn-new').onclick = () => { S.id = null; S.pilot = newPilot(); S.mech = 0; listPilots(); renderTab(); validate() }
  $('#close-level').onclick = () => $('#dlg-level').close()
  $('#btn-save').onclick = save; $('#btn-export').onclick = exportJson
  $('#btn-sheet').onclick = () => { if (!S.id) return toast('Guardá el piloto primero', true); openSheet(`/api/pilots/${S.id}/sheet`, { toast }) }
  $('#sel-open').onchange = (e) => open(e.target.value)
  $('#file-import').onchange = (e) => { const f = e.target.files?.[0]; if (f) importJson(f); e.target.value = '' }
  $('#btn-repair').onclick = async () => {
    if (!S.id) return
    const dmg = (S.pilot.mechs ?? []).filter(m => m.condition).map(m => `${m.name}: ${m.condition.hp} HP, STRUCTURE ${m.condition.structure}, STRESS ${m.condition.stress}`)
    if (!dmg.length && !S.pilot.pilotCondition) return status('No hay daño guardado de combates')
    if (!confirm(`FULL REPAIR: se restaura todo.\n${dmg.join('\n')}`)) return
    const r = await api(`/api/pilots/${S.id}/full-repair`, { method: 'POST' }); S.pilot = r.data; renderTab(); await validate(); status('Reparado')
  }
  $('#btn-delete').onclick = async () => { if (!S.id || !confirm('¿Eliminar este piloto y sus mechas?')) return; try { await api('/api/pilots/' + S.id, { method: 'DELETE' }) } catch (err) { return status(err.message, true) } S.id = null; S.pilot = newPilot(); await listPilots(); renderTab(); validate(); status('Eliminado') }
  $('#btn-roster').onclick = showRoster; $('#close-roster').onclick = () => $('#dlg-roster').close(); $('#close-item').onclick = () => $('#dlg-item').close(); $('#close-lic').onclick = () => $('#dlg-lic').close()
  renderTabs(); renderTab(); await Promise.all([listPilots(), validate()])
  const qs = new URLSearchParams(location.search), toOpen = qs.get('open'), toView = qs.get('view')
  if (toOpen) await open(toOpen)
  else if (toView) {
    // El GM abre el personaje de un jugador: lo puede editar (se guarda en la ficha del jugador)
    await open(toView)
    const r = await api('/api/pilots/' + toView)
    $('#btn-delete').hidden = true
    status(`Editando como GM el personaje de ${r.player ?? 'un jugador'}. Al guardar, el jugador ve los cambios.`)
  }
}
init().catch(e => status(e.message, true))
