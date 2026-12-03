import { mountModuleHeader, withCampaign, toLogin } from './session.js'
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
  const r = await fetch(path, opts && opts.body ? { ...opts, headers: { 'content-type': 'application/json' }, body: JSON.stringify(opts.body) } : opts)
  if (r.status === 401) { toLogin(); throw new Error('Sesión vencida') }
  if (r.status === 204) return null
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || `Error ${r.status}`)
  return j
}
const uid = () => crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/[x]/g, () => ((Math.random() * 16) | 0).toString(16))
const LABEL = { trivial: 'Trivial', easy: 'Fácil', balanced: 'Balanceado', hard: 'Difícil', lethal: 'Letal' }
const S = { allClasses: [], meta: null, classes: [], sel: null, sheet: null, tier: 1, tmplList: [], tmplSheets: {}, sheetCache: {}, pick: { templates: new Set(), optional: new Set() }, encounter: null, encId: null, metrics: null, sitrepInfo: null, encList: [] }

const newEnc = () => ({ name: 'Nuevo encuentro', licenseLevel: 1, playerCount: 4, sitrepId: '', environmentId: '', objectiveIds: [], gmNotes: '', config: structuredClone(S.meta.defaults), units: [] })
const status = (msg, err = false) => { const s = $('#status'); s.textContent = msg; s.className = err ? 'err' : '' }
let timer
const later = (fn, ms = 250) => { clearTimeout(timer); timer = setTimeout(fn, ms) }

// ---------- Formato por tier (los valores {a/b/c} se resuelven al tier elegido)
const tv = (x, tier) => typeof x === 'string' ? x.replace(/\{([^}]+)\}/g, (_, g) => { const p = g.split('/'); return p[tier - 1] ?? p[p.length - 1] }) : x
const at = (arr, tier) => Array.isArray(arr) ? (arr[tier - 1] ?? arr[arr.length - 1]) : arr
const tagText = (t, tier) => {
  const name = t.id.replace(/^tg_/, '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())
  const v = t.val != null ? tv(t.val, tier) : null
  return v == null ? name : name === 'Recharge' ? `Recharge ${v}+` : `${name} ${v}`
}
function featureLine(f, tier) {
  const tags = (f.tags || []).map(t => tagText(t, tier))
  if (f.type === 'Weapon') {
    const dmg = (f.damage || []).map(d => `${d.damage ? at(d.damage, tier) : tv(d.formula ?? '', tier)} ${d.type}`).join(' + ')
    const rng = (f.range || []).map(r => `${r.type} ${r.val}`).join(', ')
    const atk = f.attack_bonus ? `+${at(f.attack_bonus, tier)}` : null
    const acc = f.accuracy && at(f.accuracy, tier) ? `Prec. ${at(f.accuracy, tier)}` : null
    return [f.weapon_type, atk, acc, rng, dmg, ...tags].filter(Boolean).join(' · ')
  }
  return [f.type, ...tags].filter(Boolean).join(' · ')
}
function featureBlock(f, tier, check) {
  const text = [f.trigger ? 'Disparador: ' + tv(f.trigger, tier) : '', tv(f.effect || '', tier), f.on_hit ? 'Al impactar: ' + tv(f.on_hit, tier) : ''].filter(Boolean).join('\n')
  const sum = h('summary', {}, h('strong', {}, f.name), ' ', h('span', { class: 'muted' }, featureLine(f, tier)))
  const d = text ? h('details', { class: 'feat' }, sum, h('p', {}, text)) : h('div', { class: 'feat' }, sum)
  return check ? h('label', { class: 'chk' }, check, d) : d
}

// ---------- NPC Database
async function loadClasses() {
  const q = new URLSearchParams({ q: $('#f-q').value, role: $('#f-role').value, tier: $('#f-tier').value, source: $('#f-source').value, ll: S.encounter?.licenseLevel ?? 0, restricted: $('#f-restricted').checked ? '1' : '0' })
  S.classes = await api('/api/lancer/classes?' + q)
  const box = $('#db-list'); box.replaceChildren()
  for (const c of S.classes) {
    box.append(h('div', { class: 'row' + (S.sel === c.id ? ' sel' : ''), onclick: () => selectClass(c.id) },
      h('div', {}, h('strong', {}, c.name), ' ', h('span', { class: 'tag' }, c.role), c.recommendedForLl === false ? h('span', { class: 'tag' }, 'fuera de LL') : null),
      h('div', { class: 'meta' }, `HP ${c.hp ?? '-'} · Ev ${c.evade ?? '-'} · ${c.source}`)))
  }
  if (!S.classes.length) box.append(h('p', { class: 'muted' }, 'Sin resultados.'))
}
async function selectClass(id) {
  S.sel = id; S.tier = Number($('#f-tier').value)
  S.pick = { templates: new Set(), optional: new Set() }; S.tplPicker = false
  S.sheet = await api(`/api/lancer/classes/${encodeURIComponent(id)}?tier=1`)
  S.sheetCache[id] = S.sheet
  renderSheet(); loadClasses()
}

function statsTable(sh, tier) {
  const s = sh.stats, v = (k) => at(s[k], tier) ?? '-'
  const size = s.size ? (at(s.size, tier) ?? []).join('/') || '-' : '-'
  const cell = (l, x) => h('div', {}, h('strong', {}, l + ': '), String(x))
  const signed = (k) => { const n = v(k); return typeof n === 'number' && n > 0 ? '+' + n : n }
  return h('div', { class: 'stats' },
    h('h3', {}, 'Habilidades'),
    h('div', { class: 'sgrid' }, cell('Hull', signed('hull')), cell('Sys', signed('systems')), cell('Agility', signed('agility')), cell('Engineering', signed('engineering'))),
    h('h3', {}, 'Estadísticas'),
    h('div', { class: 'sgrid' }, cell('HP', v('hp')), cell('Armor', v('armor')), cell('Evasion', v('evade')), cell('Size', size), cell('E-Defense', v('edef')), cell('Save', v('save')), cell('Speed', v('speed')), cell('Activaciones', v('activations')), cell('Heat Cap', v('heatcap')), cell('Sensors', v('sensor'))))
}

async function tmplSheet(id) { return (S.tmplSheets[id] ??= await api('/api/lancer/templates/' + encodeURIComponent(id))) }

const optCheck = (id) => h('input', { type: 'checkbox', checked: S.pick.optional.has(id), onchange: (e) => { e.target.checked ? S.pick.optional.add(id) : S.pick.optional.delete(id); updateOptCounts() } })
/** Encabezado de un desplegable de opcionales con contador "(elegidos/total)" que se actualiza al tildar. */
const optSummary = (label, list) => h('summary', { class: 'optsum', 'data-label': label, 'data-ids': list.map(f => f.id).join(',') }, `${label} (${list.filter(f => S.pick.optional.has(f.id)).length}/${list.length})`)
function updateOptCounts() {
  for (const el of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('summary.optsum'))) { const ids = el.dataset.ids.split(','); el.textContent = `${el.dataset.label} (${ids.filter(i => S.pick.optional.has(i)).length}/${ids.length})` }
}
let toastTimer
function toast(msg) {
  // popover: va a la capa superior, así se ve también sobre la ventana modal abierta
  const t = $('#toast'); t.textContent = msg
  try { t.hidePopover() } catch {} try { t.showPopover() } catch {}
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { try { t.hidePopover() } catch {} }, 2200)
}

async function renderSheet() {
  const sh = S.sheet, box = $('#sheet'); box.replaceChildren()
  if (!sh) return box.append(h('p', { class: 'muted' }, 'Selecciona un NPC de la base de datos.'))
  const t = S.tier
  box.append(h('div', { class: 'sheet-head' }, h('h3', {}, sh.name), h('span', { class: 'tag' }, sh.role), h('span', { class: 'tag' }, sh.source), h('span', { class: 'tag' }, 'power ' + sh.power), sh.restricted_use ? h('span', { class: 'tag' }, 'uso restringido: ' + sh.restricted_use.type) : null,
    h('div', { class: 'tabs' }, [1, 2, 3].map(x => h('button', { class: S.tier === x ? 'on' : '', onclick: () => { S.tier = x; renderSheet() } }, 'Tier ' + x)))))
  if (sh.info?.tactics) box.append(h('details', {}, h('summary', {}, 'Tácticas'), h('p', {}, sh.info.tactics)))
  box.append(statsTable(sh, t))
  box.append(h('h3', {}, 'Sistemas base'), ...sh.baseFeatures.map(f => featureBlock(f, t)))
  const opts = [...sh.optionalFeatures, ...sh.auxiliaryNodeFeatures]
  if (opts.length) box.append(h('details', { open: true }, optSummary('Sistemas opcionales', opts), ...opts.map(f => featureBlock(f, t, optCheck(f.id)))))

  // Templates: botón + selector con confirmación; luego, cada template aplicado con sus traits opcionales
  box.append(h('h3', {}, 'Templates'))
  const applied = [...S.pick.templates]
  for (const id of applied) {
    const ts = await tmplSheet(id), tmeta = S.tmplList.find(x => x.id === id)
    const optsT = ts.optionalFeatures || []
    box.append(h('div', { class: 'tpl' },
      h('div', { class: 'tpl-head' }, h('strong', {}, ts.name), h('span', { class: 'muted' }, ` power ${tmeta?.power ?? 20}`), h('button', { class: 'danger', title: 'Quitar template', onclick: async () => { S.pick.templates.delete(id); for (const f of [...ts.baseFeatures, ...optsT]) S.pick.optional.delete(f.id); renderSheet() } }, '✕')),
      ...ts.baseFeatures.map(f => featureBlock(f, t)),
      optsT.length ? h('details', {}, optSummary('Traits opcionales', optsT), ...optsT.map(f => featureBlock(f, t, optCheck(f.id)))) : null))
  }
  if (!applied.length) box.append(h('p', { class: 'muted' }, 'Sin templates.'))
  if (S.tplPicker) {
    const draft = new Set(S.pick.templates)
    box.append(h('div', { class: 'tpl-picker' }, h('strong', {}, 'Selecciona los templates'),
      ...S.tmplList.map(x => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: draft.has(x.id), onchange: (e) => { e.target.checked ? draft.add(x.id) : draft.delete(x.id) } }), x.name, ' ', h('span', { class: 'muted' }, `power ${x.power ?? 20}`))),
      h('div', { class: 'opts' },
        h('button', { class: 'primary', onclick: async () => { for (const id of S.pick.templates) if (!draft.has(id)) { const ts = await tmplSheet(id); for (const f of [...ts.baseFeatures, ...(ts.optionalFeatures || [])]) S.pick.optional.delete(f.id) } S.pick.templates = draft; S.tplPicker = false; renderSheet() } }, 'Confirmar'),
        h('button', { onclick: () => { S.tplPicker = false; renderSheet() } }, 'Cancelar'))))
  } else box.append(h('button', { onclick: () => { S.tplPicker = true; renderSheet() } }, 'Agregar template'))

  const qty = h('input', { type: 'number', min: 1, max: 20, value: 1, id: 'qty' }), nm = h('input', { id: 'iname', value: sh.name, style: 'width:100%' }), re = h('input', { type: 'checkbox', id: 'ire' }), al = h('input', { type: 'checkbox', id: 'iall' })
  box.append(h('div', { class: 'add-bar' }, h('h3', {}, 'Agregar al encuentro'),
    h('div', { class: 'field' }, h('span', {}, 'Nombre'), nm),
    h('div', { class: 'grid2' }, h('div', { class: 'field' }, h('span', {}, 'Cantidad'), qty), h('div', {}, h('label', { class: 'chk' }, re, 'Refuerzo'), h('label', { class: 'chk' }, al, 'Aliado (resta dificultad)'))),
    h('button', { class: 'primary', onclick: () => addUnits(Number(qty.value) || 1, nm.value || sh.name, re.checked, al.checked) }, 'Agregar')))
}

function addUnits(n, name, reinforcement, ally) {
  for (let i = 1; i <= n; i++) S.encounter.units.push({ id: uid(), classId: S.sheet.id, name: n > 1 ? `${name} ${i}` : name, tier: S.tier, templateIds: [...S.pick.templates], optionalFeatureIds: [...S.pick.optional], reinforcement, side: ally ? 'ally' : 'enemy' })
  renderSummary(); refresh()
  const msg = `${n} ${ally ? 'aliado(s)' : 'instancia(s)'} agregada(s) · total ${S.encounter.units.length}`
  $('#add-msg').textContent = msg; status(msg); toast('✓ ' + msg)
}

// ---------- Encuentro
const field = (label, el) => h('div', { class: 'field' }, h('span', {}, label), el)
const numInput = (v, set, o = {}) => h('input', { type: 'number', value: v, step: o.step ?? 1, min: o.min ?? 0, max: o.max, onchange: (e) => { set(Number(e.target.value)); refresh(); if (o.reload) loadClasses() } })

function renderEnc() {
  const e = S.encounter, c = e.config, box = $('#enc'); box.replaceChildren()
  const sel = (items, val, set, empty) => h('select', { onchange: (ev) => { set(ev.target.value); syncRequired(); refresh(); loadSitrepInfo() } }, h('option', { value: '' }, empty), items.map(i => h('option', { value: i.id, selected: i.id === val }, i.name + (i.complexity ? ` (${i.complexity})` : ''))))
  box.append(
    field('Nombre', h('input', { value: e.name, oninput: (ev) => { e.name = ev.target.value } })),
    h('div', { class: 'grid2' }, field('License Level (0-12)', numInput(e.licenseLevel, v => { e.licenseLevel = v; retierAuto() }, { max: 12, reload: true })), field('Jugadores', numInput(e.playerCount, v => (e.playerCount = v), { min: 1, max: 12 }))),
    field('Sitrep', sel(S.sitreps, e.sitrepId, v => { e.sitrepId = v; delete e.sitrepMultiplierOverride }, '— ninguno —')),
    field('Multiplicador del Sitrep (0,5 a 2)', h('div', { class: 'opts' }, h('input', { type: 'number', id: 'sit-mult', min: 0.5, max: 2, step: 0.25, value: e.sitrepMultiplierOverride ?? S.metrics?.sitrep?.defaultMultiplier ?? 1, onchange: (ev) => { const n = Number(ev.target.value); if (Number.isFinite(n)) { e.sitrepMultiplierOverride = Math.min(2, Math.max(0.5, n)); ev.target.value = e.sitrepMultiplierOverride; refresh() } } }), h('span', { id: 'sit-mult-hint', class: 'muted' }), h('button', { id: 'sit-mult-reset', onclick: () => { delete e.sitrepMultiplierOverride; refresh() } }, 'Restablecer'))),
    h('div', { id: 'sitrep-info' }),
    field('Efecto ambiental', envField(e)),
    h('div', { id: 'env-info' }),
    field('Objetivos secundarios (Ctrl para varios)', h('select', { multiple: true, size: 4, onchange: (ev) => { e.objectiveIds = [...ev.target.selectedOptions].map(o => o.value); syncRequired(); refresh() } }, S.objectives.map(o => h('option', { value: o.id, selected: e.objectiveIds.includes(o.id) }, o.name)))),
    field('Notas privadas del GM', h('textarea', { oninput: (ev) => { e.gmNotes = ev.target.value } }, e.gmNotes)))
  box.append(configBlock(c))
  loadSitrepInfo(); loadEnvInfo(); renderSummary(); renderMetrics()
}

/** NPC exclusivos: se agregan solos cuando el Sitrep u objetivo secundario los exige y se quitan al cambiar (solo los automáticos). */
const recTier = (ll) => { const l = Math.max(0, Math.min(12, Math.floor(ll))); return l === 4 || l === 5 ? 1 : l === 8 || l === 9 ? 2 : l <= 4 ? 1 : l <= 8 ? 2 : 3 } // primer tier recomendado (espejo de tiers.ts)
function retierAuto() { let ch = false; for (const u of S.encounter.units) if (u.auto && u.tier !== recTier(S.encounter.licenseLevel)) { u.tier = recTier(S.encounter.licenseLevel); ch = true } if (ch) renderSummary() }
function syncRequired() {
  const e = S.encounter, need = new Set()
  for (const x of [S.sitreps.find(i => i.id === e.sitrepId), ...e.objectiveIds.map(id => S.objectives.find(i => i.id === id))]) for (const n of x?.relatedNpcIds ?? []) need.add(n)
  const before = e.units.length, removed = e.units.filter(u => u.auto && !need.has(u.classId)).map(u => u.name)
  e.units = e.units.filter(u => !(u.auto && !need.has(u.classId)))
  const added = []
  for (const id of need) {
    if (e.units.some(u => u.classId === id)) continue
    const c = S.allClasses.find(x => x.id === id); if (!c) continue
    e.units.push({ id: uid(), classId: id, name: c.name, tier: recTier(e.licenseLevel), templateIds: [], optionalFeatureIds: [], reinforcement: false, side: 'enemy', auto: true }); added.push(c.name)
  }
  if (added.length || e.units.length !== before) { renderSummary(); status([added.length ? `Agregado automáticamente: ${added.join(', ')}` : '', removed.length ? `Quitado: ${removed.join(', ')}` : ''].filter(Boolean).join(' · ')) }
}

const unitLabel = (u) => {
  const cls = S.allClasses.find(c => c.id === u.classId)
  const tm = u.templateIds.map(t => S.tmplList.find(x => x.id === t)?.name ?? t)
  return [cls?.name ?? u.classId, ...tm].join(', ')
}
function renderSummary() {
  const us = S.encounter.units, box = $('#units-summary'); $('#unit-count').textContent = us.length
  if (!box) return
  box.replaceChildren(us.length ? h('div', { class: 'ulist' }, us.map(u => h('div', { class: (u.side === 'ally' ? 'ally ' : '') + (u.reinforcement ? 'rf' : '') }, h('strong', {}, u.name), ' ', h('span', { class: 'muted' }, `(T${u.tier} · ${unitLabel(u)})`), u.side === 'ally' ? h('span', { class: 'tag ally' }, 'Aliado') : null, u.reinforcement ? h('span', { class: 'tag rf' }, 'Refuerzo') : null, u.auto ? h('span', { class: 'tag' }, 'Auto') : null))) : h('p', { class: 'muted' }, 'Sin unidades. Usa "Agregar NPC".'))
}

function configBlock(c) {
  const set = (fn) => (ev) => { fn(ev.target.value); refresh(); renderEnc() }
  return h('details', {}, h('summary', {}, 'Modo de balance y parámetros'),
    h('div', { class: 'field' }, h('span', {}, 'Modo'), h('select', { onchange: set(v => (c.mode = v)) },
      h('option', { value: 'community', selected: c.mode === 'community' }, 'Comunitario (activaciones y Stress)'), h('option', { value: 'power', selected: c.mode === 'power' }, 'Semioficial (power del LCP)'))),
    h('div', { class: 'grid2' },
      field('Activaciones por PJ', numInput(c.community.activationsPerPc, v => (c.community.activationsPerPc = v), { step: 0.25 })), field('Stress por PJ', numInput(c.community.stressPerPc, v => (c.community.stressPerPc = v), { step: 0.25 })),
      field('Peso activaciones', numInput(c.weights.activations, v => (c.weights.activations = v), { step: 0.5 })), field('Peso Stress', numInput(c.weights.stress, v => (c.weights.stress = v), { step: 0.5 })),
      field('Power por PJ (mín.)', numInput(c.power.perPcMin, v => (c.power.perPcMin = v), { step: 0.25 })), field('Power por PJ (máx.)', numInput(c.power.perPcMax, v => (c.power.perPcMax = v), { step: 0.25 }))),
    h('div', { class: 'grid2' },
      field('Objetivo de power', h('select', { onchange: set(v => (c.power.target = v)) }, ['min', 'mid', 'max'].map(v => h('option', { value: v, selected: c.power.target === v }, { min: 'Mínimo', mid: 'Punto medio', max: 'Máximo' }[v])))),
      h('div')))
}

function renderUnitsDialog() {
  const box = $('#units-edit'); box.replaceChildren(unitsBlock())
  const us = S.encounter.units
  $('#units-total').textContent = `${us.filter(u => u.side !== 'ally').length} hostiles · ${us.filter(u => u.side === 'ally').length} aliados`
  renderSummary()
}
function unitsBlock() {
  const box = h('div')
  S.encounter.units.forEach((u, idx) => {
    const d = h('details', {}, h('summary', {}, 'Variante y opcionales'))
    d.addEventListener('toggle', async () => { if (d.open && !d.dataset.loaded) { d.dataset.loaded = '1'; await fillUnitDetails(d, u) } })
    box.append(h('div', { class: 'unit' },
      h('header', {}, h('input', { value: u.name, oninput: (e) => { u.name = e.target.value; renderSummary() }, style: 'flex:1', 'aria-label': 'Nombre del NPC' }),
        h('input', { value: u.pilotName ?? '', placeholder: 'Piloto (opcional)', title: 'Nombre del piloto: se muestra en la ficha del NPC', 'aria-label': 'Piloto', oninput: (e) => { const v = e.target.value; if (v.trim()) u.pilotName = v; else delete u.pilotName }, style: 'flex:0 1 160px' }),
        h('select', { onchange: (e) => { u.tier = Number(e.target.value); renderSummary(); refresh() } }, [1, 2, 3].map(t => h('option', { value: t, selected: u.tier === t }, 'T' + t))),
        h('button', { title: 'Exportar este NPC para COMP/CON', onclick: () => exportUnit(u) }, '⤓'),
        h('button', { title: 'Duplicar', onclick: () => { S.encounter.units.splice(idx + 1, 0, { ...structuredClone(u), id: uid(), name: u.name + ' (copia)' }); renderUnitsDialog(); refresh() } }, '⧉'),
        h('button', { class: 'danger', title: 'Quitar', onclick: () => { S.encounter.units.splice(idx, 1); renderUnitsDialog(); refresh() } }, '✕')),
      h('div', { class: 'muted' }, unitLabel(u), u.auto ? h('span', { class: 'tag' }, 'Auto: exigido por Sitrep/objetivo') : null),
      h('div', { class: 'opts' },
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: u.reinforcement, onchange: (e) => { u.reinforcement = e.target.checked; renderSummary(); refresh() } }), 'Refuerzo'),
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: u.side === 'ally', onchange: (e) => { u.side = e.target.checked ? 'ally' : 'enemy'; renderUnitsDialog(); refresh() } }), 'Aliado')), d))
  })
  if (!S.encounter.units.length) box.append(h('p', { class: 'muted' }, 'Sin unidades. Usa "Agregar NPC".'))
  return box
}
async function fillUnitDetails(d, u) {
  const sh = S.sheetCache[u.classId] ??= await api('/api/lancer/classes/' + encodeURIComponent(u.classId))
  const tog = (id) => (e) => { const a = new Set(u.optionalFeatureIds); e.target.checked ? a.add(id) : a.delete(id); u.optionalFeatureIds = [...a]; refresh() }
  const tt = (id) => async (e) => { const a = new Set(u.templateIds); e.target.checked ? a.add(id) : a.delete(id); u.templateIds = [...a]; refresh(); renderUnitsDialog() }
  d.append(h('h3', {}, 'Templates'), ...S.tmplList.map(t => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: u.templateIds.includes(t.id), onchange: tt(t.id) }), t.name)))
  const opts = [...sh.optionalFeatures, ...sh.auxiliaryNodeFeatures]
  if (opts.length) d.append(h('h3', {}, 'Opcionales de la clase'), ...opts.map(f => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: u.optionalFeatureIds.includes(f.id), onchange: tog(f.id) }), f.name)))
  for (const tid of u.templateIds) { const ts = await tmplSheet(tid); if (ts.optionalFeatures.length) d.append(h('h3', {}, 'Opcionales de ' + ts.name), ...ts.optionalFeatures.map(f => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: u.optionalFeatureIds.includes(f.id), onchange: tog(f.id) }), f.name))) }
}

/** Selector de efecto ambiental agrupado por libro, con tirada d20 sobre la tabla elegida: la tirada propone, el GM confirma o cambia. */
function envField(e) {
  // Ids viejos guardados por nombre (p. ej. 'Extreme Cold') se resuelven al entorno equivalente.
  if (e.environmentId && !S.envs.some(x => x.id === e.environmentId)) {
    const m = S.envs.find(x => x.name.toLowerCase() === String(e.environmentId).toLowerCase()); if (m) e.environmentId = m.id
  }
  const books = [...new Set(S.envs.map(x => x.book))]
  const select = h('select', { id: 'env-sel', onchange: (ev) => { e.environmentId = ev.target.value; refresh(); loadEnvInfo() } },
    h('option', { value: '' }, '— ninguno —'),
    books.map(b => h('optgroup', { label: b }, S.envs.filter(x => x.book === b).sort((a, c) => (a.number ?? 99) - (c.number ?? 99))
      .map(i => h('option', { value: i.id, selected: i.id === e.environmentId }, (i.number ? i.number + '. ' : '') + i.name)))))
  const table = h('select', { 'aria-label': 'Tabla para tirar' }, books.map(b => h('option', { value: b }, b)))
  const roll = h('button', { type: 'button', class: 'secondary', onclick: () => {
    const opts = S.envs.filter(x => x.book === table.value && x.number); if (!opts.length) return
    const r = 1 + Math.floor(Math.random() * 20), pick = opts.find(x => x.number === r) ?? opts[(r - 1) % opts.length]
    const box = $('#env-info'); box.replaceChildren(h('div', { class: 'note' }, `d20 = ${r}: ${pick.name}. `,
      h('button', { type: 'button', onclick: () => { e.environmentId = pick.id; select.value = pick.id; refresh(); loadEnvInfo() } }, 'Usar este'),
      ' ', h('button', { type: 'button', class: 'secondary', onclick: () => loadEnvInfo() }, 'Descartar')))
  } }, 'Tirar d20')
  return h('div', { class: 'opts' }, select, table, roll)
}
async function loadEnvInfo() {
  const box = $('#env-info'); if (!box) return
  box.replaceChildren()
  const id = S.encounter.environmentId; if (!id) return
  const x = await api('/api/lancer/environments/' + encodeURIComponent(id)).catch(() => null); if (!x) return
  const page = x.source?.printed_pages ? `, p. ${x.source.printed_pages}` : ''
  box.append(h('details', {}, h('summary', {}, `Reglas del entorno: ${x.name}`),
    x.narrative_integration ? h('p', { class: 'muted' }, x.narrative_integration) : null,
    h('p', {}, typeof x.special_rules === 'string' ? x.special_rules : JSON.stringify(x.special_rules)),
    h('p', { class: 'muted' }, `${x.source?.book ?? ''}${page}`)))
}

async function loadSitrepInfo() {
  const box = $('#sitrep-info'); if (!box) return
  box.replaceChildren()
  const id = S.encounter.sitrepId; if (!id) return
  const s = await api('/api/lancer/sitreps/' + encodeURIComponent(id)).catch(() => null); if (!s) return
  const f = s.enemy_forces || {}
  box.append(h('details', {}, h('summary', {}, `Detalle del Sitrep: ${s.name}`),
    h('p', {}, s.summary || ''), f.text ? h('p', {}, 'Fuerzas enemigas: ' + f.text) : null, s.reinforcements?.text ? h('p', {}, 'Refuerzos: ' + s.reinforcements.text) : null, s.victory_conditions ? h('p', {}, 'Victoria: ' + s.victory_conditions) : null))
}

// ---------- Métricas
async function refresh() { later(async () => { try { S.metrics = await api('/api/lancer/metrics', { method: 'POST', body: S.encounter }); renderMetrics() } catch (e) { status(e.message, true) } }) }
const pct = (n) => (Math.round(n * 10) / 10).toString().replace('.', ',') + '%'
const num = (n) => (Math.round(n * 100) / 100).toString().replace('.', ',')
const SCALE = 150 // el indicador cubre 0–150 %
/** Franjas de dificultad pintadas en el fondo de la barra: se ve dónde cae el valor, no solo cuánto vale. */
function zoneStyle() {
  const T = S.meta.thresholds, at = (v) => (v / SCALE * 100).toFixed(2) + '%'
  const stops = [['trivial', 0, T.trivialMax], ['easy', T.trivialMax, T.easyMax], ['balanced', T.easyMax, T.balancedMax], ['hard', T.balancedMax, T.hardMax], ['lethal', T.hardMax, SCALE]]
  return `background:linear-gradient(to right, ${stops.map(([c, a, b]) => `var(--z-${c}-soft) ${at(a)} ${at(b)}`).join(', ')})`
}
function zoneScale() {
  const T = S.meta.thresholds, bounds = [['trivial', 0, T.trivialMax], ['easy', T.trivialMax, T.easyMax], ['balanced', T.easyMax, T.balancedMax], ['hard', T.balancedMax, T.hardMax], ['lethal', T.hardMax, SCALE]]
  return h('div', { class: 'zones', 'aria-hidden': 'true' }, bounds.map(([c, a, b]) => h('span', { class: 'z-' + c, style: `left:${a / SCALE * 100}%;width:${(b - a) / SCALE * 100}%` }, LABEL[c])))
}
function meter(label, m, cls, extra = '') {
  const w = Math.min(100, m.percent / SCALE * 100)
  return h('div', { class: 'meter' }, h('div', { class: 'lbl' }, h('span', {}, label), h('span', { class: 'val' }, `${num(m.current)} / ${num(m.recommended)}${extra} · ${pct(m.percent)}`)),
    h('div', { class: 'track', style: zoneStyle() }, h('div', { class: 'fill ' + cls, style: `width:${w}%` })))
}
function renderMetrics() {
  const box = $('#metrics'); if (!box) return; box.replaceChildren()
  const m = S.metrics; if (!m) return box.append(h('p', { class: 'muted' }, 'Calculando…'))
  const T = S.meta.thresholds
  const sm = $('#sit-mult'); if (sm) {
    const ov = S.encounter.sitrepMultiplierOverride
    if (ov === undefined && document.activeElement !== sm) sm.value = m.sitrep.defaultMultiplier
    $('#sit-mult-hint').textContent = ov === undefined ? `predeterminado del Sitrep` : `predeterminado: x${num(m.sitrep.defaultMultiplier)}`
    $('#sit-mult-reset').style.display = ov === undefined ? 'none' : ''
  }
  const cls = (p) => p < T.trivialMax ? 'trivial' : p < T.easyMax ? 'easy' : p <= T.balancedMax ? 'balanced' : p <= T.hardMax ? 'hard' : 'lethal'
  box.append(h('div', { class: 'verdict ' + m.classification }, h('span', { class: 'word' }, LABEL[m.classification]), ' ', h('strong', { class: 'num' }, pct(m.combinedPercent)), h('span', { class: 'muted' }, m.mode === 'community' ? '  (promedio ponderado de activaciones y Stress)' : '  (power)')))
  box.append(zoneScale())
  box.append(meter('Activaciones (total)', m.total.activations, cls(m.total.activations.percent)), meter('Stress (total)', m.total.stress, cls(m.total.stress.percent)), meter('Power (total)', m.total.power, cls(m.total.power.percent), ` [${num(m.total.power.recommendedMin)}-${num(m.total.power.recommendedMax)}]`))
  if (m.allied.activations || m.allied.stress || m.allied.power) box.append(h('div', { class: 'muted' }, `Aliados restan: ${num(m.allied.activations)} activaciones · ${num(m.allied.stress)} Stress · ${num(m.allied.power)} power (hostiles: ${num(m.hostile.activations)} · ${num(m.hostile.stress)} · ${num(m.hostile.power)})`))
  for (const x of m.individualExcess) box.append(h('div', { class: 'alert bad' }, `Exceso individual: ${x.metric} al ${pct(x.percent)} (no queda oculto por el promedio).`))
  box.append(h('div', { class: 'muted' }, `En tablero al inicio: activaciones ${num(m.initial.activations.current)} / ${num(m.initial.activations.recommended)} · Stress ${num(m.initial.stress.current)} / ${num(m.initial.stress.recommended)} · Structure total ${m.structureTotal}`))
  box.append(h('div', { class: 'muted' }, `Tiers recomendados para LL ${m.licenseLevel}: ${m.recommendedTiers.join(' o ')} · Sitrep x${num(m.sitrep.multiplier)}${m.sitrep.deployedFraction < 1 ? ` · desplegado ${pct(m.sitrep.deployedFraction * 100)}` : ''}`))
  box.append(h('div', { class: 'muted' }, 'Procedencia: ' + (m.mode === 'community' ? m.provenance.activationsAndStress : m.provenance.power)))
  for (const w of m.warnings) box.append(h('div', { class: 'alert' }, w.message, w.source ? h('span', { class: 'muted' }, ` (${w.source})`) : null))
}

// ---------- Guardar / abrir / exportar
async function listEncounters() {
  S.encList = await api(withCampaign('/api/encounters'))
  const sel = $('#sel-open'); sel.replaceChildren(h('option', { value: '' }, 'Abrir encuentro…'), ...S.encList.map(e => h('option', { value: e.id, selected: e.id === S.encId }, `${e.name} · ${e.units} u. · ${new Date(e.updatedAt).toLocaleString()}`)))
}
async function save() {
  try {
    const rec = S.encId ? await api('/api/encounters/' + S.encId, { method: 'PUT', body: S.encounter }) : await api(withCampaign('/api/encounters'), { method: 'POST', body: S.encounter })
    S.encId = rec.id; S.encounter = rec.data; S.metrics = rec.metrics; await listEncounters(); renderEnc(); status(`Guardado (v${rec.version})`)
  } catch (e) { status(e.message, true) }
}
async function open(id) {
  if (!id) return
  try { const rec = await api('/api/encounters/' + id); S.encId = rec.id; S.encounter = rec.data; S.metrics = rec.metrics; renderEnc(); status('Encuentro cargado') } catch (e) { status(e.message, true) }
}
async function exportUnit(u) {
  await save(); if (!S.encId) return
  const r = await fetch(`/api/encounters/${S.encId}/units/${encodeURIComponent(u.id)}/export`)
  if (!r.ok) return status(`Error ${r.status}`, true)
  const a = h('a', { href: URL.createObjectURL(await r.blob()), download: (u.name || 'npc').replace(/[^\w.-]+/g, '_') + '.json' })
  document.body.append(a); a.click(); a.remove(); status('NPC exportado')
}
/** Importa un archivo de COMP/CON: si es un encuentro crea uno nuevo; si son NPC los agrega al encuentro abierto. */
async function importCompcon(file) {
  try {
    const json = JSON.parse(await file.text())
    const d = json?.EXPORT_TYPE ? json.data : json
    const list = Array.isArray(d) ? d : (typeof d?.type === 'string' && d.type.includes('collection')) ? d.data : [d]
    const isEnc = list.some(x => String(x?.itemType ?? '').toLowerCase() === 'encounter' || Array.isArray(x?.npcs))
    const warn = (w) => w?.length ? ' · Avisos: ' + w.map(x => x.message).join(' | ') : ''
    if (isEnc) {
      const rec = await api(withCampaign('/api/encounters/import'), { method: 'POST', body: json })
      S.encId = rec.id; S.encounter = rec.data; S.metrics = rec.metrics; await listEncounters(); renderEnc(); refresh()
      status('Encuentro importado' + warn(rec.warnings), !!rec.warnings?.length)
    } else {
      const r = await api('/api/lancer/import/npc', { method: 'POST', body: json })
      for (const u of r.units) S.encounter.units.push({ ...u, id: uid() })
      renderSummary(); refresh(); status(`${r.units.length} NPC agregados` + warn(r.warnings), !!r.warnings?.length)
    }
  } catch (e) { status(`No se pudo importar: ${e.message}`, true) }
}
async function exportJson() {
  if (!S.encId) await save(); if (!S.encId) return
  const r = await fetch(`/api/encounters/${S.encId}/export`)
  const j = await r.json()
  if (!r.ok) return status(`${j.error}: ${(j.errors || []).slice(0, 3).join('; ')}`, true)
  const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(j, null, 2)], { type: 'application/json' })), download: (S.encounter.name || 'encuentro').replace(/[^\w.-]+/g, '_') + '.json' })
  document.body.append(a); a.click(); a.remove(); status('Exportado y validado contra el esquema')
}

// ---------- Inicio
async function init() {
  await mountModuleHeader()
  S.meta = await api('/api/lancer/meta')
  ;[S.tmplList, S.sitreps, S.envs, S.objectives] = await Promise.all([api('/api/lancer/templates'), api('/api/lancer/sitreps'), api('/api/lancer/environments'), api('/api/lancer/objectives')])
  S.encounter = newEnc()
  S.allClasses = await api('/api/lancer/classes?restricted=1')
  $('#f-role').append(...S.meta.roles.map(r => h('option', { value: r }, r)))
  $('#f-source').append(...S.meta.sources.map(r => h('option', { value: r }, r)))
  for (const id of ['#f-role', '#f-tier', '#f-source', '#f-restricted']) $(id).addEventListener('change', loadClasses)
  $('#f-q').addEventListener('input', () => later(loadClasses, 200))
  $('#btn-new').onclick = () => { S.encId = null; S.encounter = newEnc(); S.metrics = null; renderEnc(); refresh(); listEncounters() }
  $('#btn-add').onclick = () => { $('#add-msg').textContent = ''; $('#dlg-add').showModal() }
  $('#btn-units').onclick = () => { renderUnitsDialog(); $('#dlg-units').showModal() }
  $('#close-add').onclick = () => $('#dlg-add').close(); $('#close-units').onclick = () => $('#dlg-units').close()
  $('#dlg-units').addEventListener('close', () => { renderSummary(); refresh() })
  $('#btn-save').onclick = save; $('#btn-export').onclick = exportJson
  $('#file-import').onchange = (e) => { const f = e.target.files?.[0]; if (f) importCompcon(f); e.target.value = '' }
  $('#sel-open').onchange = (e) => open(e.target.value)
  $('#btn-delete').onclick = async () => { if (!S.encId || !confirm('¿Eliminar este encuentro?')) return; await api('/api/encounters/' + S.encId, { method: 'DELETE' }); S.encId = null; S.encounter = newEnc(); await listEncounters(); renderEnc(); refresh(); status('Eliminado') }
  await Promise.all([loadClasses(), listEncounters()])
  renderEnc(); refresh()
  const toOpen = new URLSearchParams(location.search).get('open'); if (toOpen) await open(toOpen)
}
init().catch(e => status(e.message, true))
