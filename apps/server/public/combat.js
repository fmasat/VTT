// Combat Manager · interfaz. Las reglas se aplican en el servidor; acá solo se arman acciones y se muestran resultados.
import { $, h, api, mountUserBadge, requireUser } from './session.js'
import * as G from '/lib/map-geometry.js'

const q = new URLSearchParams(location.search), combatId = q.get('id')
const canvas = $('#canvas'), ctx = canvas.getContext('2d'), stage = $('#stage')
let user, rec, view, role, map = null, profile, members = [], bgImg = null, bgKey = ''
let selectedId = null, sideTab = 'sheet', mode = null, reach = null, targetInfo = null, hover = null
let busy = false, lastTurnSeq = 0
const viewState = { x: 0, y: 0, zoom: 1 }
let ab = null  // constructor de ataque
let areaPreview = null, areaKey = ''
let tb = null  // constructor de tech

const gm = () => role === 'gm'
const cs = () => view?.combatants ?? []
const byId = (id) => cs().find(c => c.id === id)
const sel = () => byId(selectedId)
const turn = () => view?.turn
const myTurn = (c) => !!c && turn()?.actorId === c.id
const controls = (c) => !!c && (gm() || c.mine)
const alive = (c) => c.deployed && !c.statuses.includes('destroyed')
const toast = (m, bad) => { const t = $('#toast'); t.textContent = m; t.style.background = bad ? 'var(--bad)' : ''; t.showPopover?.(); clearTimeout(toast.t); toast.t = setTimeout(() => t.hidePopover?.(), bad ? 4200 : 2200) }
const setStatus = (m, bad) => { const s = $('#status'); s.textContent = m || ''; s.className = bad ? 'err' : '' }
const COND = { immobilized: 'IMMOBILIZED', impaired: 'IMPAIRED', jammed: 'JAMMED', lock_on: 'LOCK ON', shredded: 'SHREDDED', slowed: 'SLOWED', stunned: 'STUNNED' }
const STAT = { exposed: 'EXPOSED', hidden: 'HIDDEN', invisible: 'INVISIBLE', prone: 'PRONE', shut_down: 'SHUT DOWN', destroyed: 'DESTRUIDO', braced: 'BRACE' }
const SKILLS = [['hull', 'HULL'], ['agi', 'AGILITY'], ['sys', 'SYSTEMS'], ['eng', 'ENGINEERING']]
const DMG = ['Kinetic', 'Explosive', 'Energy', 'Burn', 'Heat']
const frameImgs = new Map()
function frameImg(id) {
  if (!id) return null
  if (!frameImgs.has(id)) { const img = new Image(); img.onload = () => draw(); img.onerror = () => { const base = id.replace(/_alt_.*$/, ''); if (base !== id) { const b = new Image(); b.onload = () => draw(); b.src = `/tokens/frames/${base}.png`; frameImgs.set(id, b) } else frameImgs.set(id, null) }; img.src = `/tokens/frames/${id}.png`; frameImgs.set(id, img) }
  const img = frameImgs.get(id); return img?.complete && img.naturalWidth ? img : null
}
const memberName = (uid) => members.find(m => m.userId === uid)?.displayName ?? '—'

// ================================================================ datos
async function load() {
  const r = await api('/api/combats/' + encodeURIComponent(combatId))
  apply(r)
}
function apply(r) {
  rec = r.combat; view = r.view; role = r.role; profile = r.profile; members = r.members
  map = r.map?.data ?? null
  const key = map?.background ? `${rec.mapId}:${map.background.updatedAt}` : ''
  if (key !== bgKey) { bgKey = key; bgImg = null; if (key) { const img = new Image(); img.onload = () => { bgImg = img; draw() }; img.src = `/api/combats/${combatId}/background?v=${encodeURIComponent(map.background.updatedAt)}` } }
  if (selectedId && !byId(selectedId)) selectedId = null
  // al empezar un turno propio (o cualquiera, para el GM) se selecciona a quien actúa
  const t = view.turn
  if ((t?.seq ?? 0) !== lastTurnSeq && (mode || ab || tb)) { mode = null; ab = null; tb = null }
  if (!t) lastTurnSeq = 0
  if (t?.seq && t.seq !== lastTurnSeq) { lastTurnSeq = t.seq; const a = byId(t.actorId); if (a && controls(a)) { selectedId = a.id; ab = null; tb = null; mode = null; sideTab = 'sheet' } }
  if (!selectedId) selectedId = cs().find(c => c.mine)?.id ?? turn()?.actorId ?? null
  reach = null; targetInfo = null
  renderAll()
  if (mode?.kind === 'move') loadReach()
  if (ab?.active) loadTargets(ab.active)
}
/** Dados físicos: el servidor pide los resultados que faltan (428) y se reenvía la acción con ellos. */
function askDice(need, prev) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'dicedlg' })
    const inputs = need.dice.map(d => h('input', { type: 'number', min: '1', max: String(d.sides), 'aria-label': `d${d.sides} ${d.label ?? ''}` }))
    const close = (v) => { dlg.close(); dlg.remove(); resolve(v) }
    dlg.append(h('h3', {}, 'Resultados de tus dados'), ...need.dice.map((d, i) => h('label', { class: 'line' }, h('span', { class: 'grow' }, `d${d.sides} · ${d.label ?? ''}`), inputs[i])),
      h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => { const vals = inputs.map((x, i) => Math.min(need.dice[i].sides, Math.max(1, Math.round(Number(x.value))))); if (vals.some(v => !v)) return toast('Completá todos los dados', true); close([...prev, ...vals]) } }, 'Confirmar'),
        h('button', { onclick: () => close(null) }, 'Cancelar'), h('button', { onclick: () => close('auto') }, 'Tirar automático esta vez')))
    document.body.append(dlg); dlg.showModal(); inputs[0]?.focus()
  })
}
async function act(action, { quiet } = {}) {
  if (busy) return
  busy = true; setStatus('…')
  try {
    let dice = [], r
    for (;;) {
      try { r = await api(`/api/combats/${combatId}/actions`, { method: 'POST', body: { version: rec.version, action, ...(dice === 'auto' ? { autoDice: true } : { dice }) } }); break }
      catch (e) { if (e.status !== 428 || !e.body?.needDice) throw e; const v = await askDice(e.body.needDice, dice === 'auto' ? [] : dice); if (!v) { setStatus(''); return } dice = v }
    }
    apply(r); setStatus('')
    const last = (r.events ?? []).filter(e => ['attack', 'destroyed', 'structure', 'stress', 'pending'].includes(e.kind)).slice(-1)[0]
    if (last && !quiet) toast(last.text)
    return r
  } catch (e) {
    setStatus('')
    toast(e.message, true)
    if (/cambió/.test(e.message)) await load()
  } finally { busy = false }
}
const query = (q2) => api(`/api/combats/${combatId}/query`, { method: 'POST', body: { query: q2 } })
async function loadReach() {
  const c = sel(); if (!c || !map || !c.cell) return
  try { reach = await query({ type: 'reach', id: c.id }); draw() } catch (e) { toast(e.message, true) }
}
async function loadTargets(weaponKey) {
  const c = sel(); if (!c || !map) return
  try { const list = await query({ type: 'targets', id: c.id, weapon: weaponKey }); targetInfo = new Map(list.map(x => [x.id, x])); draw() } catch { targetInfo = null }
}

function connect() {
  const es = new EventSource(`/api/combats/${combatId}/stream`)
  es.addEventListener('update', (ev) => { const v = JSON.parse(ev.data).version; if (v === -1) { toast('El GM borró este combate', true); return } if (!busy && v > (rec?.version ?? 0)) load().catch(() => {}) })
  es.onerror = () => setStatus('Reconectando…')
  es.addEventListener('hello', () => setStatus(''))
}

// ================================================================ render general
function renderAll() {
  const ended = view.phase === 'ended'
  $('#title').replaceChildren(view.name, h('small', {}, ended ? 'terminado' : view.phase === 'setup' ? 'preparación' : `ronda ${view.round}`))
  document.title = 'VTT · ' + view.name
  const t = turn(), actor = t && byId(t.actorId)
  $('#round').replaceChildren(view.phase !== 'active' ? '' : actor ? h('span', {}, 'Turno de ', h('strong', {}, actor.name)) : t?.hidden ? 'Turno hostil' : h('span', {}, 'Elige: ', h('strong', { class: view.nextSide === 'player' ? 'side-p' : 'side-h' }, view.nextSide === 'player' ? 'jugadores' : 'hostiles')))
  $('#btn-start').hidden = !(gm() && view.phase === 'setup')
  $('#btn-undo').hidden = !gm()
  $('#btn-end').hidden = !(gm() && view.phase !== 'ended');
  renderTracker(); renderPending(); renderSide(); renderModeBar(); draw()
}

function bar(cur, max, cls, label) {
  const pct = max > 0 && cur !== null ? Math.max(0, Math.min(100, (cur / max) * 100)) : 0
  return h('div', { class: 'cbar ' + cls, title: label }, h('i', { style: `width:${pct}%` }), h('span', {}, cur === null ? '?' : `${cur}/${max}`))
}
const pips = (cur, max, cls) => h('span', { class: 'pips ' + cls, title: `${cls === 'st' ? 'STRUCTURE' : 'STRESS'} ${cur}/${max}` }, ...Array.from({ length: max }, (_, i) => h('i', { class: i < cur ? 'on' : '' })))
const chips = (c) => [
  ...c.statuses.filter(s => s !== 'destroyed').map(s => h('span', { class: 'chip st-' + s }, STAT[s])),
  ...c.conditions.map(x => h('span', { class: 'chip cond', title: x.untilEndOfTurn ? 'Hasta el fin de su próximo turno' : 'Hasta que se quite' }, COND[x.id])),
  c.dangerZone ? h('span', { class: 'chip dz' }, 'DANGER ZONE') : null,
  c.burn ? h('span', { class: 'chip burn' }, c.burn > 0 ? `BURN ${c.burn}` : 'BURN') : null,
  c.meltdownAtTurn != null && c.hp !== null ? h('span', { class: 'chip bad' }, 'FUSIÓN') : null
]

function renderTracker() {
  const groups = [['player', 'Jugadores y aliados'], ['hostile', 'Hostiles']]
  const t = turn()
  const row = (c) => {
    const can = view.phase === 'active' && !t && alive(c) && c.remainingTurns > 0 && (gm() || (c.mine && c.side === 'player')) && (c.side === view.nextSide || gm())
    return h('div', { class: 'trow' + (c.id === selectedId ? ' sel' : '') + (t?.actorId === c.id ? ' now' : '') + (!alive(c) ? ' out' : '') + (c.remainingTurns === 0 ? ' done' : ''), onclick: () => select(c.id) },
      h('div', { class: 'tname' }, h('i', { class: 'dot ' + (c.side === 'player' ? (c.kind === 'pc' ? 'p' : 'a') : 'h') }), h('strong', {}, c.name), c.mine ? h('span', { class: 'tag ok' }, 'vos') : null,
        c.kind === 'pilot' && c.mounted ? h('span', { class: 'tag' }, 'montado') : c.jockeyOn ? h('span', { class: 'tag' }, 'JOCKEY') : !c.deployed ? h('span', { class: 'tag rf' }, 'refuerzo') : null, gm() && c.kind === 'npc' && !c.revealed ? h('span', { class: 'tag' }, 'oculto') : null,
        h('span', { class: 'turns', title: 'Turnos que le quedan esta ronda' }, c.activations > 1 ? `${c.remainingTurns}/${c.activations}` : c.remainingTurns ? '●' : '○')),
      c.statuses.includes('destroyed') ? h('div', { class: 'muted small' }, 'Destruido') : c.hp === null
        ? h('div', { class: 'health h-' + c.health }, { healthy: 'Entero', damaged: 'Dañado', critical: 'Muy dañado' }[c.health] ?? '')
        : h('div', { class: 'tbars' }, bar(c.hp, c.stats.hp, 'hp', 'HP'), c.stats.heatcap ? bar(c.heat, c.stats.heatcap, 'heat' + (c.dangerZone ? ' dz' : ''), 'HEAT') : null,
          h('div', { class: 'pp' }, pips(c.structure, c.stats.structure, 'st'), c.stats.heatcap ? pips(c.stress, c.stats.stress, 'ss') : null)),
      h('div', { class: 'chips' }, ...chips(c)),
      can ? h('button', { class: 'mini primary', onclick: (e) => { e.stopPropagation(); act({ type: 'start_turn', id: c.id, force: gm() && c.side !== view.nextSide }) } }, c.side !== view.nextSide ? 'Turno (forzar)' : 'Empezar turno') : null)
  }
  $('#tracker').replaceChildren(...groups.map(([side, label]) => h('section', {}, h('h3', {}, label), ...cs().filter(c => c.side === side).map(row))),
    ...[view.sitrepId || (gm() && view.gmNotes) ? h('details', { class: 'small' }, h('summary', {}, 'Encuentro'), view.gmNotes && gm() ? h('p', {}, view.gmNotes) : null, view.sitrepId ? h('p', { class: 'muted' }, 'Sitrep: ' + view.sitrepId) : null) : null].filter(Boolean))
}

function renderPending() {
  const box = $('#pending'), items = []
  for (const p of view.pending) {
    if (p.kind === 'brace') {
      const c = byId(p.targetId); if (!c) continue
      const mine = controls(c)
      items.push(h('div', { class: 'pend' }, h('strong', {}, `${c.name}: ¿BRACE?`), h('span', { class: 'muted small' }, p.label),
        h('span', { class: 'muted small' }, `Daño: ${p.packet.parts.map(x => `${x.amount} ${x.type}${x.ap ? ' AP' : ''}`).join(' + ')}`),
        mine ? h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => act({ type: 'respond', pendingId: p.id, choice: 'brace' }) }, 'BRACE (mitad, p. 73)'), h('button', { onclick: () => act({ type: 'respond', pendingId: p.id, choice: 'take' }) }, 'Recibir')) : h('span', { class: 'muted small' }, 'Esperando la respuesta…')))
    } else {
      const mover = byId(p.moverId)
      const opps = p.opportunities.filter(o => controls(byId(o.combatantId) ?? { mine: false }))
      items.push(h('div', { class: 'pend' }, h('strong', {}, `${mover?.name ?? 'Alguien'} empieza a moverse: OVERWATCH`),
        ...opps.map(o => { const c = byId(o.combatantId), sel2 = h('select', {}, ...o.weaponKeys.map(k => h('option', { value: k }, c?.weapons.find(w => w.key === k)?.name ?? k)))
          return h('div', { class: 'line' }, h('span', { class: 'grow' }, c?.name ?? '?'), sel2, h('button', { class: 'primary mini', onclick: () => act({ type: 'respond', pendingId: p.id, id: o.combatantId, choice: 'overwatch', weapon: sel2.value }) }, 'Overwatch'), h('button', { class: 'mini', onclick: () => act({ type: 'respond', pendingId: p.id, id: o.combatantId, choice: 'pass' }) }, 'Pasar')) }),
        !opps.length ? h('span', { class: 'muted small' }, 'Esperando a quienes pueden reaccionar…') : null))
    }
  }
  if (gm() && view.pending.length) items.push(h('button', { class: 'mini', onclick: () => act({ type: 'skip_pending' }) }, 'GM: resolver sin reacción'))
  box.replaceChildren(...items); box.hidden = !items.length
}

function renderModeBar() {
  const bar2 = $('#modebar')
  if (!mode) { bar2.hidden = true; return }
  const text = { move: 'Elegí la casilla de destino', place: 'Elegí la celda donde colocarlo', target: 'Clic en los objetivos (o en el centro del BLAST)', pick: mode.label ?? 'Elegí un objetivo', push: 'Elegí la casilla a la que lo empujás' }[mode.kind]
  bar2.replaceChildren(h('span', {}, text), h('button', { class: 'mini', onclick: cancelMode }, 'Cancelar (Esc)'))
  bar2.hidden = false
}
function setMode(m) { mode = m; reach = null; if (m?.kind === 'move') loadReach(); renderModeBar(); draw() }
function cancelMode() { mode = null; reach = null; if (ab) ab.active = null; if (tb) tb.active = null; targetInfo = null; renderModeBar(); renderSide(); draw() }
function select(id) { selectedId = id; if (mode?.kind !== 'target' && mode?.kind !== 'pick') { mode = null; reach = null } if (ab && ab.ownerId !== id) ab = null; if (tb && tb.ownerId !== id) tb = null; sideTab = 'sheet'; renderAll() }

// ================================================================ panel lateral
function renderSide() {
  const tabs = [['sheet', 'Ficha'], ['log', 'Registro'], ...(gm() ? [['gm', 'GM']] : [])]
  $('#side-tabs').replaceChildren(...tabs.map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(k === sideTab), onclick: () => { sideTab = k; renderSide() } }, l)))
  const body = $('#side-body')
  if (sideTab === 'log') body.replaceChildren(...logPanel())
  else if (sideTab === 'gm') body.replaceChildren(...gmPanel())
  else body.replaceChildren(...sheetPanel())
}

function statGrid(c) {
  const s = c.stats
  const cell = (k, v) => h('div', {}, h('span', { class: 'muted' }, k), ' ', h('strong', {}, String(v)))
  return h('div', { class: 'sgrid cstats' }, cell('ARMOR', s.armor), cell('EVASION', s.evasion), cell('E-DEF', s.edef), cell('SPEED', s.speed), cell('SENSORS', s.sensors), cell('SAVE', s.save), cell('SIZE', s.size),
    c.kind === 'pc' ? cell('ATAQUE', '+' + s.attackBonus) : cell('TIER', '+' + s.tierBonus), cell('TECH ATK', (s.techAttack >= 0 ? '+' : '') + s.techAttack),
    cell('HULL', s.hull), cell('AGILITY', s.agi), cell('SYSTEMS', s.sys), cell('ENGINEERING', s.eng), c.kind === 'pc' ? cell('REPAIRS', `${c.repairs}/${s.repcap}`) : null, c.kind === 'pc' ? cell('CORE POWER', c.cp ? 'sí' : 'usado') : null)
}
const rangeTxt = (w) => w.range.map(r => `${r.type} ${r.val}`).join(' · ')
const dmgTxt = (w) => w.damage.map(d => `${d.val} ${d.type}`).join(' + ')
const tagTxt = (w) => w.tags.filter(t => !['tg_npc_weapon'].includes(t.id)).map(t => t.id.replace(/^tg_/, '').replace(/_/g, ' ').toUpperCase() + (t.val !== undefined ? ` ${t.val}` : '')).join(', ')

function sheetPanel() {
  const c = sel()
  if (!c) return [h('p', { class: 'muted' }, 'Elegí un combatiente en la lista o en el mapa.')]
  const out = [
    h('div', { class: 'sheet-head' }, h('h3', {}, c.name), h('span', { class: 'tag' + (c.side === 'player' ? ' ok' : ' bad') }, c.side === 'player' ? (c.kind === 'pc' ? 'PJ' : 'Aliado') : 'Hostil')),
    h('div', { class: 'muted small' }, c.label, c.kind === 'pc' ? ` · ${memberName(c.controller)}` : ''),
  ]
  if (c.hp !== null) out.push(h('div', { class: 'sbars' }, bar(c.hp, c.stats.hp, 'hp', 'HP'), c.overshield ? h('span', { class: 'chip' }, `OVERSHIELD ${c.overshield}`) : null, c.stats.heatcap ? bar(c.heat, c.stats.heatcap, 'heat' + (c.dangerZone ? ' dz' : ''), 'HEAT') : h('span', { class: 'muted small' }, 'Sin HEAT CAP'),
    h('div', { class: 'pp' }, 'STRUCTURE ', pips(c.structure, c.stats.structure, 'st'), c.stats.heatcap ? [' STRESS ', pips(c.stress, c.stats.stress, 'ss')] : null)))
  else out.push(h('p', { class: 'muted small' }, 'Sin SCAN no ves sus números (SCAN, p. 70).'))
  out.push(h('div', { class: 'chips' }, ...chips(c)))
  if (c.hp !== null) out.push(statGrid(c))
  for (const ch of c.pendingChoices ?? []) out.push(choicePanel(c, ch))
  if (controls(c)) out.push(...turnPanel(c))
  if (c.weapons?.length) out.push(h('h3', {}, 'Armas'), ...c.weapons.map(w => weaponCard(c, w)))
  if (c.systems?.length) out.push(h('h3', {}, 'Sistemas y rasgos'), ...c.systems.map(s => systemCard(c, s)))
  if (c.notes && gm()) out.push(h('details', {}, h('summary', {}, 'Notas'), h('p', {}, c.notes)))
  if (gm()) out.push(...gmUnitPanel(c))
  else if (c.mine && view.phase !== 'ended') out.push(selfPanel(c))
  return out
}
/** El jugador anota a mano el daño o calor que recibe por efectos que no resolvió la app. */
function selfPanel(c) {
  const amt = h('input', { type: 'number', min: '0', value: '1', 'aria-label': 'Cantidad' }), type = h('select', {}, ...DMG.map(d => h('option', {}, d))), ap = h('input', { type: 'checkbox' })
  return h('details', { class: 'small' }, h('summary', {}, 'Anotar daño o curación'), h('div', { class: 'line' }, amt, type, h('label', { class: 'chk' }, ap, 'AP'),
    h('button', { class: 'mini', onclick: () => act({ type: 'damage', id: c.id, parts: [{ type: type.value, amount: Number(amt.value), ap: ap.checked }] }) }, 'Recibir'),
    h('button', { class: 'mini', onclick: () => act({ type: 'heal', id: c.id, amount: Number(amt.value) }) }, 'Curar')))
}

function choicePanel(c, ch) {
  if (!controls(c)) return h('div', { class: 'alert' }, ch.note)
  if (ch.kind === 'trauma_mount') {
    const mounts = [...new Set(c.weapons.filter(w => !w.destroyed && !w.integrated).map(w => w.mount))]
    return h('div', { class: 'alert bad' }, h('strong', {}, 'System Trauma: '), ch.note, h('div', { class: 'actions' }, ...mounts.map(m => h('button', { class: 'mini', onclick: () => act({ type: 'resolve_choice', id: c.id, choiceId: ch.id, mount: m }) }, c.weapons.filter(w => w.mount === m).map(w => w.name).join(' + ')))))
  }
  const syss = c.systems.filter(s => !s.destroyed && !s.integrated && (s.kind === 'system' || s.kind === 'tech'))
  return h('div', { class: 'alert bad' }, h('strong', {}, 'System Trauma: '), ch.note, h('div', { class: 'actions' }, ...syss.map(s => h('button', { class: 'mini', onclick: () => act({ type: 'resolve_choice', id: c.id, choiceId: ch.id, system: s.key }) }, s.name))))
}

function turnPanel(c) {
  const t = turn(), out = []
  if (view.phase === 'setup') {
    out.push(h('div', { class: 'actions' }, map ? h('button', { onclick: () => setMode({ kind: 'place', id: c.id }) }, c.cell ? 'Mover token' : 'Colocar en el mapa') : null))
    return out
  }
  if (view.phase !== 'active') return out
  if (!myTurn(c)) {
    if (gm() && map) out.push(h('div', { class: 'actions' }, h('button', { class: 'mini', onclick: () => setMode({ kind: 'place', id: c.id, force: true }) }, 'GM: reubicar token')))
    return out
  }
  const left = (t.quickUsed >= 2 || t.fullUsed) ? 0 : 2 - t.quickUsed
  out.push(h('div', { class: 'turnbox' },
    h('div', { class: 'turninfo' }, h('span', {}, `Movimiento ${t.standardLeft}${t.boostLeft ? ` + boost ${t.boostLeft}` : ''}`), h('span', {}, t.fullUsed ? 'Acción completa usada' : `${left} rápida${left === 1 ? '' : 's'}${t.quickUsed === 0 ? ' o 1 completa' : ''}`), t.overchargeFree ? h('span', { class: 'good' }, `+${t.overchargeFree} por OVERCHARGE`) : null, t.braceRestricted ? h('span', { class: 'warn' }, 'Restringido por BRACE') : null),
    h('div', { class: 'actions' },
      h('button', { onclick: () => setMode({ kind: 'move', id: c.id }), disabled: !(t.standardLeft + t.boostLeft) }, 'Mover'),
      h('button', { onclick: () => act({ type: 'boost', id: c.id }) }, 'Boost'),
      c.statuses.includes('prone') ? h('button', { onclick: () => act({ type: 'stand', id: c.id }) }, 'Pararse') : null,
      h('button', { class: 'primary', onclick: () => act({ type: 'end_turn' }) }, 'Terminar turno')),
    h('div', { class: 'actions' },
      h('button', { class: 'mini', onclick: () => { ab = { ownerId: c.id, mode: 'skirmish', weapons: [], aux: [], targets: {}, center: {}, opts: { acc: 0, diff: 0, consumeLockOn: true, bonus: '' }, active: null }; renderSide() } }, 'Atacar…'),
      h('button', { class: 'mini', onclick: () => { tb = { ownerId: c.id, mode: 'quick', options: [{ option: 'lock_on', target: null }], active: null }; renderSide() } }, 'Tech…'),
      h('button', { class: 'mini', onclick: () => stabilizeDialog(c) }, 'Stabilize'),
      c.kind === 'pc' ? h('button', { class: 'mini', onclick: () => act({ type: 'overcharge', id: c.id }), title: `Calor: ${['1', '1d3', '1d6'][c.overchargeCount] ?? '1d6+4'}` }, 'Overcharge') : null,
      h('button', { class: 'mini', onclick: () => act({ type: 'hide', id: c.id }) }, 'Hide'),
      pickBtn(c, 'Search', 'search'), pickBtn(c, 'Ram', 'ram'), pickBtn(c, 'Grapple', 'grapple'), pickBtn(c, 'Improvisado', 'improvised'),
      h('button', { class: 'mini', onclick: () => act({ type: 'disengage', id: c.id }) }, 'Disengage'),
      c.kind === 'pc' && c.cp ? h('button', { class: 'mini', onclick: () => act({ type: 'core', id: c.id }) }, 'Core System') : null,
      c.statuses.includes('shut_down') ? h('button', { class: 'mini', onclick: () => act({ type: 'bootup', id: c.id }) }, 'Boot up') : h('button', { class: 'mini', onclick: () => act({ type: 'shutdown', id: c.id }) }, 'Shut down'),
      h('button', { class: 'mini danger', onclick: () => { if (confirm(`¿Autodestruir a ${c.name}? Explota al final de su próximo turno.`)) act({ type: 'self_destruct', id: c.id }) } }, 'Self-destruct')),
    Object.keys(t.knockback ?? {}).length ? h('div', { class: 'actions' }, ...Object.entries(t.knockback).filter(([, n]) => n > 0).map(([id, n]) => h('button', { class: 'mini', onclick: () => setMode({ kind: 'push', id, by: c.id }) }, `Empujar a ${byId(id)?.name ?? '?'} (${n})`))) : null,
    extraActions(c),
    checkRow(c)))
  if (ab && ab.ownerId === c.id) out.push(attackBuilder(c))
  if (tb && tb.ownerId === c.id) out.push(techBuilder(c))
  return out
}
const cellBtn = (label, prompt, then) => h('button', { class: 'mini', onclick: () => map ? setMode({ kind: 'cell', label: prompt, then }) : then(null) }, label)
/** Vuelo, pilotos (p. 71–75), GRAPPLE (p. 69), drones y desplegables (p. 105), fusión. */
function extraActions(c) {
  const rows = []
  const alt = h('input', { id: 'fly-alt', type: 'number', min: '0', max: '99', value: String(c.altitude ?? 1), title: 'Altura (en casillas). El movimiento vertical cuenta.' })
  rows.push(h('div', { class: 'line' }, c.flying ? h('button', { class: 'mini on', onclick: () => act({ type: 'fly', id: c.id, on: false }) }, 'Aterrizar') : h('button', { class: 'mini', onclick: () => act({ type: 'fly', id: c.id, on: true, altitude: Number(alt.value) || 1 }) }, 'Volar'),
    'Altura', alt, c.flying ? h('button', { class: 'mini', onclick: () => act({ type: 'fly', id: c.id, on: true, altitude: Number(alt.value), hover: !c.hover }) }, c.hover ? 'Sin estacionario' : 'Estacionario') : null,
    h('span', { class: 'muted small' }, 'Las caídas las resuelve el GM.')))
  const pilot = c.kind === 'pc' && c.linkId ? byId(c.linkId) : null
  if (c.kind === 'pc') rows.push(h('div', { class: 'actions' },
    pilot?.mounted ? cellBtn('Dismount', 'Dismount: casilla adyacente para el piloto', (k) => act({ type: 'dismount', id: c.id, ...(k ? { cell: k } : {}) })) : null,
    pilot?.mounted && !c.ejected ? cellBtn('Eject', 'Eject: casilla hasta 6 de distancia', (k) => act({ type: 'eject', id: c.id, ...(k ? { cell: k } : {}) })) : null,
    c.jockeyOn ? h('button', { class: 'mini', onclick: () => act({ type: 'shake_off', id: c.id }) }, 'Sacarse al piloto de encima') : null))
  if (c.kind === 'pilot') {
    const opt = h('select', {}, h('option', { value: 'distract' }, 'Distract'), h('option', { value: 'shred' }, 'Shred'), h('option', { value: 'damage' }, 'Damage'))
    const wsel = h('select', {}, ...c.weapons.filter(w => !w.destroyed).map(w => h('option', { value: w.key }, w.name)))
    rows.push(h('div', { class: 'actions' },
      !c.mounted && c.linkId ? h('button', { class: 'mini', onclick: () => act({ type: 'mount', id: c.id }) }, 'Mount') : null,
      c.jockeyOn ? h('button', { class: 'mini', onclick: () => act({ type: 'jockey', id: c.id, option: opt.value }) }, 'Jockey') : pickBtnX(c, 'Jockey', (id) => act({ type: 'jockey', id: c.id, target: id, option: opt.value })), opt,
      c.jockeyOn ? cellBtn('Bajarse', 'Bajarse: casilla adyacente', (k) => act({ type: 'jump_off', id: c.id, ...(k ? { cell: k } : {}) })) : null),
      c.weapons.length ? h('div', { class: 'actions' }, wsel, pickBtnX(c, 'Fight', (id) => act({ type: 'fight', id: c.id, weapon: wsel.value, target: id })), h('button', { class: 'mini', onclick: () => act({ type: 'reload', id: c.id, weapon: wsel.value }) }, 'Reload')) : null)
  }
  for (const gp of view.grapples ?? []) {
    if (gp.attackerId !== c.id && gp.defenderId !== c.id) continue
    const other = byId(gp.attackerId === c.id ? gp.defenderId : gp.attackerId)
    rows.push(h('div', { class: 'line' }, h('span', { class: 'grow small' }, `GRAPPLE con ${other?.name ?? '?'}`),
      gp.attackerId === c.id ? h('button', { class: 'mini', onclick: () => act({ type: 'grapple_end', id: c.id, target: other?.id }) }, 'Soltar') : h('button', { class: 'mini', onclick: () => act({ type: 'grapple_break', id: c.id }) }, 'Romper (HULL)'),
      h('button', { class: 'mini', onclick: () => act({ type: 'grapple_contest', id: c.id }) }, 'Disputar control')))
  }
  if (c.meltdownAtTurn !== null && c.meltdownAtTurn !== undefined) rows.push(h('div', { class: 'alert bad' }, 'El reactor va a explotar. ', h('button', { class: 'mini', onclick: () => act({ type: 'retry_meltdown', id: c.id }) }, 'Evitar la fusión (ENGINEERING, completa)')))
  rows.push(deployForm(c))
  return h('div', {}, ...rows)
}
function deployForm(c, sys) {
  const f = { kind: h('select', {}, h('option', { value: 'object' }, 'Desplegable'), h('option', { value: 'drone' }, 'Dron')), name: h('input', { value: sys?.name ?? '', placeholder: 'Nombre' }),
    size: h('input', { type: 'number', step: '0.5', min: '0.5', value: '0.5' }), hp: h('input', { type: 'number', min: '1', value: '5' }), evasion: h('input', { type: 'number', min: '0', value: '10' }), edef: h('input', { type: 'number', min: '0', value: '10' }), armor: h('input', { type: 'number', min: '0', value: '0' }), range: h('input', { type: 'number', min: '1', value: '1' }),
    cost: h('select', {}, ...[['quick', 'rápida'], ['full', 'completa'], ['free', 'libre'], ['protocol', 'protocolo'], ['none', 'sin costo']].map(([k, l]) => h('option', { value: k }, l))) }
  if (sys && /drone/i.test(sys.tags?.map(t => t.id).join(' ') ?? '')) f.kind.value = 'drone'
  const go = (k) => act({ type: 'deploy_item', id: c.id, kind: f.kind.value, name: f.name.value || undefined, size: Number(f.size.value), hp: Number(f.hp.value), evasion: Number(f.evasion.value), edef: Number(f.edef.value), armor: Number(f.armor.value), range: Number(f.range.value), cost: f.cost.value, ...(sys ? { system: sys.key } : {}), ...(k ? { cell: k } : {}) })
  return h('details', { class: 'small' }, h('summary', {}, sys ? `Desplegar ${sys.name}` : 'Desplegar dron u objeto'), h('p', { class: 'muted' }, 'Cargá los valores del sistema (p. 105: si no dice otra cosa, SIZE ½, 5 HP, EVASION 10, E-DEF 10, adyacente).'),
    h('div', { class: 'gmgrid' }, ...Object.entries({ Tipo: f.kind, Nombre: f.name, SIZE: f.size, HP: f.hp, EVASION: f.evasion, 'E-DEF': f.edef, ARMOR: f.armor, Alcance: f.range, Costo: f.cost }).map(([l, el]) => h('label', { class: 'gmnum' }, l, el))),
    h('div', { class: 'actions' }, cellBtn('Elegir casilla y desplegar', 'Desplegar: elegí la casilla', go)))
}
const pickBtnX = (c, label, then) => h('button', { class: 'mini', onclick: () => setMode({ kind: 'pick', label: `${label}: elegí el objetivo`, then }) }, label)
const pickBtn = (c, label, type) => h('button', { class: 'mini', onclick: () => setMode({ kind: 'pick', label: `${label}: elegí el objetivo`, then: (id) => act({ type, id: c.id, target: id }) }) }, label)

function checkRow(c) {
  const sk = h('select', {}, ...SKILLS.map(([k, l]) => h('option', { value: k }, l))), tg = h('input', { type: 'number', value: '10', min: '1', max: '40', 'aria-label': 'Dificultad' })
  return h('details', { class: 'small' }, h('summary', {}, 'Chequeos y salvaciones'), h('div', { class: 'line' }, sk, 'vs', tg,
    h('button', { class: 'mini', onclick: () => act({ type: 'save', id: c.id, skill: sk.value, target: Number(tg.value) }) }, 'Salvación'),
    h('button', { class: 'mini', onclick: () => act({ type: 'skill_check', id: c.id, skill: sk.value, target: Number(tg.value) }) }, 'Skill check (completa)')))
}

function weaponCard(c, w) {
  const state = w.destroyed ? 'DESTRUIDA' : !w.loaded ? 'SIN RECARGAR' : !w.charged ? `RECHARGE ${w.recharge}+` : w.uses === 0 ? 'SIN USOS' : ''
  const inAb = ab && ab.ownerId === c.id
  const picked = inAb && (ab.weapons.includes(w.key) || ab.aux.includes(w.key))
  return h('div', { class: 'wcard' + (w.destroyed ? ' off' : '') + (picked ? ' on' : '') },
    h('div', { class: 'wh' }, h('strong', {}, w.name), h('span', { class: 'muted small' }, `${w.size} ${w.wtype}`), state ? h('span', { class: 'chip bad' }, state) : null, w.uses !== null ? h('span', { class: 'chip' }, `${w.uses}/${w.maxUses}`) : null),
    h('div', { class: 'small' }, w.attackBonus !== null ? h('span', { class: 'wstat' }, `+${w.attackBonus}${w.accuracy ? ` ${w.accuracy > 0 ? '+' : ''}${w.accuracy} acc` : ''}`) : null, h('span', { class: 'wstat' }, rangeTxt(w)), h('span', { class: 'wstat dmg' }, dmgTxt(w))),
    tagTxt(w) ? h('div', { class: 'muted small' }, tagTxt(w)) : null,
    w.effect || w.onHit ? h('details', { class: 'small' }, h('summary', {}, 'Efecto'), w.effect ? h('p', {}, w.effect) : null, w.onHit ? h('p', {}, 'On hit: ' + w.onHit) : null) : null,
    inAb && !w.destroyed ? h('div', { class: 'actions' },
      h('button', { class: 'mini' + (ab.weapons.includes(w.key) ? ' on' : ''), onclick: () => toggleWeapon(w.key, 'weapons') }, ab.weapons.includes(w.key) ? 'Usando' : 'Usar'),
      w.size === 'Auxiliary' ? h('button', { class: 'mini' + (ab.aux.includes(w.key) ? ' on' : ''), title: 'Auxiliar extra del mismo montaje (sin bonus de daño, p. 70)', onclick: () => toggleWeapon(w.key, 'aux') }, '+ auxiliar') : null) : null)
}
function toggleWeapon(key, list) {
  const L = ab[list], i = L.indexOf(key)
  if (i >= 0) { L.splice(i, 1); delete ab.targets[key]; if (ab.active === key) ab.active = null }
  else { L.push(key); ab.targets[key] = []; ab.active = key; setMode({ kind: 'target' }); loadTargets(key) }
  renderSide(); draw()
}
function attackBuilder(c) {
  const opts = ab.opts
  const list = [...ab.weapons, ...ab.aux]
  const go = () => {
    const attacks = list.map(k => ({ weapon: k, targets: ab.targets[k] ?? [], ...(ab.center[k] ? { center: ab.center[k], aim: ab.center[k] } : {}), ...(ab.aux.includes(k) ? { aux: true } : {}), ...(ab.dt?.[k] ? { damageType: ab.dt[k] } : {}) }))
    const bonusDamage = opts.bonus.trim() ? opts.bonus.split(',').map(x => { const [val, type] = x.trim().split(/\s+/); return { val, type: type ? type[0].toUpperCase() + type.slice(1).toLowerCase() : 'Kinetic' } }) : []
    act({ type: 'attack', id: c.id, mode: ab.mode, attacks, options: { acc: Number(opts.acc) || 0, diff: Number(opts.diff) || 0, consumeLockOn: opts.consumeLockOn, bonusDamage } }).then(r => { if (r) { ab = null; cancelMode() } })
  }
  return h('div', { class: 'builder' },
    h('div', { class: 'seg' }, ...[['skirmish', 'Skirmish (rápida)'], ['barrage', 'Barrage (completa)']].map(([k, l]) => h('button', { class: ab.mode === k ? 'on' : '', onclick: () => { ab.mode = k; renderSide() } }, l))),
    h('p', { class: 'muted small' }, ab.mode === 'skirmish' ? 'Un arma (+ un auxiliar distinto del mismo montaje).' : 'Dos armas o una superpesada (+ auxiliares de los montajes usados).'),
    ...list.map(k => { const w = c.weapons.find(x => x.key === k)
      return h('div', { class: 'line' }, h('strong', { class: 'grow' }, w?.name), h('span', { class: 'small' }, (ab.targets[k] ?? []).map(id => byId(id)?.name).join(', ') || h('em', { class: 'muted' }, 'sin objetivo')), ab.center[k] ? h('button', { class: 'mini chip', title: 'Volver a elegir', onclick: () => { delete ab.center[k]; ab.targets[k] = []; ab.active = k; setMode({ kind: 'target' }); renderSide() } }, 'área en ' + ab.center[k] + ' ✕') : null,
        h('button', { class: 'mini' + (ab.active === k ? ' on' : ''), onclick: () => { ab.active = k; setMode({ kind: 'target' }); loadTargets(k); renderSide() } }, 'Apuntar'),
        w?.damageTypeOptions ? h('select', { onchange: (e) => { ab.dt = { ...(ab.dt ?? {}), [k]: e.target.value } } }, ...w.damageTypeOptions.map(o => h('option', {}, o))) : null) }),
    !list.length ? h('p', { class: 'muted small' }, 'Tocá "Usar" en un arma de abajo.') : null,
    h('div', { class: 'line' }, 'Acc', h('input', { type: 'number', min: '0', max: '6', value: String(opts.acc), onchange: (e) => { opts.acc = e.target.value } }), 'Dif', h('input', { type: 'number', min: '0', max: '6', value: String(opts.diff), onchange: (e) => { opts.diff = e.target.value } }),
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: opts.consumeLockOn, onchange: (e) => { opts.consumeLockOn = e.target.checked } }), 'Consumir LOCK ON')),
    c.kind === 'pc' ? h('label', { class: 'small' }, 'Bonus de daño (talentos, sistemas): p. ej. "1d6 Kinetic, 2 Energy"', h('input', { value: opts.bonus, oninput: (e) => { opts.bonus = e.target.value } })) : null,
    h('div', { class: 'actions' }, h('button', { class: 'primary', disabled: !list.length, onclick: go }, 'Atacar'), h('button', { onclick: () => { ab = null; cancelMode() } }, 'Cancelar')))
}

function techBuilder(c) {
  const sys = c.systems.filter(s => s.kind === 'tech' || s.tags.some(t => ['tg_quick_tech', 'tg_full_tech', 'tg_invade'].includes(t.id)))
  const optSel = (o, i) => h('select', { onchange: (e) => { o.option = e.target.value.startsWith('sys:') ? 'system' : e.target.value; o.system = e.target.value.startsWith('sys:') ? e.target.value.slice(4) : undefined; renderSide() } },
    ...[['lock_on', 'Lock On'], ['scan', 'Scan'], ['bolster', 'Bolster'], ['invade', 'Invade (Fragment Signal)']].map(([k, l]) => h('option', { value: k, selected: o.option === k }, l)),
    ...sys.map(s => h('option', { value: 'sys:' + s.key, selected: o.system === s.key }, s.name + (s.techType ? ` (${s.techType})` : ''))))
  const go = () => act({ type: 'tech', id: c.id, mode: tb.mode, options: tb.options.map(o => ({ option: o.option, target: o.target, ...(o.system ? { system: o.system } : {}) })) }).then(r => { if (r) { tb = null; cancelMode() } })
  return h('div', { class: 'builder' },
    h('div', { class: 'seg' }, ...[['quick', 'Quick Tech'], ['full', 'Full Tech']].map(([k, l]) => h('button', { class: tb.mode === k ? 'on' : '', onclick: () => { tb.mode = k; if (k === 'full' && tb.options.length < 2) tb.options.push({ option: 'scan', target: null }); if (k === 'quick') tb.options.length = 1; renderSide() } }, l))),
    ...tb.options.map((o, i) => h('div', { class: 'line' }, optSel(o, i), h('span', { class: 'small grow' }, o.target ? byId(o.target)?.name : h('em', { class: 'muted' }, 'sin objetivo')),
      h('button', { class: 'mini' + (tb.active === i ? ' on' : ''), onclick: () => { tb.active = i; setMode({ kind: 'pick', label: 'Tech: elegí el objetivo', then: (id) => { o.target = id; tb.active = null; mode = null; renderAll() } }) } }, 'Objetivo'))),
    h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: go }, 'Usar'), h('button', { onclick: () => { tb = null; renderSide() } }, 'Cancelar')))
}

function stabilizeDialog(c) {
  if (c.kind === 'npc') return act({ type: 'stabilize', id: c.id })
  const d = h('dialog', { class: 'small' })
  const prim = h('select', {}, h('option', { value: 'cool' }, 'Enfriar: calor a 0 y quitar EXPOSED'), h('option', { value: 'repair', disabled: c.repairs < 1 }, `Gastar 1 REPAIR: HP completo (quedan ${c.repairs})`))
  const sec = h('select', {}, h('option', { value: 'reload' }, 'Recargar las armas LOADING'), h('option', { value: 'burn' }, 'Apagar el burn'), h('option', { value: 'condition' }, 'Quitarme una condición'), h('option', { value: 'ally_condition' }, 'Quitarle una condición a un aliado adyacente'))
  const cond = h('select', {}, ...Object.entries(COND).map(([k, l]) => h('option', { value: k }, l)))
  const ally = h('select', {}, ...cs().filter(x => x.side === c.side && x.id !== c.id && alive(x)).map(x => h('option', { value: x.id }, x.name)))
  d.append(h('div', { class: 'dlg-head' }, h('h2', {}, `STABILIZE · ${c.name}`), h('button', { onclick: () => d.close() }, 'Cerrar')),
    h('div', { class: 'dlg-body stack' }, h('label', {}, 'Primero (p. 71)', prim), h('label', {}, 'Además', sec), h('label', {}, 'Condición', cond), h('label', {}, 'Aliado', ally),
      h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: async () => { const r = await act({ type: 'stabilize', id: c.id, primary: prim.value, secondary: sec.value, condition: cond.value, allyId: ally.value }); if (r) d.close() } }, 'Stabilize (acción completa)'))))
  d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal()
}

function systemCard(c, s) {
  const can = controls(c) && view.phase === 'active' && !s.destroyed
  const grant = h('input', { type: 'checkbox', checked: /quick action as a free action/i.test(s.effect ?? '') })
  const costSel = h('select', { class: 'mini' }, ...[['quick', 'rápida'], ['full', 'completa'], ['free', 'libre'], ['protocol', 'protocolo'], ['reaction', 'reacción'], ['none', 'sin costo']].map(([k, l]) => h('option', { value: k, selected: (s.kind === 'trait' && /free action/i.test(s.effect ?? '') && k === 'free') || (s.tags.some(t => t.id === 'tg_full_action') && k === 'full') || (s.tags.some(t => t.id === 'tg_reaction') && k === 'reaction') || (s.tags.some(t => t.id === 'tg_protocol') && k === 'protocol') }, l)))
  const state = s.destroyed ? 'DESTRUIDO' : !s.charged ? `RECHARGE ${s.recharge}+` : s.uses === 0 ? 'SIN USOS' : ''
  return h('details', { class: 'feat syscard' + (s.destroyed ? ' off' : '') },
    h('summary', {}, h('strong', {}, s.name), ' ', h('span', { class: 'muted small' }, { system: 'sistema', tech: 'tech', trait: 'rasgo', reaction: 'reacción', core: 'core system', talent: 'talento' }[s.kind]), state ? h('span', { class: 'chip bad' }, state) : null, s.uses !== null ? h('span', { class: 'chip' }, `${s.uses}/${s.maxUses}`) : null),
    s.effect ? h('p', {}, s.effect) : null,
    can && s.kind !== 'core' ? h('div', { class: 'line' }, costSel, h('label', { class: 'chk', title: 'Si el efecto da una acción rápida gratis (p. ej. la Initiative del Everest)' }, grant, 'da una rápida gratis'), h('button', { class: 'mini', onclick: () => act({ type: 'activate', id: c.id, system: s.key, cost: costSel.value, grantQuick: grant.checked }) }, 'Activar')) : null,
    can && s.tags.some(t => t.id === 'tg_deployable' || t.id === 'tg_drone') ? deployForm(c, s) : null)
}

// ---- GM: unidad seleccionada
function gmUnitPanel(c) {
  const num = (k, v) => h('label', { class: 'gmnum' }, k, h('input', { type: 'number', min: '0', value: String(v ?? 0), onchange: (e) => act({ type: 'adjust', id: c.id, patch: { [k]: Number(e.target.value) } }, { quiet: true }) }))
  const dmgAmt = h('input', { type: 'number', min: '0', value: '5', 'aria-label': 'Cantidad' }), dmgType = h('select', {}, ...DMG.map(d => h('option', {}, d))), ap = h('input', { type: 'checkbox' })
  // El GM maneja todo; puede pasarle a un jugador el control de un aliado (NPC, dron) o de otro personaje
  const ctrl = c.side === 'player' ? h('label', { class: 'line small' }, 'Lo controla', h('select', { onchange: (e) => act({ type: 'adjust', id: c.id, patch: { controller: e.target.value || null } }) },
    h('option', { value: '' }, 'GM'), ...members.map(m => h('option', { value: m.userId, selected: m.userId === c.controller }, m.displayName + (m.role === 'gm' ? ' (GM)' : ''))))) : null
  return [
    h('h3', {}, 'GM'), ctrl,
    h('div', { class: 'gmgrid' }, num('hp', c.hp), num('heat', c.heat), num('structure', c.structure), num('stress', c.stress), num('repairs', c.repairs), num('burn', c.burn), num('overshield', c.overshield), num('activations', c.activations)),
    h('div', { class: 'line' }, 'Daño', dmgAmt, dmgType, h('label', { class: 'chk' }, ap, 'AP'), h('button', { class: 'mini', onclick: () => act({ type: 'damage', id: c.id, parts: [{ type: dmgType.value, amount: Number(dmgAmt.value), ap: ap.checked }] }) }, 'Aplicar'),
      h('button', { class: 'mini', onclick: () => act({ type: 'heal', id: c.id, amount: Number(dmgAmt.value) }) }, 'Curar')),
    h('div', { class: 'chips toggles' }, ...Object.entries(COND).map(([k, l]) => { const on = c.conditions.some(x => x.id === k); return h('button', { class: 'mini' + (on ? ' on' : ''), title: on ? 'Quitar' : 'Hasta el fin de su próximo turno (Mayús: hasta quitarla)', onclick: (e) => act({ type: 'condition', id: c.id, condition: k, on: !on, until: e.shiftKey ? 'manual' : 'next' }) }, l) })),
    h('div', { class: 'chips toggles' }, ...Object.entries(STAT).map(([k, l]) => { const on = c.statuses.includes(k); return h('button', { class: 'mini' + (on ? ' on' : ''), onclick: () => act({ type: 'status', id: c.id, status: k, on: !on }) }, l) })),
    h('div', { class: 'actions' },
      c.kind === 'npc' ? h('button', { class: 'mini', onclick: () => act({ type: 'reveal', id: c.id, revealed: !c.revealed }) }, c.revealed ? 'Ocultar a jugadores' : 'Mostrar a jugadores') : null,
      !c.deployed && c.kind !== 'pilot' ? h('button', { class: 'mini primary', onclick: () => act({ type: 'deploy', id: c.id }).then(() => map && setMode({ kind: 'place', id: c.id, force: true })) }, 'Desplegar refuerzo') : null,
      map ? h('button', { class: 'mini', onclick: () => setMode({ kind: 'place', id: c.id, force: true }) }, 'Reubicar') : null,
      c.kind === 'pc' ? h('button', { class: 'mini', onclick: () => act({ type: 'adjust', id: c.id, patch: { cp: !c.cp } }) }, c.cp ? 'Quitar CP' : 'Dar CP') : null,
      h('button', { class: 'mini danger', onclick: () => { if (confirm(`¿Sacar a ${c.name} del combate?`)) act({ type: 'remove', id: c.id }) } }, 'Sacar')),
    c.weapons?.some(w => w.destroyed || !w.loaded || !w.charged || w.uses === 0) || c.systems?.some(s => s.destroyed || !s.charged || s.uses === 0)
      ? h('div', { class: 'actions' }, ...[...c.weapons, ...c.systems].filter(x => x.destroyed || x.loaded === false || !x.charged || x.uses === 0).map(x => h('button', { class: 'mini', onclick: () => act({ type: 'repair_item', id: c.id, key: x.key, refill: true }) }, `Restaurar ${x.name}`))) : null
  ]
}

// ---- GM: combate
let classCache = null
function gmPanel() {
  const st = view.settings
  const q2 = h('input', { placeholder: 'Buscar clase NPC (p. ej. Assault)' }), tier = h('select', {}, ...[1, 2, 3].map(t => h('option', { value: t }, 'T' + t)))
  const side = h('select', {}, h('option', { value: 'enemy' }, 'Hostil'), h('option', { value: 'ally' }, 'Aliado')), rf = h('input', { type: 'checkbox' })
  const results = h('div', { class: 'clist small' })
  const search = async () => {
    classCache ??= await api('/api/lancer/classes?restricted=1')
    const t = q2.value.trim().toLowerCase()
    results.replaceChildren(...classCache.filter(c => !t || c.name.toLowerCase().includes(t)).slice(0, 12).map(c => h('div', { class: 'crow' }, h('strong', {}, c.name), h('span', { class: 'muted' }, c.role), h('button', { class: 'mini', onclick: async () => {
      const r = await act({ type: 'add_npc', classId: c.id, tier: Number(tier.value), side: side.value, reinforcement: rf.checked })
      const added = r && cs()[cs().length - 1]
      if (added) { selectedId = added.id; sideTab = 'sheet'; if (map && added.deployed) setMode({ kind: 'place', id: added.id, force: true }); renderAll() }
    } }, 'Sumar'))))
  }
  q2.addEventListener('input', search)
  const pcs = h('div', {})
  api(`/api/campaigns/${rec.campaignId}/combat-options`).then(o => {
    const inCombat = new Set(cs().map(c => c.ref?.pilotId).filter(Boolean))
    pcs.replaceChildren(...o.pilots.filter(p => !inCombat.has(p.id)).map(p => h('div', { class: 'line' }, h('span', { class: 'grow' }, `${p.name} (${p.player})`), h('button', { class: 'mini', onclick: () => act({ type: 'add_pc', pilotId: p.id }) }, 'Sumar'))))
  }).catch(() => {})
  const note = h('input', { placeholder: 'Nota para el registro' })
  return [
    h('h3', {}, 'Turnos'),
    h('div', { class: 'actions' }, h('button', { class: 'mini', onclick: () => act({ type: 'set_next_side', side: view.nextSide === 'player' ? 'hostile' : 'player' }) }, `Pasar la elección a ${view.nextSide === 'player' ? 'hostiles' : 'jugadores'}`),
      turn() ? h('button', { class: 'mini', onclick: () => act({ type: 'end_turn' }) }, 'Terminar el turno en curso') : null),
    h('h3', {}, 'Sumar NPC'), h('div', { class: 'line' }, q2, tier, side, h('label', { class: 'chk' }, rf, 'Refuerzo')), results,
    h('h3', {}, 'Sumar PJ de la campaña'), pcs,
    h('h3', {}, 'Ajustes'),
    h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: st.showNpcNumbers, onchange: (e) => act({ type: 'settings', showNpcNumbers: e.target.checked }) }), 'Mostrar a los jugadores los números de los NPC sin SCAN'),
    h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: st.autoMeltdownSaves, onchange: (e) => act({ type: 'settings', autoMeltdownSaves: e.target.checked }) }), 'Tirar solo las salvaciones de las explosiones de reactor'),
    h('label', {}, 'Daño del terreno peligroso ', h('select', { onchange: (e) => act({ type: 'settings', dangerousDamageType: e.target.value }) }, ...['Kinetic', 'Explosive', 'Energy', 'Burn'].map(d => h('option', { selected: st.dangerousDamageType === d }, d)))),
    h('h3', {}, 'Registro'), h('div', { class: 'line' }, note, h('button', { class: 'mini', onclick: () => note.value.trim() && act({ type: 'note', text: note.value }) }, 'Anotar')),
    h('h3', {}, 'Combate'),
    h('div', { class: 'actions' }, view.phase === 'ended' ? h('button', { class: 'mini', onclick: () => act({ type: 'reopen' }) }, 'Reabrir') : null,
      h('button', { class: 'mini danger', onclick: async () => { if (confirm('¿Borrar este combate? No se puede deshacer.')) { await api('/api/combats/' + combatId, { method: 'DELETE' }); location.href = `/campaign.html?id=${rec.campaignId}&tab=combats` } } }, 'Borrar combate'))
  ]
}

function logPanel() {
  const expr = h('input', { placeholder: '2d6+3', 'aria-label': 'Dados' })
  const roll = () => expr.value.trim() && act({ type: 'roll', id: sel() && controls(sel()) ? sel().id : undefined, expr: expr.value.trim() })
  const list = h('div', { class: 'log' }, ...[...view.log].reverse().map(e => h('div', { class: 'lg lg-' + e.kind + (e.gmOnly ? ' gmonly' : '') }, h('span', { class: 'muted small' }, `R${e.round}`), ' ', e.text)))
  const manual = (view.settings.manualDice ?? []).includes(user.id)
  return [h('label', { class: 'chk small', title: 'Las acciones gastan su costo y te piden los resultados de los dados que tiraste en la mesa' }, h('input', { type: 'checkbox', checked: manual, onchange: (e) => act({ type: 'dice_mode', manual: e.target.checked }) }), 'Tiro dados físicos (cargo los resultados a mano)'),
    h('div', { class: 'line' }, expr, h('button', { class: 'mini', onclick: roll }, 'Tirar')), list]
}

// ================================================================ mapa
function resize() {
  const dpr = window.devicePixelRatio || 1, r = stage.getBoundingClientRect()
  canvas.width = Math.max(1, Math.round(r.width * dpr)); canvas.height = Math.max(1, Math.round(r.height * dpr))
  canvas.style.width = r.width + 'px'; canvas.style.height = r.height + 'px'; draw()
}
function contentSize() { const s = G.gridPixelSize(map.grid); return { width: Math.max(s.width + (map.grid.offsetX || 0), map.background?.width ?? 0), height: Math.max(s.height + (map.grid.offsetY || 0), map.background?.height ?? 0) } }
function fit() {
  if (!map) return
  const r = stage.getBoundingClientRect(), s = contentSize()
  viewState.zoom = Math.min(4, Math.max(0.05, Math.min((r.width - 40) / s.width, (r.height - 40) / s.height)))
  viewState.x = (r.width - s.width * viewState.zoom) / 2; viewState.y = (r.height - s.height * viewState.zoom) / 2; draw()
}
const toMapXY = (ev) => { const r = canvas.getBoundingClientRect(); return { x: (ev.clientX - r.left - viewState.x) / viewState.zoom, y: (ev.clientY - r.top - viewState.y) / viewState.zoom } }
const cellFromEvent = (ev) => { if (!map) return null; const p = toMapXY(ev), c = G.cellAt(map.grid, p.x, p.y); return G.inBounds(map.grid, c.c, c.r) ? c : null }
let raf = 0
function draw() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint() }); refreshArea() }
const areaOf = (w) => w?.range.find(r => ['Blast', 'Burst', 'Cone', 'Line'].includes(r.type))
async function refreshArea() {
  const c = sel(), w = ab?.active ? c?.weapons.find(x => x.key === ab.active) : null, pat = areaOf(w)
  if (!pat || !map || !c?.cell) { if (areaPreview) { areaPreview = null; draw() } areaKey = ''; return }
  const aim = ab.center[ab.active] ?? (pat.type === 'Burst' ? null : hover && G.cellKey(hover.c, hover.r))
  const key = `${c.id}|${w.key}|${aim}`; if (key === areaKey) return; areaKey = key
  if (pat.type !== 'Burst' && !aim) { areaPreview = null; return }
  try { const r = await query({ type: 'area', id: c.id, weapon: w.key, aim }); if (areaKey === key) { areaPreview = r; draw() } } catch { /* fuera del mapa */ }
}
function poly(c, r) { const pts = G.cellPolygon(map.grid, c, r); ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y); ctx.closePath() }
const hexA = (color, a) => { const n = parseInt(color.slice(1), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})` }

function paint() {
  const dpr = window.devicePixelRatio || 1
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#0b0c0e'; ctx.fillRect(0, 0, canvas.width, canvas.height)
  if (!map) { ctx.fillStyle = '#9097a0'; ctx.font = `${14 * dpr}px Segoe UI, sans-serif`; ctx.fillText('Combate sin mapa: las distancias y la cobertura las decide el GM.', 20 * dpr, 30 * dpr); $('#hud').textContent = ''; return }
  const g = map.grid, L = map.layers ?? {}
  ctx.setTransform(dpr * viewState.zoom, 0, 0, dpr * viewState.zoom, dpr * viewState.x, dpr * viewState.y)
  const px = 1 / viewState.zoom, s = G.gridPixelSize(g)
  ctx.fillStyle = bgImg ? '#1a1c20' : '#3b4048'; ctx.fillRect(g.offsetX, g.offsetY, s.width, s.height)
  if (bgImg && L.background?.visible !== false) ctx.drawImage(bgImg, 0, 0, map.background.width, map.background.height)
  // terreno
  const markDef = (id) => profile.marks.find(m => m.id === id)
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  for (const [k, t] of Object.entries(map.terrain ?? {})) {
    const p = G.parseKey(k); if (!p) continue
    const defs = (t.marks ?? []).map(markDef).filter(Boolean)
    if (t.structure) { poly(p.c, p.r); ctx.fillStyle = hexA(profile.structure?.color ?? '#4a5568', 0.85); ctx.fill(); ctx.strokeStyle = '#cbd5e0'; ctx.lineWidth = 1.5 * px; ctx.stroke() }
    else if (defs.length) { poly(p.c, p.r); ctx.fillStyle = hexA(defs[0].color, 0.42); ctx.fill() }
    const lab = [t.structure ? `■${t.structure}` : '', defs.map(d => d.short).join(' '), t.elevation ? `H${t.elevation}` : ''].filter(Boolean).join(' ')
    if (lab && g.cellSize * viewState.zoom > 30) { const ctr = G.cellCenter(g, p.c, p.r); ctx.font = `600 ${Math.min(14, g.cellSize * 0.24)}px Bahnschrift, sans-serif`; ctx.fillStyle = '#fffc'; ctx.fillText(lab, ctr.x, ctr.y + g.cellSize * 0.32) }
  }
  for (const z of map.zones ?? []) { ctx.fillStyle = hexA(z.color, 0.18); for (const k of z.cells) { const p = G.parseKey(k); if (p) { poly(p.c, p.r); ctx.fill() } } }
  // grilla
  if (g.opacity > 0) { ctx.strokeStyle = hexA(g.color, g.opacity); ctx.lineWidth = px; ctx.beginPath(); for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) { const pts = G.cellPolygon(g, c, r); ctx.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y); ctx.closePath() } ctx.stroke() }
  // alcance de movimiento
  if (mode?.kind === 'move' && reach) {
    for (const x of reach.cells) { const p = G.parseKey(x.cell); poly(p.c, p.r); ctx.fillStyle = x.stop ? '#e8782a40' : '#4f8fe03a'; ctx.fill() }
  }
  if ((mode?.kind === 'place' || mode?.kind === 'push' || mode?.kind === 'cell') && hover) { poly(hover.c, hover.r); ctx.strokeStyle = '#f2a516'; ctx.lineWidth = 3 * px; ctx.stroke() }
  // área de BLAST
  // áreas (BLAST, BURST, CONE, LINE; p. 64): las calcula el servidor
  if (areaPreview) for (const k of areaPreview.cells) { const p = G.parseKey(k); if (p) { poly(p.c, p.r); ctx.fillStyle = '#e0524a33'; ctx.fill() } }
  // tokens
  for (const c of cs()) {
    if (!c.cell || !c.deployed) continue
    const p = G.parseKey(c.cell), dead = c.statuses.includes('destroyed'), size = c.stats.size ?? 1
    // huella por SIZE (p. 59): 1 hex, triángulo de 3, 7, 12, 19…; SIZE ½ y pilotos, más chicos dentro de su hex
    const fp = G.footprint(g, p.c, p.r, size), cens = fp.map(x => G.cellCenter(g, x.c, x.r))
    const ctr = { x: cens.reduce((a, b) => a + b.x, 0) / cens.length, y: cens.reduce((a, b) => a + b.y, 0) / cens.length }
    const small = c.kind === 'pilot' || c.kind === 'drone' || c.kind === 'object' ? 0.55 : size < 1 ? 0.7 : 1
    const rad = (Math.max(0, ...cens.map(q => Math.hypot(q.x - ctr.x, q.y - ctr.y))) + g.cellSize * 0.48) * small
    const col = c.side === 'player' ? (c.kind === 'pc' ? '#4f8fe0' : '#3fb26b') : '#e0524a'
    const shape = () => { ctx.beginPath(); for (const x of fp) { const pts = G.cellPolygon(g, x.c, x.r).map(q => ({ x: ctr.x + (q.x - ctr.x) * small, y: ctr.y + (q.y - ctr.y) * small })); ctx.moveTo(pts[0].x, pts[0].y); for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y); ctx.closePath() } }
    if (c.kind === 'pilot') { ctx.beginPath(); ctx.arc(ctr.x, ctr.y, rad * 0.8, 0, Math.PI * 2) } else shape()
    ctx.fillStyle = dead ? '#2a2d33' : hexA(col, c.kind === 'pc' ? 0.55 : 0.85); ctx.fill()
    const img = c.kind === 'pc' && !dead ? frameImg(c.ref?.frameId) : null
    if (img) { ctx.save(); shape(); ctx.clip(); const sz = rad * 2; ctx.drawImage(img, ctr.x - sz / 2, ctr.y - sz / 2, sz, sz); ctx.restore() }
    if (c.kind === 'pilot') { ctx.beginPath(); ctx.arc(ctr.x, ctr.y, rad * 0.8, 0, Math.PI * 2) } else shape()
    ctx.lineWidth = (c.id === selectedId ? 4 : 2) * px; ctx.strokeStyle = c.id === selectedId ? '#f2a516' : turn()?.actorId === c.id ? '#fff' : '#000c'
    if (c.statuses.includes('hidden')) ctx.setLineDash([5 * px, 4 * px])
    ctx.stroke(); ctx.setLineDash([])
    if (turn()?.actorId === c.id) { ctx.beginPath(); ctx.arc(ctr.x, ctr.y, rad + 5 * px, 0, Math.PI * 2); ctx.strokeStyle = '#ffffffaa'; ctx.lineWidth = 2 * px; ctx.stroke() }
    // NPC: nombre de la clase; PJ sin arte: nombre del frame; resto: iniciales
    const label = c.kind === 'npc' ? (c.name || '?') : c.kind === 'pc' && !img ? (c.label?.split(' · ').pop() || initials(c.name)) : img ? '' : c.kind === 'pilot' ? 'P' : initials(c.name)
    if (label) { ctx.fillStyle = dead ? '#9097a0' : '#fff'; let fs = Math.max(8, rad * 0.42); ctx.font = `700 ${fs}px Bahnschrift, sans-serif`; while (fs > 7 && ctx.measureText(label).width > rad * 1.7) { fs -= 1; ctx.font = `700 ${fs}px Bahnschrift, sans-serif` } ctx.fillText(label, ctr.x, ctr.y + px) }
    if (c.flying || c.altitude) { ctx.fillStyle = '#111d'; ctx.fillRect(ctr.x - rad * 0.95, ctr.y - rad * 0.95, 26 * px, 14 * px); ctx.fillStyle = '#7fd4ff'; ctx.font = `700 ${10 * px}px Bahnschrift, sans-serif`; ctx.fillText(`↑${c.altitude ?? 0}`, ctr.x - rad * 0.95 + 13 * px, ctr.y - rad * 0.95 + 7 * px) }
    if (c.jockeyOn) { ctx.fillStyle = '#f2a516'; ctx.font = `700 ${11 * px}px Bahnschrift, sans-serif`; ctx.fillText('J', ctr.x + rad * 0.75, ctr.y + rad * 0.6) }
    if (dead) { ctx.strokeStyle = '#e0524a'; ctx.lineWidth = 3 * px; ctx.beginPath(); ctx.moveTo(ctr.x - rad * 0.6, ctr.y - rad * 0.6); ctx.lineTo(ctr.x + rad * 0.6, ctr.y + rad * 0.6); ctx.moveTo(ctr.x + rad * 0.6, ctr.y - rad * 0.6); ctx.lineTo(ctr.x - rad * 0.6, ctr.y + rad * 0.6); ctx.stroke() }
    // barra de HP debajo
    if (!dead && c.hp !== null && c.stats.hp) { const bw = rad * 1.8, y = ctr.y + rad + 3 * px; ctx.fillStyle = '#000b'; ctx.fillRect(ctr.x - bw / 2, y, bw, 4 * px); ctx.fillStyle = '#3fb26b'; ctx.fillRect(ctr.x - bw / 2, y, bw * Math.max(0, c.hp / c.stats.hp), 4 * px) }
    if (c.conditions.length || c.statuses.some(s => s !== 'destroyed')) { ctx.beginPath(); ctx.arc(ctr.x + rad * 0.75, ctr.y - rad * 0.75, 4 * px, 0, Math.PI * 2); ctx.fillStyle = '#f2a516'; ctx.fill() }
    // marcadores de objetivo
    const ti = targetInfo?.get(c.id)
    if (mode?.kind === 'target' && ti) { ctx.beginPath(); ctx.arc(ctr.x, ctr.y, rad + 8 * px, 0, Math.PI * 2); ctx.strokeStyle = !ti.los ? '#e0524a' : !ti.inRange ? '#7b828c' : ti.cover === 'hard' ? '#e8782a' : ti.cover === 'soft' ? '#f2d516' : '#3fb26b'; ctx.lineWidth = 2 * px; ctx.setLineDash([4 * px, 3 * px]); ctx.stroke(); ctx.setLineDash([]) }
    if (ab?.active && (ab.targets[ab.active] ?? []).includes(c.id)) { ctx.beginPath(); ctx.arc(ctr.x, ctr.y, rad + 11 * px, 0, Math.PI * 2); ctx.strokeStyle = '#f2a516'; ctx.lineWidth = 3 * px; ctx.stroke() }
  }
  hud()
}
const initials = (n) => { const w = n.split(/\s+/).filter(Boolean); return (w.length > 1 ? w.map(x => x[0]).join('') : (w[0] ?? '?').slice(0, 2)).slice(0, 3).toUpperCase() }
function hud() {
  const parts = []
  if (hover) {
    const k = G.cellKey(hover.c, hover.r), t = map.terrain?.[k], here = cs().find(c => c.cell === k)
    parts.push(k)
    if (t?.elevation) parts.push(`H${t.elevation}`); if (t?.structure) parts.push(`■${t.structure}`)
    for (const m of t?.marks ?? []) parts.push(profile.marks.find(x => x.id === m)?.name ?? m)
    if (here) parts.push(here.name)
    const s = sel(); if (s?.cell && G.parseKey(s.cell)) parts.push(`${G.distance(map.grid, G.parseKey(s.cell), hover)} hex desde ${s.name}`)
    const ti = here && targetInfo?.get(here.id); if (ti) parts.push(`${ti.los ? 'con línea de visión' : 'SIN línea de visión'}${ti.cover !== 'none' ? ` · cobertura ${ti.cover === 'hard' ? 'dura' : 'blanda'}` : ''}${ti.inRange ? '' : ' · fuera de alcance'}`)
    const rc = mode?.kind === 'move' && reach?.cells.find(x => x.cell === k); if (rc) parts.push(`costo ${rc.cost}${rc.stop ? ' · queda ENGAGED' : ''}`)
  }
  $('#hud').textContent = parts.join(' · ')
}

// interacción con el mapa
let drag = null
canvas.addEventListener('pointerdown', (ev) => {
  if (ev.button === 1 || ev.button === 2 || ev.shiftKey) { drag = { x: ev.clientX, y: ev.clientY, vx: viewState.x, vy: viewState.y, moved: false }; canvas.setPointerCapture(ev.pointerId); return }
  drag = { x: ev.clientX, y: ev.clientY, vx: viewState.x, vy: viewState.y, moved: false, click: true }
  canvas.setPointerCapture(ev.pointerId)
})
canvas.addEventListener('pointermove', (ev) => {
  const c = cellFromEvent(ev); if ((c?.c !== hover?.c) || (c?.r !== hover?.r)) { hover = c; draw() }
  if (drag && (Math.abs(ev.clientX - drag.x) + Math.abs(ev.clientY - drag.y) > 4)) { drag.moved = true; viewState.x = drag.vx + ev.clientX - drag.x; viewState.y = drag.vy + ev.clientY - drag.y; draw() }
})
canvas.addEventListener('pointerup', (ev) => { const d = drag; drag = null; if (d?.click && !d.moved) onCell(cellFromEvent(ev)) })
canvas.addEventListener('contextmenu', (e) => e.preventDefault())
canvas.addEventListener('wheel', (ev) => {
  ev.preventDefault(); const r = canvas.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top
  const z = Math.min(6, Math.max(0.05, viewState.zoom * (ev.deltaY < 0 ? 1.12 : 1 / 1.12)))
  viewState.x = mx - (mx - viewState.x) * (z / viewState.zoom); viewState.y = my - (my - viewState.y) * (z / viewState.zoom); viewState.zoom = z; draw()
}, { passive: false })

function tokenAt(k) { const here = cs().filter(c => c.cell === k && c.deployed); return here.find(alive) ?? here[0] ?? null }
async function onCell(cell) {
  if (!cell) return
  const k = G.cellKey(cell.c, cell.r), tok = tokenAt(k)
  if (mode?.kind === 'move') {
    const c = sel(); if (!reach?.cells.some(x => x.cell === k)) return toast('No llegás a esa casilla', true)
    const r = await act({ type: 'move', id: c.id, to: k, ...(c.flying ? { altitude: Number($('#fly-alt')?.value ?? c.altitude) } : {}) }, { quiet: true }); if (r) { mode = null; reach = null; renderAll() }
    return
  }
  if (mode?.kind === 'place') { const r = await act({ type: 'place', id: mode.id, cell: k }, { quiet: true }); if (r) cancelMode(); return }
  if (mode?.kind === 'cell') { const then = mode.then; const r = await then(k); if (r) cancelMode(); return }
  if (mode?.kind === 'push') { const r = await act({ type: 'forced_move', id: mode.id, by: mode.by, to: k }); if (r) cancelMode(); return }
  if (mode?.kind === 'pick') { if (!tok) return; const then = mode.then; mode = null; renderModeBar(); await then(tok.id); return }
  if (mode?.kind === 'target' && ab?.active) {
    const w = sel()?.weapons.find(x => x.key === ab.active), pat = areaOf(w)
    if (pat && pat.type !== 'Burst' && !ab.center[ab.active]) { // BLAST: centro · CONE/LINE: dirección. Entran todos los que toca el área
      ab.center[ab.active] = k
      try { const r = await query({ type: 'area', id: sel().id, weapon: w.key, aim: k }); ab.targets[ab.active] = r.targets; areaPreview = r } catch (e) { toast(e.message, true) }
    } else if (pat?.type === 'Burst' && !(ab.targets[ab.active] ?? []).length) {
      try { const r = await query({ type: 'area', id: sel().id, weapon: w.key }); ab.targets[ab.active] = r.targets } catch (e) { toast(e.message, true) }
    } else if (tok && tok.id !== sel()?.id) { // se puede sacar o sumar a mano (p. ej. aliados que el GM excluye)
      const L = ab.targets[ab.active] ?? (ab.targets[ab.active] = []), i = L.indexOf(tok.id)
      if (i >= 0) L.splice(i, 1); else if (pat) L.push(tok.id); else { L.length = 0; L.push(tok.id) }
    }
    renderSide(); draw(); return
  }
  if (tok) select(tok.id)
}

window.addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, textarea, select')) return
  if (e.key === 'Escape') cancelMode()
  if (e.key === '0') fit()
})
new ResizeObserver(resize).observe(stage)

// ================================================================ arranque
$('#btn-fit').onclick = fit
$('#btn-start').onclick = () => act({ type: 'start' })
$('#btn-end').onclick = () => { if (confirm('¿Terminar el combate?')) act({ type: 'end' }) }
$('#btn-undo').onclick = async () => { try { apply(await api(`/api/combats/${combatId}/undo`, { method: 'POST' })); toast('Se deshizo la última acción') } catch (e) { toast(e.message, true) } }

try {
  user = await requireUser()
  if (!combatId) throw new Error('Falta el combate')
  await load()
  const nav = document.querySelector('.nav')
  nav.prepend(h('a', { href: `/play.html?campaign=${encodeURIComponent(rec.campaignId)}`, class: 'back' }, '← Jugar'))
  mountUserBadge(user)
  resize(); fit(); connect()
} catch (e) {
  document.querySelector('.combat-layout').replaceChildren(h('main', { class: 'narrow' }, h('p', { class: 'form-err' }, e.message), h('a', { href: '/home.html' }, 'Volver al inicio')))
}
// Ayuda para pruebas automatizadas: centro de una celda en coordenadas de pantalla.
window.__cellToScreen = (c, r) => { const p = G.cellCenter(map.grid, c, r), b = canvas.getBoundingClientRect(); return { x: b.left + viewState.x + p.x * viewState.zoom, y: b.top + viewState.y + p.y * viewState.zoom } }
