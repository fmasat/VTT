// Combat Manager · interfaz. Las reglas se aplican en el servidor; acá solo se arman acciones y se muestran resultados.
import { $, h, api, mountUserBadge, requireUser, tg } from './session.js'
import * as G from '/lib/map-geometry.js'
import { attachPinch } from './gestures.js'
import { LOG_FILTERS, rollsText } from './combat-log.js'
import { showShortcuts } from './combat-help.js'
import { macrosBar } from './macros.js'
import { runTour, tourSeen } from './tour.js'
import { applyPatch } from '/lib/patch.js'
import { connectCampaign, mountChat, showEntry } from './table.js'
import { openSheet } from './sheet.js'

const q = new URLSearchParams(location.search), combatId = q.get('id')
const canvas = $('#canvas'), ctx = canvas.getContext('2d'), stage = $('#stage')
/** @type {any} */ let user
/** @type {any} */ let rec
/** @type {any} */ let view
let role, map = null, profile, members = [], bgImg = null, bgKey = ''
let selectedId = null, sideTab = 'sheet', mode = null, reach = null, targetInfo = null, hover = null
let busy = false, lastTurnSeq = 0
const viewState = { x: 0, y: 0, zoom: 1 }
let ab = null  // constructor de ataque
/** Elección en curso de PREDATORY LOGIC: arma del afectado y tipo de daño. */
let forced = null
let areaPreview = null, areaKey = ''
let tb = null  // constructor de tech
let marked = [] // objetivos marcados con clic derecho para el próximo ataque o tech del que tiene el turno (se borran al cambiar de turno)
let sharedMarks = [] // marcas de los demás (servidor, efímeras): [{ userId, name, seq, ids }]
let shareMarks = (() => { try { return localStorage.getItem('vtt.shareMarks') !== '0' } catch { return true } })()
let campaignVoice = null
let dockTab = 'move', tool = 'select', ruler = null, tpl = { pattern: 'Blast', val: 1, origin: null, preview: null, key: '' }
let tokDrag = null, chargeInfo = null
/** Paneles abiertos (turnos y ficha). Se recuerda en este navegador. */
const panels = (() => { try { return { tracker: true, side: true, ...JSON.parse(localStorage.getItem('vtt.panels') ?? '{}') } } catch { return { tracker: true, side: true } } })()

const gm = () => role === 'gm'
const cs = () => view?.combatants ?? []
const byId = (id) => cs().find(c => c.id === id)
const sel = () => byId(selectedId)
const turn = () => view?.turn
const myTurn = (c) => !!c && turn()?.actorId === c.id
const own = (c) => c.controller === user.id // `mine` incluye los PJ que el GM le cedió
/** GM: un protocolo de este combatiente ya sería retroactivo (actuó en su turno, o su turno terminó). Ver `spendRetro` en el motor. */
const retroFor = (c) => gm() && view?.phase === 'active' && !!c && (myTurn(c) ? !!(turn().moved || turn().quickUsed || turn().fullUsed) : c.turnCount > 0)
const protoLabel = (c) => retroFor(c) ? 'protocolo · retroactivo' : 'protocolo'
const controls = (c) => !!c && (gm() || c.mine)
const alive = (c) => c.deployed && !c.statuses.includes('destroyed')
let toastTimer = 0
const toast = (m, bad = false) => { const t = $('#toast'); t.textContent = m; t.style.background = bad ? 'var(--bad)' : ''; t.showPopover?.(); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidePopover?.(), bad ? 4200 : 2200) }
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
const npcImgs = new Map()
let artVariants = {}, depRules = null, tokenArt = {}
const customImgs = new Map()
/** Arte subido por el jugador (ficha del personaje → Tokens). */
function customArt(pilotId, slot) {
  const meta = tokenArt[pilotId]?.[slot]; if (!meta) return null
  const url = `/api/pilots/${encodeURIComponent(pilotId)}/art/${encodeURIComponent(slot)}?v=${encodeURIComponent(meta.updatedAt)}`
  if (!customImgs.has(url)) { const img = /** @type {any} */ (new Image()); img._custom = true; img.onload = () => draw(); img.onerror = () => customImgs.set(url, null); img.src = url; customImgs.set(url, img) }
  const img = customImgs.get(url); return img?.complete && img.naturalWidth ? img : null
}
fetch('/tokens/deployables/rules.json').then(r => r.ok ? r.json() : null).then(j => { depRules = j; if (view) { renderSide(); draw() } }).catch(() => {})
const depImgs = new Map()
function depImg(art) { if (!depImgs.has(art)) { const img = new Image(); img.onload = () => draw(); img.onerror = () => depImgs.set(art, null); img.src = `/tokens/deployables/${encodeURIComponent(art)}.png`; depImgs.set(art, img) } const img = depImgs.get(art); return img?.complete && img.naturalWidth ? img : null }
/** Drones y desplegables: arte elegido por el GM o la primera regla de rules.json que coincide. */
function depArt(c) {
  const ow = c.linkId ? byId(c.linkId) : null, sy = ow?.systems?.find(s => s.key === c.ref?.unitId)
  if (!c.art && ow?.ref?.pilotId && sy) { const mine = customArt(ow.ref.pilotId, `dep:${sy.id}`); if (mine) return mine }
  if (c.art) return depImg(c.art)
  if (!depRules) return null
  const owner = c.linkId ? byId(c.linkId) : null, sys = owner?.systems?.find(s => s.key === c.ref?.unitId)
  const text = `${c.name} ${sys?.name ?? ''}`.toLowerCase(), frame = String(owner?.ref?.frameId ?? '')
  for (const r of depRules.rules) {
    if (r.ownerFrame && !frame.includes(r.ownerFrame)) continue
    if (r.text && !new RegExp(r.text, 'i').test(text)) continue
    if (r.kind && r.kind !== c.kind) continue
    return depImg(r.pick ? r.pick[[...String(c.id)].reduce((a, ch) => a + ch.charCodeAt(0), 0) % r.pick.length] : r.art)
  }
  return null
}
fetch('/tokens/npcs/variants.json').then(r => r.ok ? r.json() : {}).then(j => { artVariants = { ...artVariants, ...(j ?? {}) }; if (view) { renderSide(); draw() } }).catch(() => {})
let frameVariants = {}
fetch('/tokens/frames/variants.json').then(r => r.ok ? r.json() : {}).then(j => { frameVariants = j ?? {}; if (view) { renderSide(); draw() } }).catch(() => {})
/** Arte de la clase de NPC (tokens/npcs/<classId>.png); si no hay, el token muestra el nombre. */
function npcImg(classId) {
  if (!classId) return null
  if (!npcImgs.has(classId)) { const img = new Image(); img.onload = () => draw(); img.onerror = () => npcImgs.set(classId, null); img.src = `/tokens/npcs/${encodeURIComponent(classId)}.png`; npcImgs.set(classId, img) }
  const img = npcImgs.get(classId); return img?.complete && img.naturalWidth ? img : null
}
/** Variante por template (p. ej. `npcc_ronin__npct_elite.png`) y si no, la de la clase. */
const hurt = (c) => c.hp !== null && c.hp !== undefined ? c.stats.hp && c.hp <= c.stats.hp / 2 : c.health === 'damaged' || c.health === 'critical'
/** Pilotos a pie: arte de humano (alterna entre dos por id). */
const pilotArt = (c) => npcImg(c.art ? `npcc_human__${c.art}` : [...String(c.id)].reduce((a, ch) => a + ch.charCodeAt(0), 0) % 2 ? 'npcc_human__v2' : 'npcc_human')
const npcArt = (c) => { if (hurt(c)) { const v = npcImg(`${c.ref?.classId}__half`); if (v) return v } if (c.art) { const v = npcImg(`${c.ref?.classId}__${c.art}`); if (v) return v } for (const t of c.ref?.templateIds ?? []) { const v = npcImg(`${c.ref.classId}__${t}`); if (v) return v } return npcImg(c.ref?.classId) }
/** Color del marco por template de NPC: ULTRA lila, ELITE amarillo (null = color del bando). El Behemoth ya incluye ULTRA (Enhanced Combat). */
const rankColor = (c) => {
  if (c.kind !== 'npc') return null
  const t = c.ref?.templateIds ?? []
  return t.includes('npct_ultra') || c.ref?.classId === 'encombat_special_npcc_behemoth' ? '#c58cff' : t.includes('npct_elite') ? '#ffd829' : null
}
const memberName = (uid) => members.find(m => m.userId === uid)?.displayName ?? '—'

// ================================================================ datos
async function load() {
  const r = await api('/api/combats/' + encodeURIComponent(combatId))
  apply(r)
}
let lastFull = null // última respuesta completa: base para aplicar los parches del tiempo real
function apply(r) {
  lastFull = r
  rec = r.combat; view = r.view; role = r.role; profile = r.profile; members = r.members; tokenArt = r.tokenArt ?? {}
  sharedMarks = r.marks ?? sharedMarks; campaignVoice = r.campaign?.voiceUrl ?? null
  feedNew()
  map = r.map?.data ?? null
  const key = map?.background ? `${rec.mapId}:${map.background.updatedAt}` : ''
  if (key !== bgKey) { bgKey = key; bgImg = null; if (key) { const img = new Image(); img.onload = () => { bgImg = img; draw() }; img.src = `/api/combats/${combatId}/background?v=${encodeURIComponent(map.background.updatedAt)}` } }
  if (selectedId && !byId(selectedId)) selectedId = null
  // al empezar un turno propio (o cualquiera, para el GM) se selecciona a quien actúa
  const t = view.turn
  if ((t?.seq ?? 0) !== lastTurnSeq) marked = []
  if ((t?.seq ?? 0) !== lastTurnSeq && (mode || ab || tb)) { mode = null; ab = null; tb = null }
  if (!t) lastTurnSeq = 0
  if (t?.seq && t.seq !== lastTurnSeq) { lastTurnSeq = t.seq; const a = byId(t.actorId); if (a && controls(a)) { selectedId = a.id; ab = null; tb = null; mode = null; sideTab = 'sheet'; dockTab = 'move' } }
  if (!selectedId) selectedId = (cs().find(own) ?? cs().find(c => c.mine))?.id ?? turn()?.actorId ?? null
  reach = null; targetInfo = null
  renderAll()
  if (mode?.kind === 'move') loadReach()
  if (ab?.active) loadTargets(ab.active)
}
/** Modo de dados de este usuario: ask (preguntar en cada tirada), auto (la app tira) o manual (cargo mis dados). */
const diceMode = () => { try { return localStorage.getItem('vtt.diceMode') || 'ask' } catch { return 'ask' } }
const setDiceMode = (m) => { try { localStorage.setItem('vtt.diceMode', m) } catch { /* sin almacenamiento */ } }
/**
 * El servidor avisa qué dados hacen falta (428) antes de tirar: se elige tirar en la app o cargar los resultados.
 * @returns {Promise<{ values: number[]; auto: boolean } | null>}
 */
function askDice(need, prev, autoFill = false) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'dicedlg' })
    const inputs = need.dice.map(d => h('input', { type: 'number', min: '1', max: String(d.sides), step: '1', required: true, 'aria-label': `d${d.sides} ${d.label ?? ''}` }))
    const result = h('p', { class: 'dice-result mono', hidden: true, 'aria-live': 'polite' })
    const close = (v) => { dlg.close(); dlg.remove(); resolve(v) }
    // "Usar mis resultados": toma lo escrito; si falta un dado o no es un entero entre 1 y sus caras, no resuelve y lo pide
    const manualOk = () => {
      const bad = []
      const vals = inputs.map((x, i) => {
        const raw = String(x.value).trim(), v = Number(raw), ok = raw !== '' && Number.isInteger(v) && v >= 1 && v <= need.dice[i].sides
        x.classList.toggle('invalid', !ok); x.setAttribute('aria-invalid', String(!ok)); if (!ok) bad.push(i)
        return v
      })
      if (bad.length) { inputs[bad[0]].focus(); return toast(`Falta o no es válido: ${bad.map(i => `d${need.dice[i].sides}${need.dice[i].label ? ` (${need.dice[i].label})` : ''}`).join(', ')}. Cargá un entero entre 1 y las caras del dado.`, true) }
      close({ values: [...prev, ...vals], auto: false })
    }
    // "Tirar en la app": tira acá, rellena los campos, muestra el resultado y sigue con esos valores
    const rollHere = () => {
      const vals = need.dice.map(d => { const a = new Uint32Array(1); crypto.getRandomValues(a); return 1 + (a[0] % d.sides) })
      inputs.forEach((x, i) => { x.value = String(vals[i]); x.classList.remove('invalid'); x.disabled = true })
      result.textContent = 'Resultado: ' + need.dice.map((d, i) => `d${d.sides}${d.label ? ` ${d.label}` : ''} → ${vals[i]}`).join(' · ')
      result.hidden = false
      dlg.querySelectorAll('.actions button').forEach(b => { b.disabled = true })
      setTimeout(() => close({ values: [...prev, ...vals], auto: true }), 1200)
    }
    inputs.forEach(x => x.addEventListener('keydown', (e) => { if (e.key === 'Enter') manualOk() }))
    dlg.append(h('div', { class: 'bl-head' }, h('span', {}, 'TIRADA REQUERIDA'), h('span', { class: 'mono muted' }, `${need.dice.length} dado${need.dice.length === 1 ? '' : 's'}`)),
      ...need.dice.map((d, i) => h('label', { class: 'line dice-row' }, h('span', { class: 'mono die' }, `d${d.sides}`), h('span', { class: 'grow small' }, d.label ?? ''), inputs[i])),
      result,
      h('div', { class: 'actions' },
        h('button', { class: 'primary', onclick: rollHere }, 'Tirar en la app'),
        h('button', { onclick: manualOk }, 'Usar mis resultados'),
        h('button', { onclick: () => close(null) }, 'Cancelar')),
      h('p', { class: 'muted small' }, 'Podés cambiar el modo en Registro: preguntar siempre, tirar siempre en la app o cargar siempre a mano.'))
    // Esc cierra el diálogo sin pasar por los botones: vale como Cancelar (si no, la acción queda colgada y la mesa deja de
    // responder). Con los dados ya tirados no cancela: sigue con ese resultado.
    dlg.addEventListener('close', () => { if (result.hidden) { dlg.remove(); resolve(null) } })
    document.body.append(dlg); dlg.showModal(); (diceMode() === 'manual' ? inputs[0] : dlg.querySelector('button.primary'))?.focus()
    if (autoFill) rollHere()   // la misma acción pidió más dados después de "Tirar en la app": se siguen tirando en la app
  })
}
/** @param {any} action @param {{ quiet?: boolean }} [opts] */
async function act(action, { quiet = false } = {}) {
  if (busy) return
  if (action.id && retroFor(byId(action.id))) action = { ...action, retro: true }   // solo afecta a los protocolos
  busy = true; setStatus('…')
  try {
    let dice = [], r, rolledHere = false
    for (;;) {
      const mode2 = diceMode(), body = { version: rec.version, action, ...(mode2 === 'auto' ? { autoDice: true } : { dice, askDice: true }) }
      try { r = await api(`/api/combats/${combatId}/actions`, { method: 'POST', body }); break }
      catch (e) {
        if (e.status !== 428 || !e.body?.needDice) throw e
        // el servidor pide los dados que faltan (p. ej. el daño después de impactar); los ya cargados se mantienen
        const v = await askDice(e.body.needDice, dice, rolledHere); if (!v) { setStatus(''); return }
        rolledHere = rolledHere || v.auto
        dice = v.values
      }
    }
    apply(r); setStatus('')
    const last = (r.events ?? []).filter(e => ['attack', 'destroyed', 'structure', 'stress', 'pending'].includes(e.kind)).slice(-1)[0]
    if (last && !quiet) toast(last.text)
    if (!quiet && action.type !== 'apply_effects') offerEffects(r.events ?? [])
    if (!quiet) offerMoveOptions(r.events ?? [])
    return r
  } catch (e) {
    setStatus('')
    toast(e.message, true)
    if (/cambió/.test(e.message)) await load()
  } finally { busy = false }
}
const query = (q2) => api(`/api/combats/${combatId}/query`, { method: 'POST', body: { query: q2 } })

// ---------- efectos propuestos desde el texto oficial: se revisan, se editan y se confirman (nunca se aplican solos)
const EFFECT_KINDS = { damage: 'Daño', heat: 'Calor', condition: 'Condición', status: 'Estado', overshield: 'Overshield', heal: 'Recuperar HP', clear_heat: 'Limpiar calor', knockback: 'Empuje (KNOCKBACK)', save: 'Salvación' }
const CONDS = ['immobilized', 'impaired', 'jammed', 'lock_on', 'shredded', 'slowed', 'stunned'], STATS = ['prone', 'invisible', 'hidden', 'exposed']
const SAVE_SK = [['hull', 'HULL'], ['agi', 'AGILITY'], ['sys', 'SYSTEMS'], ['eng', 'ENGINEERING']]
/** Recordatorio de movimientos de talentos o armas que se habilitan (después de atacar, SKIRMISH, BOOST): se ofrecen, no se aplican. */
function offerMoveOptions(events) {
  for (const e of events) {
    const x = e.ref?.moveOffer; if (!x) continue
    const c = cs().find(y => y.id === x.actorId); if (!c || !(gm() || c.mine)) continue
    const opts = (c.moveOptions ?? []).filter(o => x.keys.includes(o.key)); if (!opts.length) continue
    const d = h('dialog', { class: 'tac-dlg move-offer' })
    d.append(h('div', { class: 'dlg-head' }, h('h2', {}, `MOVIMIENTO DISPONIBLE · ${c.name}`), h('button', { onclick: () => d.close() }, 'No, seguir')),
      h('div', { class: 'dlg-body' }, ...opts.map(o => h('div', { class: 'line' },
        h('button', { class: 'mini primary', onclick: () => { d.close(); startBonusMove(c, o.key) } }, `Usar ${o.name}`),
        h('span', { class: 'small' }, ` ${o.distance == null ? 'reposicionar' : (o.teleport ? 'teletransporte ' : o.fly ? 'vuela ' : 'mueve ') + o.distance} · ${COST_ES[o.cost] ?? o.cost}`),
        o.note ? h('div', { class: 'small muted' }, o.note) : null))))
    d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal()
    return
  }
}
/** Junta los efectos que dejó una acción (on hit de un ataque, sistema o core activado) y abre la revisión. */
function offerEffects(events) {
  const groups = new Map()
  for (const e of events) {
    const x = e.ref?.effects; if (!x) continue
    const c = cs().find(y => y.id === x.actorId); if (!c || !(gm() || c.mine)) continue
    const k = `${x.actorId}|${x.key}|${x.part}`
    const g = groups.get(k) ?? { ...x, targetIds: [] }; for (const t of x.targetIds) if (!g.targetIds.includes(t)) g.targetIds.push(t); groups.set(k, g)
  }
  ;(async () => { for (const g of groups.values()) await effectsDialog(g.actorId, g.key, g.part, g.targetIds, false) })()
}
/** Diálogo de revisión. `force`: abrirlo aunque el texto no proponga nada (para agregar efectos a mano). */
async function effectsDialog(actorId, key, part, targetIds = [], force = true) {
  let info; try { info = await query({ type: 'effects', id: actorId, key, part }) } catch (e) { toast(e.message, true); return }
  if (!info.proposals.length && !force) return
  const actor = cs().find(c => c.id === actorId)
  const others = cs().filter(c => c.deployed !== false && !(c.statuses ?? []).includes('destroyed'))
  const tgtOpts = (cur) => [h('option', { value: '*', selected: cur === '*' }, `Todos los impactados (${targetIds.length})`), ...others.map(c => h('option', { value: c.id, selected: cur === c.id }, c.id === actorId ? `${c.name} (quien lo usa)` : c.name))]
  const rows = []
  const defTarget = (t) => t === 'self' ? actorId : targetIds.length > 1 ? '*' : targetIds[0] ?? ''
  const row = (e) => {
    const st = { ...e, targetId: defTarget(e.target), saveTarget: info.saveTarget }
    const on = h('input', { type: 'checkbox', checked: e.checked, 'aria-label': 'Aplicar' })
    const tsel = h('select', { 'aria-label': 'Objetivo', onchange: (ev) => { st.targetId = ev.target.value } }, h('option', { value: '' }, '— objetivo —'), ...(targetIds.length > 1 ? tgtOpts(st.targetId) : others.map(c => h('option', { value: c.id, selected: st.targetId === c.id }, c.id === actorId ? `${c.name} (quien lo usa)` : c.name))))
    const amt = ['damage', 'heat', 'overshield', 'heal', 'clear_heat', 'knockback'].includes(e.kind) ? h('input', { value: st.amount ?? '', style: 'width:5.5em', 'aria-label': 'Valor', onchange: (ev) => { const v = ev.target.value.trim(); st.amount = /^\d+$/.test(v) ? Number(v) : v } }) : null
    const dtype = e.kind === 'damage' ? h('select', { 'aria-label': 'Tipo de daño', onchange: (ev) => { st.damageType = ev.target.value } }, ...['Kinetic', 'Explosive', 'Energy', 'Burn'].map(t => h('option', { value: t, selected: st.damageType === t }, t))) : null
    const ap = e.kind === 'damage' ? h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: !!st.ap, onchange: (ev) => { st.ap = ev.target.checked } }), ' AP') : null
    const cond = e.kind === 'condition' ? h('select', { onchange: (ev) => { st.condition = ev.target.value } }, ...CONDS.map(x => h('option', { value: x, selected: st.condition === x }, x.toUpperCase().replace('_', ' ')))) : null
    const stat = e.kind === 'status' ? h('select', { onchange: (ev) => { st.status = ev.target.value } }, ...STATS.map(x => h('option', { value: x, selected: st.status === x }, x.toUpperCase()))) : null
    const until = e.kind === 'condition' ? h('select', { onchange: (ev) => { st.until = ev.target.value } }, h('option', { value: 'next', selected: st.until !== 'manual' }, 'hasta el fin de su próximo turno'), h('option', { value: 'manual', selected: st.until === 'manual' }, 'hasta que se quite')) : null
    const save = e.kind === 'save' ? h('span', {}, h('select', { onchange: (ev) => { st.save.skill = ev.target.value } }, ...SAVE_SK.map(([k, l]) => h('option', { value: k, selected: st.save?.skill === k }, l))), ' vs ',
      h('input', { type: 'number', value: st.saveTarget, style: 'width:4em', 'aria-label': 'Save target', onchange: (ev) => { st.saveTarget = Number(ev.target.value) } }),
      h('div', { class: 'small muted' }, 'Si falla: ', (st.save?.effects ?? []).map(x => `${EFFECT_KINDS[x.kind]} ${x.amount ?? ''} ${x.damageType ?? x.condition ?? x.status ?? ''}`.trim()).join(', ') || '— (resolver a mano)', st.save?.halfOnSuccess ? ' · si salva, mitad del daño' : '')) : null
    rows.push({ on, st })
    return h('div', { class: 'fx-row' }, h('label', { class: 'fx-k' }, on, ' ', EFFECT_KINDS[e.kind] ?? e.kind), amt, dtype, ap, cond, stat, until, save, tsel, e.text ? h('div', { class: 'small muted fx-src' }, '“', e.text, '”') : null)
  }
  const list = h('div', { class: 'fx-list' }, ...info.proposals.map(row))
  const addSel = h('select', { 'aria-label': 'Agregar efecto' }, h('option', { value: '' }, '+ agregar efecto…'), ...Object.entries(EFFECT_KINDS).filter(([k]) => k !== 'save').map(([k, l]) => h('option', { value: k }, l)))
  addSel.onchange = () => { const k = addSel.value; if (!k) return; list.append(row({ kind: k, target: 'target', amount: ['damage', 'heat', 'overshield', 'heal', 'clear_heat', 'knockback'].includes(k) ? 1 : undefined, damageType: 'Kinetic', condition: 'impaired', status: 'prone', until: 'next', text: '', checked: true })); addSel.value = '' }
  const d = h('dialog', { class: 'tac-dlg fx-dlg' })
  const ok = h('button', { class: 'primary', onclick: async () => {
    const effects = []
    for (const { on, st } of rows) {
      if (!on.checked) continue
      if (!st.targetId) { toast('Falta elegir el objetivo de un efecto', true); return }
      for (const t of st.targetId === '*' ? targetIds : [st.targetId]) effects.push({ ...st, targetId: t, text: undefined })
    }
    if (!effects.length) { d.close(); return }
    d.close(); await act({ type: 'apply_effects', id: actorId, source: info.source, effects })
  } }, 'Aplicar los marcados')
  d.append(h('div', { class: 'dlg-head' }, h('h2', {}, `EFECTOS · ${info.source}`), h('button', { onclick: () => d.close() }, 'Cerrar')),
    h('div', { class: 'dlg-body' }, h('p', { class: 'small muted' }, `${actor?.name ?? ''}: propuestas leídas del texto oficial. Revisalas, cambiá valores u objetivos, y confirmá. Nada se aplica sin tu confirmación.`),
      info.text ? h('details', {}, h('summary', {}, 'Texto completo'), h('p', { class: 'small' }, info.text)) : null, list, h('div', { class: 'line' }, addSel, h('span', { class: 'grow' }), ok)))
  d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal()
}
async function loadReach() {
  const c = sel(); if (!c || !map || !c.cell) return
  try { reach = await query({ type: 'reach', id: c.id }); draw() } catch (e) { toast(e.message, true) }
}
async function loadTargets(weaponKey) {
  const c = sel(); if (!c || !map) return
  try { const list = await query({ type: 'targets', id: c.id, weapon: weaponKey, consumeLockOn: ab?.opts?.consumeLockOn !== false, lunge: !!ab?.lunge }); targetInfo = new Map(list.map(x => [x.id, x])); if (ab) { (ab.info ??= {})[weaponKey] = targetInfo; renderBuilder() } draw() } catch { targetInfo = null }
}

function connect() {
  const es = new EventSource(`/api/combats/${combatId}/stream`)
  // tiempo real incremental: el servidor manda solo lo que cambió de mi vista; si me falta la base, pido todo
  es.addEventListener('patch', (ev) => {
    let p; try { p = JSON.parse(ev.data) } catch { return }
    if (busy || !lastFull || p.version <= (rec?.version ?? 0)) return
    if (p.base !== rec.version || (p.mapVersion ?? null) !== (lastFull.map?.version ?? null)) { load().catch(() => {}); return }
    try { apply({ ...lastFull, events: [], marks: sharedMarks, view: applyPatch(lastFull.view, p.ops), combat: { ...lastFull.combat, version: p.version } }); setStatus('') }
    catch { load().catch(() => {}) }
  })
  es.addEventListener('marks', (ev) => { try { sharedMarks = JSON.parse(ev.data); draw() } catch { /* */ } })
  es.addEventListener('ping', (ev) => { try { addPing(JSON.parse(ev.data)) } catch { /* */ } })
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
  $('#score').replaceChildren(...scoreChip())
  $('#btn-start').hidden = !(gm() && view.phase === 'setup')
  $('#btn-undo').hidden = !gm()
  $('#btn-end').hidden = !(gm() && view.phase !== 'ended');
  renderTracker(); renderPending(); renderSide(); renderModeBar(); renderTools(); renderPhone(); mapSummary(); draw()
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
    const a = t && byId(t.actorId), canMark = a && controls(a) && a.id !== c.id && alive(c) && view.phase === 'active'
    return h('div', { class: 'trow' + (c.id === selectedId ? ' sel' : '') + (t?.actorId === c.id ? ' now' : '') + (!alive(c) ? ' out' : '') + (c.remainingTurns === 0 ? ' done' : ''), role: 'button', tabindex: '0', 'aria-label': `${c.name}${c.mine ? (own(c) ? ' (tuyo)' : ' (compartido)') : ''}${t?.actorId === c.id ? ', tiene el turno' : ''}`, onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); select(c.id) } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); tokenMenu(c, r.left + 20, r.top + 10) } }, onclick: () => select(c.id), oncontextmenu: (e) => { e.preventDefault(); tokenMenu(c, e.clientX, e.clientY) } },
      h('div', { class: 'tname' }, h('i', { class: 'dot ' + (c.side === 'player' ? (c.kind === 'pc' ? 'p' : 'a') : 'h') }), h('strong', {}, c.name), c.mine ? h('span', { class: 'tag ok' }, own(c) ? 'vos' : 'compartido') : null,
        c.kind === 'pilot' && c.mounted ? h('span', { class: 'tag' }, 'montado') : c.jockeyOn ? h('span', { class: 'tag' }, 'JOCKEY') : !c.deployed ? h('span', { class: 'tag rf' }, 'refuerzo') : null, gm() && c.kind === 'npc' && !c.revealed ? h('span', { class: 'tag' }, 'oculto') : null,
        h('span', { class: 'turns', title: 'Turnos que le quedan esta ronda' }, c.activations > 1 ? `${c.remainingTurns}/${c.activations}` : c.remainingTurns ? '●' : '○')),
      c.statuses.includes('destroyed') ? h('div', { class: 'muted small' }, 'Destruido') : c.hp === null
        ? h('div', { class: 'health h-' + c.health }, { healthy: 'Entero', damaged: 'Dañado', critical: 'Muy dañado' }[c.health] ?? '')
        : h('div', { class: 'tbars' }, bar(c.hp, c.stats.hp, 'hp', 'HP'), c.stats.heatcap ? bar(c.heat, c.stats.heatcap, 'heat' + (c.dangerZone ? ' dz' : ''), 'HEAT') : null,
          h('div', { class: 'pp' }, pips(c.structure, c.stats.structure, 'st'), c.stats.heatcap ? pips(c.stress, c.stats.stress, 'ss') : null)),
      h('div', { class: 'chips' }, ...chips(c)),
      can ? h('button', { class: 'mini primary', onclick: (e) => { e.stopPropagation(); act({ type: 'start_turn', id: c.id, force: gm() && c.side !== view.nextSide }) } }, c.side !== view.nextSide ? 'Turno (forzar)' : 'Empezar turno') : null,
      canMark ? h('button', { class: 'mini mark-btn' + (marked.includes(c.id) ? ' on' : ''), 'aria-pressed': String(marked.includes(c.id)), title: `Objetivo para el próximo ataque o tech de ${a.name}`, onclick: (e) => { e.stopPropagation(); toggleMark(c); renderTracker() } }, marked.includes(c.id) ? '🎯 Objetivo' : 'Marcar objetivo') : null,
      c.cell && sel()?.cell && c.id !== selectedId && map ? h('div', { class: 'muted small dist' }, `${G.distance(map.grid, G.parseKey(sel().cell), G.parseKey(c.cell))} hex de ${sel().name}`) : null)
  }
  // Ocultos y refuerzos quedan fuera de la iniciativa hasta que aparecen; las secciones de estructura no tienen turno
  const waiting = (c) => c.kind === 'npc' && (!c.revealed || !c.deployed)
  const inInit = cs().filter(c => !c.section && !waiting(c)), held = cs().filter(waiting), secs = cs().filter(c => c.section)
  $('#tracker').replaceChildren(...[objectiveBox()].filter(Boolean), ...groups.map(([side, label]) => h('section', {}, h('h3', {}, label), ...inInit.filter(c => c.side === side).map(row))),
    ...(held.length ? [h('section', {}, h('h3', {}, 'En espera (ocultos y refuerzos)'), ...held.map(row))] : []),
    ...(secs.length ? [h('section', {}, h('h3', {}, 'Estructuras destructibles'), ...secs.map(row))] : []),
    ...[view.sitrepId || view.environment || (gm() && view.gmNotes) ? h('details', { class: 'small' }, h('summary', {}, 'Encuentro'), view.gmNotes && gm() ? h('p', {}, view.gmNotes) : null, view.sitrepId ? h('p', { class: 'muted' }, 'Sitrep: ' + view.sitrepId) : null,
      view.environment ? h('p', {}, h('b', {}, 'Entorno: ' + view.environment.name + '. '), view.environment.text, view.environment.source ? h('span', { class: 'muted' }, ` (${view.environment.source})`) : null) : null) : null].filter(Boolean))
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
    } else if (p.kind === 'forced_attack') {
      const card = forcedCard(p); if (card) items.push(card)
    } else if (p.kind === 'interrupt') {
      const pr = byId(p.protectorId), tg = byId(p.targetId), at = byId(p.attackerId); if (!pr) continue
      const mine = controls(pr)
      items.push(h('div', { class: 'pend' }, h('strong', {}, `${at?.name ?? 'Un hostil'} ataca a ${tg?.name ?? '?'}: Battlefield Awareness de ${pr.name}`),
        h('span', { class: 'muted small' }, 'Mimic Mesh (p. 204): moverse 3 hacia el aliado antes de que se resuelva el ataque.'),
        mine ? h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => startBonusMove(pr, 'mimic_mesh', (k) => act({ type: 'respond', pendingId: p.id, choice: 'move', ...(k ? { to: k } : {}) })) }, 'Moverse'), h('button', { onclick: () => act({ type: 'respond', pendingId: p.id, choice: 'pass' }) }, 'Pasar')) : h('span', { class: 'muted small' }, 'Esperando la respuesta…')))
    } else {
      const mover = byId(p.moverId)
      const opps = p.opportunities.filter(o => controls(byId(o.combatantId) ?? { mine: false }))
      items.push(h('div', { class: 'pend' }, h('strong', {}, `${mover?.name ?? 'Alguien'} empieza a moverse`),
        ...opps.map(o => { const c = byId(o.combatantId)
          const react = (keys, choice, label) => { if (!keys?.length) return []; const s = h('select', { 'aria-label': 'Arma' }, ...keys.map(k => h('option', { value: k }, c?.weapons.find(w => w.key === k)?.name ?? k)))
            return [s, h('button', { class: 'primary mini', onclick: () => act({ type: 'respond', pendingId: p.id, id: o.combatantId, choice, weapon: s.value }) }, label)] }
          return h('div', { class: 'line' }, h('span', { class: 'grow' }, c?.name ?? '?'), ...react(o.movingTarget, 'moving_target', 'Moving Target'), ...react(o.weaponKeys, 'overwatch', 'Overwatch'), h('button', { class: 'mini', onclick: () => act({ type: 'respond', pendingId: p.id, id: o.combatantId, choice: 'pass' }) }, 'Pasar')) }),
        !opps.length ? h('span', { class: 'muted small' }, 'Esperando a quienes pueden reaccionar…') : null))
    }
  }
  if (gm() && view.pending.length) items.push(h('button', { class: 'mini', onclick: () => act({ type: 'skip_pending' }) }, 'GM: resolver sin reacción'))
  box.replaceChildren(...items.filter(Boolean)); box.hidden = !items.length
}

/** PREDATORY LOGIC (Witch): quien la controla elige un arma del afectado y a quién ataca. */
function forcedCard(p) {
  const x = byId(p.targetId); if (!x) return null
  const title = h('strong', {}, `PREDATORY LOGIC: ${x.name} ataca como reacción`)
  if (!p.weapons) return h('div', { class: 'pend' }, title, h('span', { class: 'muted small' }, 'Esperando la respuesta…'))
  if (forced?.id !== p.id) forced = { id: p.id, attackerId: x.id, weapon: p.weapons[0], damageType: null }
  const w = p.weapons.find(y => y.key === forced.weapon?.key) ?? p.weapons[0]
  forced.weapon = w
  const reset = () => { if (mode?.forced) cancelMode() }
  return h('div', { class: 'pend forced' }, title, h('span', { class: 'muted small' }, 'Elegí el arma y después a quién ataca.'),
    h('select', { 'aria-label': 'Arma', onchange: (e) => { forced.weapon = p.weapons.find(y => y.key === e.target.value); forced.damageType = null; reset(); renderPending() } }, ...p.weapons.map(y => h('option', { value: y.key, selected: y.key === w.key }, y.name))),
    h('span', { class: 'small' }, `${rangeTxt(w)} · ${dmgTxt(w)}`), tagTxt(w) ? h('span', { class: 'muted small' }, tagTxt(w)) : null,
    w.damageTypeOptions ? h('select', { 'aria-label': 'Tipo de daño', onchange: (e) => { forced.damageType = e.target.value } }, ...w.damageTypeOptions.map(o => h('option', { value: o, selected: o === forced.damageType }, o))) : null,
    h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => forcedAim(p, w) }, 'Elegir objetivo'),
      h('button', { onclick: () => { reset(); act({ type: 'respond', pendingId: p.id, choice: 'pass' }) } }, 'Sin ataque')))
}
async function forcedAim(p, w) {
  const x = byId(p.targetId), pat = map && x?.cell ? areaOf(w) : null
  const send = (targets, aim) => act({ type: 'respond', pendingId: p.id, choice: 'attack', weapon: w.key, targets, ...(aim ? { aim } : {}), ...(forced?.damageType ? { damageType: forced.damageType } : {}) })
  const area = async (aim) => {
    let r; try { r = await query({ type: 'area', id: x.id, weapon: w.key, aim }) } catch (e) { toast(e.message, true); return }
    if (!r.targets.length) { toast('No hay nadie dentro del área', true); return }
    return send(r.targets, aim)
  }
  ab = null; tb = null
  if (pat?.type === 'Burst') { await area(null); return }
  if (pat) { setMode({ kind: 'cell', forced: true, label: `${w.name}: elegí ${pat.type === 'Blast' ? 'el centro' : 'la dirección'} del área`, then: area }); return }
  setMode({ kind: 'pick', forced: true, label: `${w.name}: elegí a quién ataca ${x.name}`, then: async (id) => { targetInfo = null; await send([id]) } })
  try { const list = await query({ type: 'targets', id: x.id, weapon: w.key }); if (mode?.forced) { targetInfo = new Map(list.map(y => [y.id, y])); draw() } } catch { targetInfo = null }
}

function renderModeBar() {
  const bar2 = $('#modebar')
  if (!mode) { bar2.hidden = true; return }
  if (mode.kind === 'section') {
    const nm = h('input', { value: mode.name ?? '', placeholder: 'Nombre (p. ej. Pared 1)', size: '14', oninput: (e) => { mode.name = e.target.value } })
    const ar = h('select', { title: 'ARMOR (p. 67): 0 por defecto; roca sólida 1–2; búnker, mamparo o casco 3–4', onchange: (e) => { mode.armor = Number(e.target.value) } }, ...[0, 1, 2, 3, 4].map(v => h('option', { value: v, selected: (mode.armor ?? 0) === v }, `ARMOR ${v}`)))
    const br = h('input', { type: 'number', min: '0', max: '20', value: String(mode.breach ?? 0), size: '3', title: 'Hueco que deja al romperse, desde el suelo (0 = borra la estructura entera en esos hexes)', oninput: (e) => { mode.breach = Number(e.target.value) || 0 } })
    const go = h('button', { class: 'mini primary', disabled: !mode.cells.length, onclick: async () => {
      const r = await act({ type: 'section_add', name: mode.name, cells: mode.cells, armor: mode.armor ?? 0, breach: mode.breach || null }); if (r) cancelMode() } }, `Crear sección (${mode.cells.length} hex · ${mode.cells.length * 10} HP)`)
    bar2.replaceChildren(h('span', {}, 'Clic en los hexes de estructura que forman la sección'), nm, ar, h('label', { class: 'small' }, 'Hueco H', br), go, h('button', { class: 'mini', onclick: cancelMode }, 'Cancelar (Esc)'))
    bar2.hidden = false; return
  }
  if (mode.kind === 'charge' && chargeInfo) {
    const ci = chargeInfo, d = ci.distance
    const txt = ci.kind === 'charge' ? `${ci.name}: elegí hasta dónde carga (casillas resaltadas)` : `${ci.name}: elegí a dónde ${ci.reposition ? 'se reposiciona (cualquier casilla libre)' : `${ci.teleport ? 'se teletransporta' : ci.fly ? 'vuela' : 'se mueve'} (hasta ${d}; no gasta el movimiento estándar)`}`
    bar2.replaceChildren(...[h('span', {}, txt), ci.note ? h('span', { class: 'muted small' }, ci.note) : null,
      ci.optional && !ci.ally && !ci.bonus ? h('button', { class: 'mini', onclick: skipChargeMove }, 'Omitir movimiento') : null,
      ci.bonus && ci.send ? h('button', { class: 'mini', onclick: () => { const c = byId(ci.ownerId); ci.send(c?.cell ?? null).then(r => { if (r) cancelMode() }) } }, 'Quedarse donde está') : null,
      ci.ally && ci.mover ? h('button', { class: 'mini', onclick: () => { ci.moves.push({ target: ci.mover }); const c = byId(ci.ownerId), s = c?.systems.find(x => x.key === ci.system); s ? allyNext(c, s, ci) : allyDone(ci) } }, 'Se queda donde está') : null,
      ci.ally && ci.moves?.length ? h('button', { class: 'mini primary', onclick: () => allyDone(ci) }, `Listo (${ci.moves.length})`) : null,
      h('button', { class: 'mini', onclick: cancelMode }, 'Cancelar (Esc)')].filter(Boolean))
    bar2.hidden = false; return
  }
  const text = { charge: 'Elegí hasta dónde carga (casillas resaltadas)', move: 'Elegí la casilla de destino (o arrastrá el token)', place: 'Elegí la celda donde colocarlo', target: 'Clic en los objetivos (o en el centro del BLAST)', pick: mode.label ?? 'Elegí un objetivo', push: 'Elegí la casilla a la que lo empujás', cell: mode.label ?? 'Elegí una casilla' }[mode.kind]
  const ci = mode.kind === 'pick' && chargeInfo?.ally ? chargeInfo : null
  bar2.replaceChildren(...[h('span', {}, text), ci?.moves.length ? h('button', { class: 'mini primary', onclick: () => allyDone(ci) }, `Listo (${ci.moves.length})`) : null, h('button', { class: 'mini', onclick: cancelMode }, 'Cancelar (Esc)')].filter(Boolean))
  bar2.hidden = false
}
function setMode(m) { mode = m; reach = null; if (m?.kind !== 'charge') chargeInfo = null; if (m?.kind === 'move') loadReach(); renderModeBar(); draw() }
function cancelMode() { mode = null; reach = null; chargeInfo = null; if (ab) ab.active = null; if (tb) tb.active = null; targetInfo = null; renderModeBar(); renderSide(); draw() }
function select(id) { selectedId = id; if (mode?.kind !== 'target' && mode?.kind !== 'pick') { mode = null; reach = null } if (ab && ab.ownerId !== id) ab = null; if (tb && tb.ownerId !== id) tb = null; sideTab = 'sheet'; renderAll() }

// ================================================================ panel lateral
function renderSide() { renderSidePanel(); renderDock(); renderBuilder() }
function renderSidePanel() {
  if (sideTab === 'chat' && (panels.side || phone)) chatUnread = 0
  applyPanels()
  const tabs = [['sheet', 'Ficha'], ['log', 'Registro'], ['chat', 'Chat' + (chatUnread ? ` (${chatUnread})` : '')], ...(gm() ? [['gm', 'GM']] : [])]
  $('#side-tabs').replaceChildren(...tabs.map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(k === sideTab), onclick: () => { sideTab = k; renderSide() } }, l)))
  const body = $('#side-body')
  if (sideTab === 'chat') body.replaceChildren(chatPanel())
  else if (sideTab === 'log') body.replaceChildren(...logPanel().filter(Boolean))
  else if (sideTab === 'gm') body.replaceChildren(...gmPanel().filter(Boolean))
  else body.replaceChildren(...sheetPanel().filter(Boolean))
}

function statGrid(c) {
  const s = c.stats
  const cell = (k, v) => h('div', {}, h('span', { class: 'muted' }, k), ' ', h('strong', {}, String(v)))
  return h('div', { class: 'sgrid cstats' }, cell('ARMOR', s.armor), cell('EVASION', c.effectiveEvasion !== undefined && c.effectiveEvasion !== s.evasion ? `${c.effectiveEvasion} (base ${s.evasion})` : s.evasion), cell('E-DEF', s.edef), cell('SPEED', s.speed), cell('SENSORS', s.sensors), cell('SAVE', s.save), cell('SIZE', s.size),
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
  if (c.weapons?.length) out.push(h('h3', {}, 'Armas'), ...c.weapons.map(w => weaponCard(c, w)))
  if (c.systems?.length) out.push(h('h3', {}, 'Sistemas y rasgos'), ...c.systems.map(s => systemCard(c, s)))
  if (c.notes && gm()) out.push(h('details', {}, h('summary', {}, 'Notas'), h('p', {}, c.notes)))
  if (gm()) out.push(...gmUnitPanel(c))
  else if (c.mine && view.phase !== 'ended') out.push(selfPanel(c))
  return out
}
/** Variante de arte del token (versiones de clase, templates, con/sin piloto, desplegables). */
function artSelect(c) {
  const vars = c.kind === 'npc' ? artVariants[c.ref?.classId] ?? [] : c.kind === 'pc' ? frameVariants[c.ref?.frameId] ?? [] : c.kind === 'pilot' ? ['v2'] : (c.kind === 'drone' || c.kind === 'object') && depRules ? Object.keys(depRules.arts) : []
  if (!vars.length) return null
  const name = (v) => v === 'human' ? 'Con piloto' : depRules?.arts?.[v] ?? (v.startsWith('npct_') ? 'Template ' + v.replace('npct_', '') : 'Variante ' + v.replace(/^v/, ''))
  return h('label', { class: 'line small' }, 'Arte del token', h('select', { onchange: (e) => act({ type: 'adjust', id: c.id, patch: { art: e.target.value } }, { quiet: true }) },
    h('option', { value: '' }, c.kind === 'pc' ? 'Sin piloto (normal)' : 'Automático'), ...vars.map(v => h('option', { value: v, selected: c.art === v }, name(v)))))
}
/** El jugador anota a mano el daño o calor que recibe por efectos que no resolvió la app. */
function selfPanel(c) {
  const amt = h('input', { type: 'number', min: '0', value: '1', 'aria-label': 'Cantidad' }), type = h('select', {}, ...DMG.map(d => h('option', {}, d))), ap = h('input', { type: 'checkbox' })
  return h('div', {}, artSelect(c), h('details', { class: 'small' }, h('summary', {}, 'Anotar daño o curación'), h('div', { class: 'line' }, amt, type, h('label', { class: 'chk' }, ap, 'AP'),
    h('button', { class: 'mini', onclick: () => act({ type: 'damage', id: c.id, parts: [{ type: type.value, amount: Number(amt.value), ap: ap.checked }] }) }, 'Recibir'),
    h('button', { class: 'mini', onclick: () => act({ type: 'heal', id: c.id, amount: Number(amt.value) }) }, 'Curar'))))
}

function choicePanel(c, ch) {
  if (!controls(c)) return h('div', { class: 'alert' }, ch.note)
  if (ch.kind === 'trauma_mount') {
    const mounts = [...new Set(c.weapons.filter(w => !w.destroyed && !w.integrated).map(w => w.mount))]
    return h('div', { class: 'alert bad' }, h('strong', {}, 'System Trauma: '), ch.note, h('div', { class: 'actions' }, ...mounts.map(m => h('button', { class: 'mini', onclick: () => act({ type: 'resolve_choice', id: c.id, choiceId: ch.id, mount: m }) }, c.weapons.filter(w => w.mount === m).map(w => w.name).join(' + '))),
      c.systems.some(s => s.id === 'ms_armament_redundancy' && !s.destroyed && s.uses !== 0) ? h('button', { class: 'mini primary', title: 'Una vez por FULL REPAIR (Dustgrave p. 72)', onclick: () => act({ type: 'resolve_choice', id: c.id, choiceId: ch.id, redundancy: true }) }, 'Armament Redundancy: no perder armas') : null))
  }
  const syss = c.systems.filter(s => !s.destroyed && !s.integrated && (s.kind === 'system' || s.kind === 'tech') && !s.tags.some(t => t.id === 'tg_indestructible'))
  return h('div', { class: 'alert bad' }, h('strong', {}, 'System Trauma: '), ch.note, h('div', { class: 'actions' }, ...syss.map(s => h('button', { class: 'mini', onclick: () => act({ type: 'resolve_choice', id: c.id, choiceId: ch.id, system: s.key }) }, s.name))))
}

// ================================================================ dock de acciones (abajo)
const DOCK_TABS = [['move', 'Movimiento'], ['attack', 'Ataques'], ['tech', 'Tech'], ['act', 'Activaciones'], ['skill', 'Skills'], ['util', 'Utilidad'], ['status', 'Estados']]
const dbtn = (label, onclick, o = {}) => h('button', { class: 'dk' + (o.primary ? ' primary' : '') + (o.danger ? ' danger' : '') + (o.on ? ' on' : ''), onclick, disabled: !!o.disabled, title: o.title ?? '', ...(o.cost ? { 'data-cost': o.cost } : {}) }, o.k ? h('kbd', {}, o.k) : null, label, o.sub ? h('small', {}, o.sub) : null)
function renderDock() {
  const box = $('#dock'), c = sel()
  if (!c || !controls(c) || view.phase === 'ended') { box.hidden = true; stage.style.setProperty('--dock-h', '0px'); return }
  box.hidden = false
  const t = turn(), mine = myTurn(c)
  const head = h('div', { class: 'dk-head' },
    h('span', { class: 'dk-unit' }, h('i', { class: 'dot ' + (c.side === 'player' ? (c.kind === 'pc' ? 'p' : 'a') : 'h') }), c.name),
    view.phase === 'setup' ? h('span', { class: 'dk-read' }, 'PREPARACIÓN · arrastrá el token a su lugar')
      : mine ? h('span', { class: 'dk-read' },
        h('b', {}, 'MOV '), h('span', { class: 'mono' }, `${t.standardLeft}${t.boostLeft ? `+${t.boostLeft}` : ''}`),
        h('b', {}, ' · ACC '), h('span', { class: 'mono' }, t.fullUsed ? 'COMPLETA' : `${Math.max(0, 2 - t.quickUsed)}R`),
        t.overchargeFree ? h('span', { class: 'good mono' }, ` +${t.overchargeFree}`) : null, t.braceRestricted ? h('span', { class: 'warn' }, ' · BRACE') : null)
      : h('span', { class: 'dk-read muted' }, t?.actorId ? 'No es su turno' : view.phase === 'active' ? 'Esperando que empiece su turno' : ''),
    view.phase === 'active' && !mine && dockTab !== 'status' ? h('span', { class: 'muted small' }, retroFor(c) ? 'Solo consulta, salvo los protocolos que se olvidaron: el efecto corre desde ahora.' : 'Solo consulta: las acciones se usan en su turno.') : null,
    h('span', { class: 'grow' }),
    mine && t.unitQueue?.length ? unitNext(t) : null,
    mine ? dbtn('Terminar turno', () => act({ type: 'end_turn', ...(unitPick && t.unitQueue.includes(unitPick) ? { next: unitPick } : {}) }), { primary: true }) : null)
  const tabs = h('div', { class: 'dk-tabs', role: 'tablist' }, ...DOCK_TABS.map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(dockTab === k), onclick: () => { dockTab = k; renderDock() } }, l)))
  let body
  if (view.phase === 'setup') body = [map ? dbtn(c.cell ? 'Reubicar' : 'Colocar en el mapa', () => setMode({ kind: 'place', id: c.id })) : h('span', { class: 'muted' }, 'Sin mapa')]
  else if (!mine) body = [gm() && map ? dbtn('GM: reubicar token', () => setMode({ kind: 'place', id: c.id, force: true })) : null,
    ...(dockTab === 'status' ? statusTab(c) : [gm() && map ? h('span', { class: 'dk-sep' }) : null, ...readOnly(c, tabBody(c))])]
  else body = tabBody(c)
  box.replaceChildren(head, tabs, h('div', { class: 'dk-body' }, ...body.filter(Boolean)))
  requestAnimationFrame(() => stage.style.setProperty('--dock-h', (box.hidden ? 0 : box.offsetHeight) + 'px'))
}
const tabBody = (c) => ({ move: moveTab, attack: attackTab, tech: techTab, act: activationsTab, skill: skillTab, util: utilTab, status: statusTab }[dockTab] ?? moveTab)(c)
/** Fuera del turno: se ve todo (costos, usos, texto al pasar el mouse) pero no se puede usar. Lo que ya estaba deshabilitado (sin usos, destruido) queda más apagado.
 *  Excepción: el GM puede activar los protocolos que se olvidaron en el último turno (`retroFor`). */
function readOnly(c, nodes) {
  const out = nodes.filter(Boolean)
  for (const n of out) for (const el of [n, ...n.querySelectorAll('button, input, select')]) {
    if (!('disabled' in el) || el.disabled || (retroFor(c) && el.dataset.cost === 'protocol')) continue
    el.disabled = true; el.classList.add('ro'); el.classList.remove('primary', 'on')
  }
  return out
}
const rootedBtn = (c) => c.ref?.frameId === 'mf_white_witch' ? dbtn('Rooted', () => act({ type: 'rooted', id: c.id }), { cost: 'protocol', sub: protoLabel(c), title: 'ROOTED: IMMOBILIZED hasta el fin de tu próximo turno. Mientras estés IMMOBILIZED resistís KINETIC y no podés ser empujado ni quedar PRONE.' }) : null
const pinEndBtns = (c) => (view.pins ?? []).filter(p => p.witchId === c.id).map(p => dbtn(`Soltar Pinning Spire (${byId(p.targetId)?.name ?? '?'})`, () => act({ type: 'pin_end', id: c.id, target: p.targetId }), { cost: 'protocol', sub: protoLabel(c) }))
function moveTab(c) {
  // fuera de su turno no hay economía propia: `turn()` es la de otro combatiente (o no hay)
  const t = myTurn(c) ? turn() : { standardLeft: 0, boostLeft: 0 }, pilot = c.kind === 'pc' && c.linkId ? byId(c.linkId) : null
  const alt = h('input', { id: 'fly-alt', type: 'number', min: '0', max: '99', value: String(c.altitude ?? 1), title: 'Altura en casillas' })
  const out = [
    dbtn('Mover', () => setMode({ kind: 'move', id: c.id }), { disabled: !(t.standardLeft + t.boostLeft), sub: 'o arrastrá', on: mode?.kind === 'move' }),
    dbtn('Boost', () => act({ type: 'boost', id: c.id }), { sub: 'rápida' }),
    dbtn('Disengage', () => act({ type: 'disengage', id: c.id }), { sub: 'rápida' }),
    c.statuses.includes('prone') ? dbtn('Pararse', () => act({ type: 'stand', id: c.id })) : null,
    rootedBtn(c),
    h('span', { class: 'dk-sep' }),
    c.flying ? dbtn('Aterrizar', () => act({ type: 'fly', id: c.id, on: false }), { on: true }) : dbtn('Volar', () => act({ type: 'fly', id: c.id, on: true, altitude: Number(alt.value) || 1 })),
    h('label', { class: 'dk-field' }, 'ALT', alt),
    c.flying ? dbtn(c.hover ? 'Sin estacionario' : 'Estacionario', () => act({ type: 'fly', id: c.id, on: true, altitude: Number(alt.value), hover: !c.hover })) : null,
    ...Object.entries(t.knockback ?? {}).filter(([, n]) => n > 0).map(([id, n]) => dbtn(`Empujar ${byId(id)?.name ?? '?'} (${n})`, () => setMode({ kind: 'push', id, by: c.id }))),
  ]
  // movimientos de talentos, armas y cores: recordatorio con la opción de usarlos (el jugador decide)
  const DOCK = ['manual', 'boost', 'attack']
  const mo = (c.moveOptions ?? []).filter(o => DOCK.includes(o.trigger) && o.key !== 'supersonic' && (!o.needsMark || c.marks?.[o.needsMark]))
  if ((c.moveOptions ?? []).some(o => o.key === 'supersonic')) out.push(h('span', { class: 'dk-sep' }), dbtn('Supersonic: nominar', () => pickThen('Supersonic', (id) => act({ type: 'nominate', id: c.id, key: 'supersonic', target: id })), { sub: c.marks?.supersonic ? `→ ${byId(c.marks.supersonic)?.name ?? '?'}` : 'rápida', title: 'Ace III (p. 89): si terminás el turno volando, al terminar el turno del nominado podés volar a su lado como reacción.' }))
  if (mo.length) out.push(h('span', { class: 'dk-sep' }), ...mo.map(o => dbtn(o.name, () => startBonusMove(c, o.key), { sub: `${COST_ES[o.cost] ?? o.cost} · ${o.distance == null ? 'reposicionar' : (o.teleport ? 'teletransporte ' : o.fly ? 'vuela ' : 'mueve ') + o.distance}`, title: `${o.note ?? ''}\nFuente: ${o.source}` })))
  if (c.kind === 'pc') out.push(h('span', { class: 'dk-sep' }),
    pilot?.mounted ? dbtn('Dismount', () => cellOrNow('Dismount: casilla adyacente para el piloto', (k) => act({ type: 'dismount', id: c.id, ...(k ? { cell: k } : {}) }))) : null,
    pilot?.mounted && !c.ejected ? dbtn('Eject', () => cellOrNow('Eject: casilla hasta 6', (k) => act({ type: 'eject', id: c.id, ...(k ? { cell: k } : {}) }))) : null,
    c.jockeyOn ? dbtn('Sacarse al piloto', () => act({ type: 'shake_off', id: c.id })) : null)
  if (c.kind === 'pilot') out.push(h('span', { class: 'dk-sep' }),
    !c.mounted && c.linkId ? dbtn('Mount', () => act({ type: 'mount', id: c.id })) : null,
    c.jockeyOn ? dbtn('Bajarse', () => cellOrNow('Bajarse: casilla adyacente', (k) => act({ type: 'jump_off', id: c.id, ...(k ? { cell: k } : {}) }))) : null)
  return out
}
const cellOrNow = (prompt, then) => map ? setMode({ kind: 'cell', label: prompt, then }) : then(null)
const pickThen = (label, then) => setMode({ kind: 'pick', label: `${label}: elegí el objetivo`, then })
function attackTab(c) {
  const out = c.weapons.filter(w => !w.integrated || true).map(w => {
    const state = w.destroyed ? 'DESTRUIDA' : !w.loaded ? 'RECARGAR' : !w.charged ? `R${w.recharge}+` : w.uses === 0 ? 'SIN USOS' : ''
    return h('button', { class: 'dk wpn' + (state ? ' off' : '') + (ab?.weapons.includes(w.key) ? ' on' : ''), disabled: !!w.destroyed, title: [w.effect, w.onHit ? 'On hit: ' + w.onHit : ''].filter(Boolean).join('\n'),
      onclick: () => { if (!ab || ab.ownerId !== c.id) ab = { ownerId: c.id, mode: w.size === 'Superheavy' ? 'barrage' : 'skirmish', weapons: [], aux: [], targets: {}, center: {}, opts: { acc: 0, diff: 0, consumeLockOn: true, bonus: '' }, active: null }; if (!ab.weapons.includes(w.key)) toggleWeapon(w.key, 'weapons'); else { ab.active = w.key; setMode({ kind: 'target' }); loadTargets(w.key) } renderSide() } },
      h('strong', {}, w.name), h('small', { class: 'mono' }, `${rangeTxt(w)} · ${dmgTxt(w)}`), state ? h('em', {}, state) : null)
  })
  if (c.kind === 'pilot') { const wsel = h('select', {}, ...c.weapons.filter(w => !w.destroyed).map(w => h('option', { value: w.key }, w.name))); out.push(h('span', { class: 'dk-sep' }), wsel, dbtn('Fight', () => pickThen('Fight', (id) => act({ type: 'fight', id: c.id, weapon: wsel.value, target: id }))), dbtn('Reload', () => act({ type: 'reload', id: c.id, weapon: wsel.value }))) }
  out.push(h('span', { class: 'dk-sep' }),
    dbtn('Ram', () => pickThen('Ram', (id) => act({ type: 'ram', id: c.id, target: id })), { sub: 'rápida' }),
    dbtn('Grapple', () => pickThen('Grapple', (id) => act({ type: 'grapple', id: c.id, target: id })), { sub: 'rápida' }),
    dbtn('Improvisado', () => pickThen('Improvisado', (id) => act({ type: 'improvised', id: c.id, target: id })), { sub: 'completa' }))
  for (const gp of view.grapples ?? []) {
    if (gp.attackerId !== c.id && gp.defenderId !== c.id) continue
    const other = byId(gp.attackerId === c.id ? gp.defenderId : gp.attackerId)
    out.push(gp.attackerId === c.id ? dbtn(`Soltar a ${other?.name}`, () => act({ type: 'grapple_end', id: c.id, target: other?.id })) : dbtn('Romper GRAPPLE', () => act({ type: 'grapple_break', id: c.id }), { sub: 'HULL' }),
      dbtn('Disputar control', () => act({ type: 'grapple_contest', id: c.id })))
  }
  out.push(...pinEndBtns(c))
  if (c.kind === 'pilot') out.push(c.jockeyOn ? dbtn('Jockey', () => act({ type: 'jockey', id: c.id, option: 'distract' })) : dbtn('Jockey', () => pickThen('Jockey', (id) => act({ type: 'jockey', id: c.id, target: id, option: 'distract' }))))
  return out
}
/** Costo de cada acción declarado por el servidor (datos oficiales, ver abilities.ts). */
const COST_LABEL = { quick: 'rápida', full: 'completa', free: 'libre', protocol: 'protocolo', reaction: 'reacción', none: 'pasivo', quick_tech: 'quick tech', full_tech: 'full tech', invade: 'invade' }
const TECH_COSTS = ['quick_tech', 'full_tech', 'invade']
const isTechSys = (s) => s.kind === 'tech' || s.tags.some(t => ['tg_quick_tech', 'tg_full_tech', 'tg_invade'].includes(t.id)) || (s.actions ?? []).some(a => TECH_COSTS.includes(a.cost))
const freqLabel = (f) => f ? `${f.n}/${f.per === 'round' ? 'round' : f.per === 'turn' ? 'turn' : 'scene'}` : ''
function techTab(c) {
  const open = (option, system, action) => {
    const pre = markedFor(c)[0] ?? null
    const full = system && c.systems.find(x => x.key === system)?.actions?.[action ?? -1]?.cost === 'full_tech'
    tb = { ownerId: c.id, mode: full ? 'full' : 'quick', options: [{ option, target: pre, ...(system ? { system } : {}), ...(action !== undefined ? { action } : {}) }], active: pre ? null : 0 }
    if (pre) { renderAll(); return } // objetivo ya marcado con clic derecho
    setMode({ kind: 'pick', label: 'Tech: elegí el objetivo', then: (id) => { tb.options[0].target = id; tb.active = null; mode = null; renderAll() } }); renderSide() }
  const sys = c.systems.filter(s => isTechSys(s) && !s.destroyed)
  const techButtons = sys.flatMap(s => {
    const acts = (s.actions ?? []).map((a, i) => ({ a, i })).filter(({ a }) => TECH_COSTS.includes(a.cost))
    if (!acts.length) return [dbtn(s.name, () => open('system', s.key), { sub: s.techType ?? 'tech', title: s.effect })]
    return acts.map(({ a, i }) => dbtn(a.name === s.name ? s.name : `${s.name}: ${a.name}`, () => open('system', s.key, i), { disabled: !s.charged || s.uses === 0, sub: [COST_LABEL[a.cost], freqLabel(a.freq)].filter(Boolean).join(' · '), title: a.detail || s.effect }))
  })
  return [dbtn('Lock On', () => open('lock_on')), dbtn('Scan', () => open('scan')), dbtn('Bolster', () => open('bolster')), dbtn('Invade', () => open('invade'), { sub: 'Fragment Signal' }),
    sys.length ? h('span', { class: 'dk-sep' }) : null, ...techButtons,
    h('span', { class: 'dk-sep' }), dbtn('Full Tech…', () => { const m = markedFor(c); tb = { ownerId: c.id, mode: 'full', options: [{ option: 'lock_on', target: m[0] ?? null }, { option: 'scan', target: m[1] ?? m[0] ?? null }], active: null }; renderSide() })]
}
/** LEGION: el turno de la Unit sigue con otro Legionnaire; el que controla elige cuál. */
let unitPick = ''
function unitNext(t) {
  if (!t.unitQueue.includes(unitPick)) unitPick = t.unitQueue[0]
  return h('label', { class: 'dk-read small', title: 'LEGION: la Unit juega junta; cada Legionnaire resuelve todo antes que el siguiente' }, 'Unit, sigue: ',
    h('select', { onchange: (e) => { unitPick = e.target.value } }, t.unitQueue.map(id => h('option', { value: id, selected: id === unitPick }, cs().find(x => x.id === id)?.name ?? id))))
}
function activationsTab(c) {
  const out = []
  for (const s of c.systems) {
    if (s.kind === 'core' || s.destroyed) continue
    if (s.id === 'npcf_suppress_archer') {
      const cur = (view.suppress ?? []).find(x => x.archerId === c.id)
      out.push(dbtn(s.name, () => pickThen('Suppress (RANGE 10, línea de visión)', (id) => act({ type: 'suppress', id: c.id, target: id })), { sub: cur ? `→ ${byId(cur.targetId)?.name ?? '?'}` : 'rápida', title: s.effect }))
      if (cur) out.push(dbtn('Terminar Suppress', () => act({ type: 'suppress_end', id: c.id }), { sub: 'libre' }))
      continue
    }
    if (s.id === 'npcf_moving_target_archer') { out.push(dbtn(s.name, () => toast('Se ofrece sola cuando el objetivo de Suppress empieza a moverse'), { sub: 'reacción', title: s.effect })); continue }
    const state = !s.charged ? `R${s.recharge}+` : s.uses === 0 ? 'SIN USOS' : s.uses !== null ? `${s.uses}/${s.maxUses}` : ''
    const cost = s.tags.some(t => t.id === 'tg_full_action') ? 'full' : s.tags.some(t => t.id === 'tg_protocol') ? 'protocol' : s.tags.some(t => t.id === 'tg_reaction') ? 'reaction' : (s.kind === 'trait' && /free action/i.test(s.effect ?? '')) || s.tags.some(t => t.id === 'tg_free_action') ? 'free' : s.tags.some(t => t.id === 'tg_quick_action') ? 'quick' : (s.kind === 'trait' ? 'none' : 'quick')
    const label = { quick: 'rápida', full: 'completa', free: 'libre', protocol: 'protocolo', reaction: 'reacción', none: 'pasivo' }[cost]
    if (s.id === 'ms_mimic_mesh') { out.push(dbtn(s.name, () => pickThen('Mimic Mesh: elegí al aliado', (id) => act({ type: 'nominate', id: c.id, key: 'mimic', target: id })), { disabled: !s.charged || s.uses === 0, sub: c.marks?.mimic ? `→ ${byId(c.marks.mimic)?.name ?? '?'}` : 'rápida · aliado', title: s.effect })); continue }
    if (s.id === 'ms_pinning_spire') { out.push(dbtn(s.name, () => pickThen('Pinning Spire (RANGE 3, línea de visión)', (id) => act({ type: 'pinning_spire', id: c.id, system: s.key, target: id })), { disabled: !s.charged || s.uses === 0, sub: [label, state].filter(Boolean).join(' · ') || 'rápida', title: s.effect })); continue }
    if (s.auto && !s.auto.onDestroyed) { out.push(dbtn(s.name, () => startCharge(c, s), { primary: s.charged, disabled: !s.charged || s.uses === 0, cost: s.auto.cost ?? cost, sub: `${(s.auto.cost ?? cost) === 'protocol' ? protoLabel(c) : s.auto.cost ? ({ quick: 'rápida', full: 'completa', free: 'libre', protocol: 'protocolo', reaction: 'reacción', none: 'al dispararse' })[s.auto.cost] : label} · ${autoLabel(s.auto)}`, title: s.effect })); continue }
    if (s.actions?.length) {
      // Una botonera por acción del dato oficial; las de tech se usan desde la pestaña Tech
      s.actions.forEach((a, i) => {
        if (TECH_COSTS.includes(a.cost)) return
        const name = a.name === s.name ? s.name : `${s.name}: ${a.name}`
        const b = dbtn(name, () => act({ type: 'activate', id: c.id, system: s.key, action: i, grantQuick: /quick action as a free action/i.test(a.detail || s.effect || '') }), { disabled: !s.charged || (s.uses === 0 && !/^deactivate/i.test(a.name)), cost: a.cost, sub: [a.cost === 'protocol' ? protoLabel(c) : COST_LABEL[a.cost], freqLabel(a.freq), state].filter(Boolean).join(' · '), title: (a.cost === 'none' ? 'Pasivo: siempre en efecto; usarlo solo lo anota en el registro.\n\n' : '') + (a.detail || s.effect || '') })
        if (a.cost === 'none') b.classList.add('passive')
        out.push(b)
      })
    } else {
      const b = dbtn(s.name, () => act({ type: 'activate', id: c.id, system: s.key, cost: cost === 'none' ? 'free' : cost, grantQuick: /quick action as a free action/i.test(s.effect ?? '') }), { disabled: !s.charged || s.uses === 0, cost, sub: [cost === 'protocol' ? protoLabel(c) : label, state].filter(Boolean).join(' · '), title: (cost === 'none' ? 'Rasgo pasivo: activarlo solo lo anota en el registro.\n\n' : '') + (s.effect ?? '') })
      if (cost === 'none') b.classList.add('passive')
      out.push(b)
    }
    if (s.tags.some(t => t.id === 'tg_deployable' || t.id === 'tg_drone')) out.push(dbtn('Desplegar ' + s.name, () => deployDialog(c, s)))
  }
  if (c.kind === 'pc') {
    const core = c.systems.find(s => s.kind === 'core'), ca = core?.actions?.[0]
    out.push(h('span', { class: 'dk-sep' }), dbtn('Core System', () => act({ type: 'core', id: c.id }), { disabled: !c.cp, primary: c.cp, cost: c.cp ? ca?.cost : '', sub: c.cp ? `CORE POWER${ca ? ' · ' + (ca.cost === 'protocol' ? protoLabel(c) : COST_LABEL[ca.cost]) : ''}` : c.coreActive ? 'activo' : 'usado', title: core?.effect }))
    if (c.coreActive) (core?.actions ?? []).forEach((a, i) => { if (a.coreActive) out.push(dbtn(a.name, () => act({ type: 'activate', id: c.id, system: core.key, action: i }), { cost: a.cost, sub: [a.cost === 'protocol' ? protoLabel(c) : COST_LABEL[a.cost], freqLabel(a.freq)].filter(Boolean).join(' · '), title: a.detail || core.effect })) })
  }
  out.push(dbtn('Desplegar dron u objeto…', () => deployDialog(c)))
  if (!out.length) out.push(h('span', { class: 'muted small' }, 'Sin sistemas activables'))
  return out
}
function deployDialog(c, s) {
  const d = h('dialog', { class: 'tac-dlg' }); d.append(h('div', { class: 'dlg-head' }, h('h2', {}, s ? `DESPLEGAR · ${s.name}` : 'DESPLEGAR'), h('button', { onclick: () => d.close() }, 'Cerrar')), h('div', { class: 'dlg-body' }, deployForm(c, s)))
  d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal(); d.querySelector('details')?.setAttribute('open', '')
  d.addEventListener('click', (e) => { if (e.target.closest('button') && /Elegir casilla/.test(e.target.textContent)) d.close() })
}
function skillTab(c) {
  const tg = h('input', { type: 'number', value: '10', min: '1', max: '40', 'aria-label': 'Dificultad' })
  return [h('label', { class: 'dk-field' }, 'VS', tg), ...SKILLS.map(([k, l]) => h('div', { class: 'dk-pair' }, h('span', { class: 'mono' }, `${l} ${c.stats[k] >= 0 ? '+' : ''}${c.stats[k] ?? 0}`),
    h('button', { class: 'dk mini', onclick: () => act({ type: 'skill_check', id: c.id, skill: k, target: Number(tg.value) }) }, 'Check'), h('button', { class: 'dk mini', onclick: () => act({ type: 'save', id: c.id, skill: k, target: Number(tg.value) }) }, 'Save')))]
}
function utilTab(c) {
  return [dbtn('Stabilize', () => stabilizeDialog(c), { sub: 'completa' }),
    c.kind === 'pc' ? dbtn('Overcharge', () => act({ type: 'overcharge', id: c.id }), { sub: `calor ${['1', '1d3', '1d6'][c.overchargeCount] ?? '1d6+4'}` }) : null,
    dbtn('Hide', () => act({ type: 'hide', id: c.id }), { sub: 'rápida' }), dbtn('Search', () => pickThen('Search', (id) => act({ type: 'search', id: c.id, target: id })), { sub: 'rápida' }),
    c.statuses.includes('shut_down') ? dbtn('Boot up', () => act({ type: 'bootup', id: c.id })) : dbtn('Shut down', () => act({ type: 'shutdown', id: c.id })),
    c.meltdownAtTurn != null ? dbtn('Evitar la fusión', () => act({ type: 'retry_meltdown', id: c.id }), { sub: 'ENGINEERING', danger: true }) : null,
    h('span', { class: 'dk-sep' }), dbtn('Self-destruct', () => { if (confirm(`¿Autodestruir a ${c.name}? Explota al final de su próximo turno.`)) act({ type: 'self_destruct', id: c.id }) }, { danger: true })]
}
function statusTab(c) {
  const out = [h('div', { class: 'chips' }, ...chips(c))]
  if (!c.conditions.length && !c.statuses.some(s => s !== 'destroyed')) out.push(h('span', { class: 'muted small' }, 'Sin condiciones ni estados.'))
  if (c.mine && !gm()) out.push(selfPanel(c))
  return out
}
/** Resumen corto de un rasgo automatizado (movimiento otorgado o carga). */
function autoLabel(au) {
  const d = au.distance === 'speed' ? 'SPEED' : au.distance
  const how = au.teleport ? `teletransporte ${d}` : au.fly ? `vuela ${d}` : `mueve ${d}`
  return au.kind === 'charge' ? `${how} y ataca` : how + (au.optional ? ' (opcional)' : '')
}
/** Rasgo que otorga movimiento: entra en modo mover con su distancia (no gasta el movimiento estándar) y después sigue el efecto. */
async function startCharge(c, s) {
  try { chargeInfo = { ...(await query({ type: 'charge', id: c.id, system: s.key })), ownerId: c.id, system: s.key, name: s.name } } catch (e) { return toast(e.message, true) }
  if (chargeInfo.ally) { const ci = { ...chargeInfo, moves: [], base: s.name }; if (ci.ally.self && ci.ally.count > 1) toast(`${s.name}: podés incluir a ${c.name}`); return pickAlly(c, s, ci) }
  if (!map || !c.cell) { // sin mapa no hay a dónde moverse: se usa el rasgo y el movimiento lo resuelve la mesa
    if (chargeInfo.target === 'choose') { mode = { kind: 'pick', label: `${s.name}: elegí a quién ataca`, then: (id) => act({ type: 'charge', id: c.id, system: s.key, target: id }).then(r => { if (r) cancelMode() }) }; renderModeBar(); return }
    const r = await act({ type: 'charge', id: c.id, system: s.key }); if (r) cancelMode(); return
  }
  mode = { kind: 'charge', id: c.id }; renderModeBar(); draw()
}
const COST_ES = { quick: 'rápida', full: 'completa', free: 'libre', protocol: 'protocolo', reaction: 'reacción', none: 'al dispararse' }
/** Movimiento de un talento, arma o core: modo mover con su distancia; al elegir la casilla se usa. */
async function startBonusMove(c, key, then) {
  const o = (c.moveOptions ?? []).find(x => x.key === key)
  // Afterburners: tirada de 1d6 (manual o en la app, como el daño); Blinkspace Jump: primero 3d6 y después la casilla
  if (o?.action === 'afterburners') { await act({ type: 'afterburners', id: c.id }); return }
  if (o?.action === 'blinkspace' && view.turn?.blink == null) { const r = await act({ type: 'blinkspace', id: c.id }); if (!r || view.turn?.blink == null) return; c = byId(c.id) ?? c }
  let info; try { info = await query({ type: 'bonus_reach', id: c.id, key }) } catch (e) { return toast(e.message, true) }
  const send = then ?? ((k) => act(o?.action === 'blinkspace' ? { type: 'blinkspace', id: c.id, ...(k ? { to: k } : {}) } : { type: 'bonus_move', id: c.id, key, ...(k ? { to: k } : {}) }))
  if (!map || !c.cell) { const r = await send(null); if (r) cancelMode(); return }
  chargeInfo = { ...info, kind: 'move', reposition: info.distance == null, ownerId: c.id, bonus: key, send }
  mode = { kind: 'charge', id: c.id }; renderModeBar(); draw()
}
/** Rasgo que mueve aliados: elegir aliado, después su casilla; se repite hasta el máximo o hasta "Listo". */
function pickAlly(c, s, ci) {
  const left = ci.ally.count - ci.moves.length
  mode = { kind: 'pick', label: `${s.name}: elegí ${ci.moves.length ? 'otro aliado' : 'al aliado'} que se mueve${ci.ally.count > 1 ? ` (quedan ${left})` : ''}`, then: async (id) => {
    if (ci.moves.some(m => m.target === id)) { toast('Ese aliado ya se movió', true); return pickAlly(c, s, ci) }
    let info; try { info = await query({ type: 'charge', id: c.id, system: s.key, target: id }) } catch (e) { toast(e.message, true); return pickAlly(c, s, ci) }
    const x = byId(id)
    if (!map || !x?.cell) { ci.moves.push({ target: id }); return allyNext(c, s, ci) }
    chargeInfo = { ...ci, ...info, mover: id, name: `${s.name} → ${x.name}` }
    mode = { kind: 'charge', id: c.id }; renderModeBar(); draw()
  } }
  chargeInfo = ci; renderModeBar(); draw()
}
function allyNext(c, s, ci) {
  if (ci.moves.length >= ci.ally.count) return allyDone(ci)
  pickAlly(c, s, ci)
}
async function allyDone(ci) {
  if (!ci.moves.length) return cancelMode()
  const r = await act({ type: 'charge', id: ci.ownerId, system: ci.system, moves: ci.moves }); if (r) cancelMode()
}
/** Omitir el movimiento de un rasgo que lo permite: se usa sin moverse y sigue el resto del efecto. */
function skipChargeMove() {
  const ci = chargeInfo; if (!ci) return
  const c = byId(ci.ownerId)
  act({ type: 'charge', id: ci.ownerId, system: ci.system, to: c?.cell ?? undefined }).then(r => { if (r) cancelMode() })
}
async function finishCharge(k) {
  const ci = chargeInfo; if (!ci) return
  if (!ci.anyCell && !ci.cells.some(x => x.cell === k)) return toast(ci.straight ? 'Tiene que ser en línea recta (casillas resaltadas)' : 'No llega ahí', true)
  if (ci.bonus) { const r = await ci.send(k); if (r) cancelMode(); return }
  if (ci.ally) { ci.moves.push({ target: ci.mover, to: k }); const c = byId(ci.ownerId), s = c?.systems.find(x => x.key === ci.system); return s ? allyNext(c, s, ci) : allyDone(ci) }
  const go = (target) => act({ type: 'charge', id: ci.ownerId, system: ci.system, to: k, ...(target ? { target } : {}) }).then(r => { if (r) cancelMode() })
  if (ci.kind === 'charge' && ci.target === 'choose') { mode = { kind: 'pick', label: `${ci.name}: elegí a quién ataca`, then: (id) => go(id) }; chargeInfo = { ...ci, dest: k }; renderModeBar(); draw() } else await go()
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
  for (const p of view.pins ?? []) {
    if (p.witchId !== c.id && p.targetId !== c.id) continue
    const mine = p.witchId === c.id, other = byId(mine ? p.targetId : p.witchId)
    rows.push(h('div', { class: 'line' }, h('span', { class: 'grow small', title: 'IMMOBILIZED y no se los puede mover. El objetivo puede atacar en melee a la White Witch a cualquier distancia (con línea de visión).' }, mine ? `PINNING SPIRE sobre ${other?.name ?? '?'}` : `Fijado por PINNING SPIRE de ${other?.name ?? '?'}: la tiene en alcance melee`),
      mine ? h('button', { class: 'mini', onclick: () => act({ type: 'pin_end', id: c.id, target: p.targetId }) }, 'Terminar (protocolo)') : null))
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
  // Desde un sistema, la acción ya la consume su botón de activación: desplegar es libre por defecto.
  if (sys) f.cost.value = 'free'
  // "within Sensors" (p. ej. RAZOR SWARMS): alcance = SENSORS del dueño
  if (sys && /within sensors/i.test(sys.effect ?? '') && c.stats?.sensors) f.range.value = String(c.stats.sensors)
  // Área del desplegable: "deploys a Blast/Burst N …" (RAZOR SWARMS: BURST 1, decisión de Franco 16/12)
  const area = h('select', {}, h('option', { value: '' }, 'sin área'), ...['Burst', 'Blast'].flatMap(p => [1, 2, 3].map(n => h('option', { value: `${p} ${n}` }, `${p.toUpperCase()} ${n}`))))
  const am = sys && /deploys? an? (Blast|Burst) (\d+)/i.exec(sys.effect ?? '')
  if (sys?.id === 'npcf_razor_swarms_hive' || /razor swarm/i.test(sys?.name ?? '')) area.value = 'Burst 1'
  else if (am) area.value = `${am[1][0].toUpperCase()}${am[1].slice(1).toLowerCase()} ${Math.min(3, Number(am[2]))}`
  const areaArg = () => { const [p, n] = area.value.split(' '); return p ? { area: { pattern: p, val: Number(n) } } : {} }
  const go = (k) => act({ type: 'deploy_item', id: c.id, kind: f.kind.value, name: f.name.value || undefined, size: Number(f.size.value), hp: Number(f.hp.value), evasion: Number(f.evasion.value), edef: Number(f.edef.value), armor: Number(f.armor.value), range: Number(f.range.value), cost: f.cost.value, ...areaArg(), ...(sys ? { system: sys.key } : {}), ...(k ? { cell: k } : {}) })
  return h('details', { class: 'small' }, h('summary', {}, sys ? `Desplegar ${sys.name}` : 'Desplegar dron u objeto'), h('p', { class: 'muted' }, 'Cargá los valores del sistema (p. 105: si no dice otra cosa, SIZE ½, 5 HP, EVASION 10, E-DEF 10, adyacente).'),
    h('div', { class: 'gmgrid' }, ...Object.entries({ Tipo: f.kind, Nombre: f.name, SIZE: f.size, HP: f.hp, EVASION: f.evasion, 'E-DEF': f.edef, ARMOR: f.armor, Alcance: f.range, Costo: f.cost, Área: area }).map(([l, el]) => h('label', { class: 'gmnum' }, l, el))),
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
  else {
    const w = byId(ab.ownerId)?.weapons.find(x => x.key === key)
    L.push(key); ab.targets[key] = areaOf(w) ? [] : markedFor(byId(ab.ownerId)); ab.active = key; setMode({ kind: 'target' }); loadTargets(key)
  }
  renderSide(); draw()
}
/** Objetivos marcados que sirven para este atacante (vivos y que no sea él mismo). */
/** Comparte mis marcas con la mesa (si está activado). */
function publishMarks() {
  if (!combatId) return
  api(`/api/combats/${combatId}/marks`, { method: 'POST', body: { ids: shareMarks ? marked : [], seq: view?.turn?.seq ?? 0 } }).then(r => { sharedMarks = r.marks ?? sharedMarks; draw() }).catch(() => {})
}
/** Marcado por otro integrante de la mesa en este turno. */
const markedByOthers = (c) => sharedMarks.filter(m => m.userId !== user?.id && m.seq === (view?.turn?.seq ?? 0) && m.ids.includes(c.id))
function markedFor(c) { return c && myTurn(c) ? marked.filter(id => { const x = byId(id); return id !== c.id && !!x && alive(x) }) : [] }
/** Clic derecho → marcar: se carga en el ataque o tech que se esté armando, o en el próximo. */
function toggleMark(c) {
  const i = marked.indexOf(c.id)
  if (i >= 0) { marked.splice(i, 1); if (ab) for (const k of Object.keys(ab.targets)) ab.targets[k] = ab.targets[k].filter(id => id !== c.id) }
  else {
    marked.push(c.id)
    const w = ab?.active && byId(ab.ownerId)?.weapons.find(x => x.key === ab.active)
    if (ab?.active && !areaOf(w) && !ab.targets[ab.active].includes(c.id)) ab.targets[ab.active].push(c.id)
    if (tb) { const o = tb.active !== null && tb.active !== undefined ? tb.options[tb.active] : tb.options.find(x => !x.target); if (o) { o.target = c.id; tb.active = null; if (mode?.kind === 'pick') mode = null } }
  }
  renderAll()
  publishMarks()
}
function attackBuilder(c) {
  const opts = ab.opts
  const list = [...ab.weapons, ...ab.aux]
  const go = () => {
    const attacks = list.map(k => ({ weapon: k, targets: ab.targets[k] ?? [], ...(ab.center[k] ? { center: ab.center[k], aim: ab.center[k] } : {}), ...(ab.aux.includes(k) ? { aux: true } : {}), ...(ab.dt?.[k] ? { damageType: ab.dt[k] } : {}) }))
    const bonusDamage = opts.bonus.trim() ? opts.bonus.split(',').map(x => { const [val, type] = x.trim().split(/\s+/); return { val, type: type ? type[0].toUpperCase() + type.slice(1).toLowerCase() : 'Kinetic' } }) : []
    const send = (extra = {}) => act({ type: 'attack', id: c.id, mode: ab.mode, attacks, options: { acc: Number(opts.acc) || 0, diff: Number(opts.diff) || 0, consumeLockOn: opts.consumeLockOn, bonusDamage }, ...(ab.lunge && lungeOk ? { lunge: true } : {}), ...extra }).then(r => { if (r) { ab = null; cancelMode() } return r })
    // Lockbreaker (p. 99): al hacer SKIRMISH se pregunta si el movimiento va antes o después del ataque
    if (ab.mode === 'skirmish' && (c.moveOptions ?? []).some(o => o.key === 'lockbreaker')) return lockbreakerAsk(c, send)
    send()
  }
  const lungeOk = (c.moveOptions ?? []).some(o => o.key === 'lunge') && list.some(k => { const w = c.weapons.find(x => x.key === k); return w && w.size === 'Auxiliary' && /melee/i.test(w.wtype) }) && c.usedRound?.lunge !== view.round
  return h('div', { class: 'builder' }, h('div', { class: 'bl-head' }, h('span', {}, 'ATAQUE // ', c.name), h('button', { class: 'mini', onclick: () => { ab = null; cancelMode() } }, '✕')),
    h('div', { class: 'seg' }, ...[['skirmish', 'Skirmish (rápida)'], ['barrage', 'Barrage (completa)']].map(([k, l]) => h('button', { class: ab.mode === k ? 'on' : '', onclick: () => { ab.mode = k; renderSide() } }, l))),
    h('p', { class: 'muted small' }, ab.mode === 'skirmish' ? 'Un montaje: un arma, o dos si la otra es AUXILIARY del mismo montaje (sin bonus de daño). SUPERHEAVY no.' : 'Hasta dos montajes (principal + auxiliar extra en cada uno) o una SUPERHEAVY. El auxiliar extra no suma bonus de daño.'),
    mountsView(c, list),
    lungeOk ? h('label', { class: 'chk', title: 'Hunter I (p. 96): 1/round, vuela hasta 3 directo hacia el objetivo antes del ataque con el arma AUXILIARY melee. Primero se resuelven las armas de rango (criterio de la mesa).' }, h('input', { type: 'checkbox', checked: !!ab.lunge, onchange: (e) => { ab.lunge = e.target.checked; for (const k2 of list) { ab.active = k2; loadTargets(k2) } ab.active = null } }), 'Lunge: volar 3 hacia el objetivo antes del melee') : null,
    ...list.map(k => { const w = c.weapons.find(x => x.key === k)
      return h('div', { class: 'line' }, h('strong', { class: 'grow' }, w?.name), h('span', { class: 'small' }, (ab.targets[k] ?? []).map(id => byId(id)?.name).join(', ') || h('em', { class: 'muted' }, 'sin objetivo')), ab.center[k] ? h('button', { class: 'mini chip', title: 'Volver a elegir', onclick: () => { delete ab.center[k]; ab.targets[k] = []; ab.active = k; setMode({ kind: 'target' }); renderSide() } }, 'área en ' + ab.center[k] + ' ✕') : null,
        h('button', { class: 'mini' + (ab.active === k ? ' on' : ''), onclick: () => { ab.active = k; setMode({ kind: 'target' }); loadTargets(k); renderSide() } }, 'Apuntar'),
        w?.damageTypeOptions ? h('select', { onchange: (e) => { ab.dt = { ...(ab.dt ?? {}), [k]: e.target.value } } }, ...w.damageTypeOptions.map(o => h('option', {}, o))) : null,
        modsView(k)) }),
    !list.length ? h('p', { class: 'muted small' }, 'Elegí un arma en el dock (Ataques).') : null,
    h('div', { class: 'line' }, stepper('ACCURACY', opts, 'acc', 'good'), stepper('DIFFICULTY', opts, 'diff', 'bad'),
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: opts.consumeLockOn, onchange: (e) => { opts.consumeLockOn = e.target.checked; for (const k2 of list) { ab.active = k2; loadTargets(k2) } } }), 'Consumir LOCK ON')),
    c.kind === 'pc' ? h('label', { class: 'small' }, 'Bonus de daño (talentos, sistemas): p. ej. "1d6 Kinetic, 2 Energy"', h('input', { value: opts.bonus, oninput: (e) => { opts.bonus = e.target.value } })) : null,
    h('div', { class: 'actions' }, h('button', { class: 'primary', disabled: !list.length, onclick: go }, 'Tirar ataque'), h('button', { onclick: () => { ab = null; cancelMode() } }, 'Cancelar')))
}
/** Lockbreaker: antes (elegís la casilla y después se tira), después (se ofrece al terminar) o sin moverse. */
function lockbreakerAsk(c, send) {
  const d = h('dialog', { class: 'tac-dlg move-offer' })
  const pick = (when) => { d.close(); if (when !== 'before') return send({ lockbreaker: { when } })
    startBonusMove(c, 'lockbreaker', (k) => send({ lockbreaker: { when: 'before', ...(k ? { to: k } : {}) } })) }
  d.append(h('div', { class: 'dlg-head' }, h('h2', {}, `LOCKBREAKER · ${c.name}`), h('button', { onclick: () => d.close() }, 'Cancelar')),
    h('div', { class: 'dlg-body' }, h('p', { class: 'small' }, 'Movés 2, ignorando el enfrentamiento y sin provocar reacciones (p. 99). ¿Cuándo?'),
      h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => pick('before') }, 'Antes del ataque'), h('button', { onclick: () => pick('after') }, 'Después del ataque'), h('button', { onclick: () => pick('none') }, 'Sin moverme'))))
  d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal()
}
/** Montajes usados en el ataque: el límite es por montaje (SKIRMISH 1, BARRAGE 2; p. 70–71). Los NPC cuentan por arma (p. 280). */
function mountsView(c, list) {
  if (!list.length) return null
  const ms = new Set(list.map((k, i) => c.kind === 'pc' ? (c.weapons.find(x => x.key === k)?.mount ?? k) : '#' + i))
  const max = ab.mode === 'barrage' ? 2 : 1
  return h('p', { class: 'small mono ' + (ms.size > max ? 'bad' : 'muted') }, `${c.kind === 'pc' ? 'Montajes' : 'Armas'}: ${ms.size} / ${max}`)
}
/** Modificadores que aplica el motor por objetivo (cobertura, ENGAGED, PRONE, LOCK ON, IMPAIRED, tags del arma). */
function modsView(k) {
  const info = ab.info?.[k], ids = ab.targets[k] ?? []
  if (!info || !ids.length) return null
  const man = (Number(ab.opts.acc) || 0) - (Number(ab.opts.diff) || 0)
  return h('div', { class: 'mods' }, ...ids.map(id => { const ti = info.get(id), t = byId(id); if (!ti) return null
    const net = ti.net + man
    return h('div', { class: 'mods-row' }, h('span', { class: 'mono' }, t?.name ?? '?'),
      ...(ti.mods ?? []).map(m => h('span', { class: 'mod ' + (m.v > 0 ? 'acc' : 'dif') }, `${m.v > 0 ? '+' : ''}${m.v} ${m.v > 0 ? 'ACC' : 'DIF'} · ${m.label}`)),
      !ti.los ? h('span', { class: 'mod dif' }, 'SIN LÍNEA DE VISIÓN') : !ti.inRange ? h('span', { class: 'mod dif' }, 'FUERA DE ALCANCE') : null,
      h('span', { class: 'mod net ' + (net > 0 ? 'acc' : net < 0 ? 'dif' : '') }, `TOTAL ${net > 0 ? '+' + net + ' ACC' : net < 0 ? Math.abs(net) + ' DIF' : '±0'}`)) }),
    h('p', { class: 'muted small' }, 'Se aplican solos. Sumá en ACCURACY / DIFFICULTY lo que dan talentos, sistemas o el GM.'))
}
/** Botones −/+ para Accuracy y Difficulty, como en la ventana de ataque de Lancer. */
function stepper(label, obj, key, cls) {
  const v = h('span', { class: 'mono step-v ' + cls }, String(Number(obj[key]) || 0))
  const set = (d) => { obj[key] = Math.max(0, Math.min(6, (Number(obj[key]) || 0) + d)); v.textContent = String(obj[key]); renderBuilder() }
  return h('span', { class: 'stepper' }, h('small', {}, label), h('button', { class: 'mini', onclick: () => set(-1), 'aria-label': label + ' menos' }, '−'), v, h('button', { class: 'mini', onclick: () => set(1), 'aria-label': label + ' más' }, '+'))
}

function renderBuilder() {
  const box = $('#builder'), c = sel()
  const parts = c && ab && ab.ownerId === c.id ? [attackBuilder(c)] : c && tb && tb.ownerId === c.id ? [techBuilder(c)] : []
  box.hidden = !parts.length; box.replaceChildren(...parts.filter(Boolean))
}
function techBuilder(c) {
  const sys = c.systems.filter(s => isTechSys(s) && !s.destroyed)
  const sysOpts = sys.flatMap(s => {
    const acts = (s.actions ?? []).map((a, i) => ({ a, i })).filter(({ a }) => TECH_COSTS.includes(a.cost))
    return acts.length ? acts.map(({ a, i }) => ({ v: `sys:${s.key}:${i}`, key: s.key, i, l: `${a.name === s.name ? s.name : `${s.name}: ${a.name}`} (${COST_LABEL[a.cost]})` })) : [{ v: `sys:${s.key}`, key: s.key, i: undefined, l: s.name + (s.techType ? ` (${s.techType})` : '') }]
  })
  const optSel = (o, i) => h('select', { onchange: (e) => { const x = sysOpts.find(y => y.v === e.target.value); o.option = x ? 'system' : e.target.value; o.system = x?.key; o.action = x?.i; renderSide() } },
    ...[['lock_on', 'Lock On'], ['scan', 'Scan'], ['bolster', 'Bolster'], ['invade', 'Invade (Fragment Signal)']].map(([k, l]) => h('option', { value: k, selected: o.option === k }, l)),
    ...sysOpts.map(x => h('option', { value: x.v, selected: o.system === x.key && (o.action ?? undefined) === x.i }, x.l)))
  const go = () => act({ type: 'tech', id: c.id, mode: tb.mode, options: tb.options.map(o => ({ option: o.option, target: o.target, ...(o.system ? { system: o.system } : {}), ...(o.action !== undefined ? { action: o.action } : {}) })) }).then(r => { if (r) { tb = null; cancelMode() } })
  return h('div', { class: 'builder' }, h('div', { class: 'bl-head' }, h('span', {}, 'TECH // ', c.name), h('button', { class: 'mini', onclick: () => { tb = null; cancelMode() } }, '✕')),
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
    s.actions?.length ? h('p', { class: 'muted small' }, 'Acciones: ', s.actions.map(a => `${a.name} (${COST_LABEL[a.cost]}${a.freq ? ', ' + freqLabel(a.freq) : ''}${a.coreActive ? ', con el core activo' : ''})`).join(' · ')) : null,
    can && s.kind !== 'core' && (!s.actions?.length || gm()) ? h('div', { class: 'line' }, costSel, h('label', { class: 'chk', title: 'Si el efecto da una acción rápida gratis (p. ej. la Initiative del Everest)' }, grant, 'da una rápida gratis'), h('button', { class: 'mini', title: s.actions?.length ? 'GM: activar con otro costo' : '', onclick: () => act({ type: 'activate', id: c.id, system: s.key, cost: costSel.value, grantQuick: grant.checked }) }, s.actions?.length ? 'GM: activar con este costo' : 'Activar')) : null,
    can && s.tags.some(t => t.id === 'tg_deployable' || t.id === 'tg_drone') ? deployForm(c, s) : null,
    s.auto ? h('p', { class: 'muted small' }, s.auto.kind === 'charge'
      ? `Automatizado: ${s.auto.straight ? 'mueve en línea recta' : 'mueve'} y ataca (${s.auto.target === 'random_adjacent' ? 'objetivo adyacente al azar' : 'elegís el objetivo'}). Fuente: ${s.auto.source}.`
      : `Automatizado: ${autoLabel(s.auto)}${s.auto.straight ? ' en línea recta' : ''} al usarlo, sin gastar el movimiento estándar; después seguís con el resto del efecto.${s.auto.note ? ' ' + s.auto.note : ''} Fuente: ${s.auto.source}.`) : null,
    s.auto?.onDestroyed && gm() ? h('button', { class: 'mini', onclick: () => startCharge(c, s) }, 'GM: disparar (al ser destruido)') : null)
}

// ---- GM: unidad seleccionada
/** Dar el control de un PJ a otros jugadores (p. ej. si el dueño se tuvo que ir). El dueño lo conserva; dura hasta el fin del combate. */
function sharePanel(c) {
  if ((c.kind !== 'pc' && c.kind !== 'pilot') || view.phase === 'ended') return null
  const all = c.shared === 'all', ids = Array.isArray(c.shared) ? c.shared : [], players = members.filter(m => m.role === 'player')
  const share = (users) => act({ type: 'share_control', id: c.id, users }, { quiet: true })
  return h('fieldset', { class: 'share' }, h('legend', {}, 'Dar control a los jugadores'),
    players.length ? h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: all, onchange: (e) => share(e.target.checked ? 'all' : []) }), 'Todos los jugadores') : h('span', { class: 'muted small' }, 'Todavía no hay jugadores en la campaña.'),
    ...players.filter(m => m.userId !== c.controller).map(m => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: all || ids.includes(m.userId), disabled: all, onchange: (e) => share(e.target.checked ? [...ids, m.userId] : ids.filter(x => x !== m.userId)) }), h('span', { translate: 'no' }, m.displayName))),
    h('p', { class: 'muted small' }, 'El dueño lo conserva. Incluye mecha y piloto, hasta que lo quites o termine el combate.'))
}
/** GM: corregir a mano las estadísticas (para lo que la app no aplica sola). Valen solo en este combate. */
let statsOpen = false
function statEditor(c) {
  if (view.phase === 'ended') return null
  const set = (k) => (e) => act({ type: 'adjust', id: c.id, patch: { stats: { [k]: e.target.value === '' ? null : Number(e.target.value) } } }, { quiet: true })
  const num = ([k, label]) => h('label', { class: 'gmnum' }, label, h('input', { type: 'number', step: '1', value: String(c.stats[k] ?? 0), onchange: set(k) }))
  const npc = c.kind === 'npc'
  const fields = [['hp', 'HP máx.'], ['heatcap', 'HEAT CAP'], ['structure', 'STRUCT. máx.'], ['stress', 'STRESS máx.'], ['armor', 'ARMOR'], ['evasion', 'EVASION'], ['edef', 'E-DEFENSE'], ['speed', 'SPEED'], ['sensors', 'SENSORS'], ['save', 'SAVE'],
    ...(npc ? [['tierBonus', 'BONUS TIER']] : [['repcap', 'REPAIR CAP'], ['attackBonus', 'ATTACK'], ['techAttack', 'TECH ATK']]), ['hull', 'HULL'], ['agi', 'AGILITY'], ['sys', 'SYSTEMS'], ['eng', 'ENGINEER.']]
  return h('details', { class: 'small', id: 'gm-stats', open: statsOpen, ontoggle: (e) => { statsOpen = e.target.open } }, h('summary', {}, 'Editar estadísticas'),
    h('div', { class: 'gmgrid' }, ...fields.map(num),
      h('label', { class: 'gmnum' }, 'SIZE', h('select', { onchange: set('size') }, ...[0.5, 1, 2, 3, 4].map(n => h('option', { value: String(n), selected: c.stats.size === n }, n === 0.5 ? '1/2' : String(n)))))),
    h('p', { class: 'muted small' }, 'Valen solo en este combate: no cambian la ficha. Cada cambio queda en el registro con el valor anterior.'))
}
function gmUnitPanel(c) {
  const num = (k, v) => h('label', { class: 'gmnum' }, k, h('input', { type: 'number', min: '0', value: String(v ?? 0), onchange: (e) => act({ type: 'adjust', id: c.id, patch: { [k]: Number(e.target.value) } }, { quiet: true }) }))
  const dmgAmt = h('input', { type: 'number', min: '0', value: '5', 'aria-label': 'Cantidad' }), dmgType = h('select', {}, ...DMG.map(d => h('option', {}, d))), ap = h('input', { type: 'checkbox' })
  // El GM maneja todo; puede pasarle a un jugador el control de un aliado (NPC, dron) o de otro personaje
  const ctrl = c.side === 'player' ? h('label', { class: 'line small' }, 'Lo controla', h('select', { onchange: (e) => act({ type: 'adjust', id: c.id, patch: { controller: e.target.value || null } }) },
    h('option', { value: '' }, 'GM'), ...members.map(m => h('option', { value: m.userId, selected: m.userId === c.controller }, m.displayName + (m.role === 'gm' ? ' (GM)' : ''))))) : null
  const art = artSelect(c)
  return [
    h('h3', {}, 'GM'), ctrl, sharePanel(c), art,
    h('div', { class: 'gmgrid' }, num('hp', c.hp), num('heat', c.heat), num('structure', c.structure), num('stress', c.stress), num('repairs', c.repairs), num('burn', c.burn), num('overshield', c.overshield), num('activations', c.activations)),
    statEditor(c),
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
/** Marcador PF (Player Force) / EF (Enemy Force) de la barra superior; lo ven todos. Control: VP acumulados (+lo que suma
 *  esta ronda). King of the Hill: presencia en la CZ ahora (al final de la ronda límite se toma la foto). */
function scoreChip() {
  const sc = view.score, o = view.objective
  const chip = $('#score')
  if (!sc || view.phase === 'setup') { chip.title = ''; return [] }
  const last = !!o?.roundLimit && view.round >= o.roundLimit
  chip.classList.toggle('final', last && view.phase === 'active')
  const presence = sc.mode === 'presence'
  const val = (sd) => presence && view.phase !== 'ended' ? (sc.now ?? sc.vp)[sd] : sc.vp[sd]
  const gain = (sd) => !presence && sc.now && view.phase === 'active' ? h('small', {}, ` +${sc.now[sd]}`) : null
  chip.title = presence ? 'Presencia en la zona de control (King of the Hill: cuenta al final de la ronda límite)' : sc.now ? 'Victory Points (+ lo que sumaría cada bando si la ronda terminara ahora)' : 'Victory Points'
  return [h('span', {}, 'PF ', h('strong', { class: 'side-p' }, String(val('player'))), gain('player')), ' | ',
    h('span', {}, 'EF ', h('strong', { class: 'side-h' }, String(val('hostile'))), gain('hostile')),
    ...(last && view.phase === 'active' ? [h('small', {}, ' · ronda final')] : [])]
}

/** Objetivo del sitrep: ronda/límite, Victory Points por bando (el GM corrige con −/+) y aviso de fin con confirmación del GM. */
function objectiveBox() {
  const o = view.objective
  if (!o) return null
  const showVp = !!o.scoring || o.vp.player > 0 || o.vp.hostile > 0
  const vpCell = (sd, label) => h('span', { class: 'vp' }, h('small', {}, label), ' ',
    gm() && view.phase !== 'ended' ? h('button', { class: 'mini', 'aria-label': `${label}: un punto menos`, onclick: () => act({ type: 'objective_set', vp: { [sd]: Math.max(0, o.vp[sd] - 1) } }, { quiet: true }) }, '−') : null,
    h('strong', { class: 'mono' }, String(o.vp[sd])),
    gm() && view.phase !== 'ended' ? h('button', { class: 'mini', 'aria-label': `${label}: un punto más`, onclick: () => act({ type: 'objective_set', vp: { [sd]: o.vp[sd] + 1 } }, { quiet: true }) }, '+') : null)
  const res = (r) => r === 'victory' ? 'VICTORIA' : 'DERROTA'
  const prompt = o.endPrompt && view.phase !== 'ended'
    ? h('div', { class: 'alert bad', role: 'alert' }, h('strong', {}, o.roundLimit && o.endPrompt.round >= o.roundLimit ? `Límite de ${o.roundLimit} rondas: termina el combate.` : 'Fin del combate.'),
      view.score ? h('p', { class: 'small' }, 'Marcador: ', h('strong', {}, `PF ${o.vp.player} | EF ${o.vp.hostile}`)) : null,
      h('p', { class: 'small' }, o.endPrompt.proposal ? `Según el objetivo: ${res(o.endPrompt.proposal)} de los PJ. ` : '', o.endPrompt.reason),
      gm() ? h('div', { class: 'actions' },
        h('button', { class: 'mini' + (o.endPrompt.proposal === 'victory' ? ' primary' : ''), onclick: () => { if (confirm('¿Confirmar VICTORIA de los PJ y terminar el combate?')) act({ type: 'objective_resolve', result: 'victory' }) } }, 'Confirmar victoria'),
        h('button', { class: 'mini' + (o.endPrompt.proposal === 'defeat' ? ' primary' : ''), onclick: () => { if (confirm('¿Confirmar DERROTA de los PJ y terminar el combate?')) act({ type: 'objective_resolve', result: 'defeat' }) } }, 'Confirmar derrota'),
        h('button', { class: 'mini', onclick: () => act({ type: 'objective_set', dismiss: true }) }, 'Seguir jugando'))
        : h('p', { class: 'muted small' }, 'Esperando la confirmación del GM.'))
    : null
  return h('section', { class: 'objective' }, h('h3', {}, 'Objetivo', o.name ? ` · ${o.name}` : ''),
    h('div', { class: 'line small' }, h('span', {}, 'Ronda ', h('strong', { class: 'mono' }, String(view.round || 0)), o.roundLimit ? ` / ${o.roundLimit}` : ''),
      showVp ? vpCell('player', 'PJ') : null, showVp ? vpCell('hostile', 'Hostiles') : null),
    o.result ? h('p', { class: o.result === 'victory' ? 'good' : 'bad' }, h('strong', {}, `${res(o.result)} de los PJ`)) : null,
    o.victoryText ? h('details', { class: 'small' }, h('summary', {}, 'Condiciones de victoria'), h('p', {}, o.victoryText), o.source ? h('p', { class: 'muted' }, o.source) : null) : null,
    prompt)
}
/** GM: límite de rondas configurable y terminar el combate según el objetivo. */
function objectiveGm() {
  const o = view.objective
  const lim = h('input', { type: 'number', min: '1', max: '99', value: o?.roundLimit ?? '', placeholder: 'sin límite', 'aria-label': 'Límite de rondas', size: '4' })
  return h('div', {},
    h('div', { class: 'line' }, h('label', { class: 'small' }, 'Límite de rondas ', lim),
      h('button', { class: 'mini', onclick: () => act({ type: 'objective_set', roundLimit: lim.value === '' ? null : Number(lim.value) }) }, 'Guardar'),
      view.phase === 'active' ? h('button', { class: 'mini', title: 'Muestra el aviso de fin con la propuesta según el objetivo', onclick: () => act({ type: 'objective_set', propose: true }) }, 'Terminar según el objetivo…') : null),
    h('p', { class: 'muted small' }, o?.scoring === 'presence' ? 'King of the Hill: PF/EF es la presencia en la zona de control; al final de cada ronda se guarda la foto. Corregila con −/+ en Objetivo.' : o?.scoring === 'control' ? 'Control: los Victory Points se suman solos al final de cada ronda por las zonas de control (CZ) del mapa. Corregilos con −/+ en Objetivo.' : 'Al llegar al límite se avisa que termina el combate y se propone victoria o derrota; confirmás vos.'),
    scoringRulesGm(o))
}
/** Reglas de puntaje editables por el GM (decisión de diseño: el sitrep puede hacer valer más a ciertos NPC). */
function scoringRulesGm(o) {
  const ru = o?.rules ?? { weight: 'one', contest: 'exclusive', pilots: false, drones: false }
  const sel = (val, opts, on) => h('select', { onchange: (e) => on(e.target.value) }, ...opts.map(([v, l]) => h('option', { value: v, selected: val === v }, l)))
  return h('details', { class: 'small' }, h('summary', {}, 'Reglas de puntaje'),
    h('div', { class: 'line' }, 'Modo ', sel(o?.scoring ?? '', [['', 'sin VP'], ['control', 'zonas de control (automático)'], ['presence', 'presencia en la CZ (King of the Hill)'], ['manual', 'manual (el GM suma)']], (v) => act({ type: 'objective_set', scoring: v || null }))),
    h('div', { class: 'line' }, 'Cada personaje vale ', sel(ru.weight, [['one', '1'], ['structure', 'hostiles: 1 por STRUCTURE restante']], (v) => act({ type: 'objective_set', rules: { weight: v } }))),
    h('div', { class: 'line' }, 'Controla la zona ', sel(ru.contest, [['exclusive', 'quien está solo (p. 10)'], ['majority', 'quien tiene más presencia']], (v) => act({ type: 'objective_set', rules: { contest: v } }))),
    h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: ru.pilots, onchange: (e) => act({ type: 'objective_set', rules: { pilots: e.target.checked } }) }), 'Puntúan pilotos a pie'),
    h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: ru.drones, onchange: (e) => act({ type: 'objective_set', rules: { drones: e.target.checked } }) }), 'Puntúan drones y desplegables'),
    h('p', { class: 'muted' }, 'Por defecto: 1 por mecha (PJ o NPC) vivo en el mapa y control exclusivo. Es una inferencia; ajustalo según el sitrep.'))
}
function gmPanel() {
  const st = view.settings
  const q2 = h('input', { placeholder: 'Buscar clase NPC (p. ej. Assault)' }), tier = h('select', {}, ...[1, 2, 3].map(t => h('option', { value: t }, 'T' + t)))
  const side = h('select', {}, h('option', { value: 'enemy' }, 'Hostil'), h('option', { value: 'ally' }, 'Aliado')), rf = h('input', { type: 'checkbox' })
  const pilotIn = h('input', { placeholder: 'Piloto (opcional)', title: 'Se muestra en la ficha del NPC' })
  const results = h('div', { class: 'clist small' })
  const search = async () => {
    classCache ??= await api('/api/lancer/classes?restricted=1')
    const t = q2.value.trim().toLowerCase()
    results.replaceChildren(...classCache.filter(c => !t || c.name.toLowerCase().includes(t)).slice(0, 12).map(c => h('div', { class: 'crow' }, h('strong', {}, c.name), h('span', { class: 'muted' }, c.role), h('button', { class: 'mini', onclick: async () => {
      const r = await act({ type: 'add_npc', classId: c.id, tier: Number(tier.value), side: side.value, reinforcement: rf.checked, ...(pilotIn.value.trim() ? { pilotName: pilotIn.value.trim() } : {}) })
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
      turn() ? h('button', { class: 'mini', onclick: () => act({ type: 'end_turn' }) }, 'Terminar el turno en curso') : null,
      cs().some(c => c.group?.kind === 'specops') && view.specOpsExtraRound !== view.round ? h('button', { class: 'mini', title: 'COORDINATED CARNAGE es opcional: descarta el turno extra de esta ronda', onclick: () => act({ type: 'skip_extra_turn' }) }, 'Descartar turno extra de SPEC OPS') : null),
    h('h3', {}, 'Objetivo y fin del combate'), objectiveGm(),
    h('h3', {}, 'Sumar NPC'), h('div', { class: 'line' }, q2, tier, side, h('label', { class: 'chk' }, rf, 'Refuerzo')), h('div', { class: 'line' }, pilotIn), results,
    h('h3', {}, 'Sumar PJ de la campaña'), pcs,
    map ? h('h3', {}, 'Estructuras destructibles') : null,
    map ? h('p', { class: 'muted small' }, 'EVASION 5 y 10 HP por hex (p. 67). Al romperse la sección se recalculan la línea de visión y el movimiento.') : null,
    map ? h('div', { class: 'actions' }, h('button', { class: 'mini', onclick: () => { setTool('select'); setMode({ kind: 'section', cells: [], armor: 0, breach: 0 }) } }, 'Marcar sección destructible')) : null,
    ...(view.breaches ?? []).map(b => h('div', { class: 'line small' }, h('span', { class: 'grow' }, `${b.name}: ${b.height ? `hueco H${b.height}` : 'estructura borrada'} (${b.cells.length} hex)`),
      h('button', { class: 'mini', title: 'Devuelve la estructura del mapa', onclick: () => act({ type: 'breach_remove', id: b.id }) }, 'Restaurar'))),
    h('h3', {}, 'Ajustes'),
    h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: st.showNpcNumbers, onchange: (e) => act({ type: 'settings', showNpcNumbers: e.target.checked }) }), 'Mostrar a los jugadores los números de los NPC sin SCAN'),
    h('label', { class: 'chk', title: 'Herramienta del GM (no es regla del manual): los jugadores ven solo lo que su bando tiene a la vista; lo explorado queda en penumbra' }, h('input', { type: 'checkbox', checked: !!st.fog, disabled: !map, onchange: (e) => act({ type: 'settings', fog: e.target.checked }) }), 'Niebla de guerra para los jugadores'),
    h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: st.autoMeltdownSaves, onchange: (e) => act({ type: 'settings', autoMeltdownSaves: e.target.checked }) }), 'Tirar solo las salvaciones de las explosiones de reactor'),
    h('label', {}, 'Daño del terreno peligroso ', h('select', { onchange: (e) => act({ type: 'settings', dangerousDamageType: e.target.value }) }, ...['Kinetic', 'Explosive', 'Energy', 'Burn'].map(d => h('option', { selected: st.dangerousDamageType === d }, d)))),
    h('h3', {}, 'Registro'), h('div', { class: 'line' }, note, h('button', { class: 'mini', onclick: () => note.value.trim() && act({ type: 'note', text: note.value }) }, 'Anotar')),
    h('h3', {}, 'Combate'),
    h('div', { class: 'actions' }, view.phase === 'ended' ? h('button', { class: 'mini', onclick: () => act({ type: 'reopen' }) }, 'Reabrir') : null,
      h('button', { class: 'mini danger', onclick: async () => { if (confirm('¿Borrar este combate? No se puede deshacer.')) { await api('/api/combats/' + combatId, { method: 'DELETE' }); location.href = `/campaign.html?id=${rec.campaignId}&tab=combats` } } }, 'Borrar combate'))
  ]
}

/** Macros del usuario: tirada (con el seleccionado si es mío), chequeo de habilidad o mensaje al chat. */
let macrosEl = null
function macrosNode() { if (!macrosEl) macrosEl = macrosBar(runMacro); return macrosEl }
async function runMacro(m) {
  const me = (sel() && controls(sel()) ? sel() : null) ?? cs().find(c => c.mine && turn()?.actorId === c.id) ?? cs().find(c => own(c) && c.kind !== 'pilot') ?? cs().find(c => c.mine && c.kind !== 'pilot')
  if (m.kind === 'roll') return act({ type: 'roll', id: me?.id, expr: m.expr })
  if (m.kind === 'check') { if (!me) return toast('Elegí uno de tus combatientes', true); return act({ type: 'skill_check', id: me.id, skill: m.skill, target: m.target }) }
  try { const msg = await api(`/api/campaigns/${rec.campaignId}/chat`, { method: 'POST', body: { text: m.text } }); chatCtl?.push(msg); toast('Enviado al chat') } catch (e) { toast(e.message, true) }
}
function logPanel() {
  const expr = h('input', { placeholder: '2d6+3', 'aria-label': 'Dados' })
  const roll = () => expr.value.trim() && act({ type: 'roll', id: sel() && controls(sel()) ? sel().id : undefined, expr: expr.value.trim() })
  const F = LOG_FILTERS.find(f => f[0] === logFilter) ?? LOG_FILTERS[0]
  const entries = [...view.log].reverse().filter(e => !F[2] || F[2].includes(e.kind))
  const list = h('div', { class: 'log', role: 'log', 'aria-label': 'Registro del combate' }, ...entries.map(e => h('div', { class: 'lg lg-' + e.kind + (e.gmOnly ? ' gmonly' : '') }, h('span', { class: 'muted small' }, `R${e.round}`), ' ', e.text,
    e.rolls ? h('details', { class: 'lg-rolls' }, h('summary', {}, 'dados'), h('code', {}, rollsText(e.rolls))) : null,
    e.ref?.effects && (gm() || cs().find(c => c.id === e.ref.effects.actorId)?.mine) ? h('button', { class: 'mini', title: 'Revisar y aplicar los efectos de este texto', onclick: () => { const x = e.ref.effects; effectsDialog(x.actorId, x.key, x.part, x.targetIds) } }, 'Efectos…') : null)))
  const filter = h('select', { 'aria-label': 'Filtrar el registro', onchange: (ev) => { logFilter = ev.target.value; renderSide() } }, ...LOG_FILTERS.map(([k, l]) => h('option', { value: k, selected: k === logFilter }, l)))
  const download = h('button', { class: 'mini', title: 'Descarga el registro como texto', onclick: () => {
    const txt = view.log.map(e => `[R${e.round} ${new Date(e.at).toLocaleTimeString()}] ${e.text}${e.rolls ? '  {' + rollsText(e.rolls) + '}' : ''}`).join('\n')
    const a = h('a', { href: URL.createObjectURL(new Blob([txt], { type: 'text/plain;charset=utf-8' })), download: `${(rec.name || 'combate').replace(/[^\w.-]+/g, '_')}-registro.txt` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  } }, 'Descargar')
  const dm = h('select', { onchange: (e) => { setDiceMode(e.target.value); if ((view.settings.manualDice ?? []).includes(user.id)) act({ type: 'dice_mode', manual: false }, { quiet: true }) } },
    ...[['ask', 'Preguntar en cada tirada'], ['auto', 'Tirar siempre en la app'], ['manual', 'Cargar siempre mis dados']].map(([k, l]) => h('option', { value: k, selected: diceMode() === k }, l)))
  return [h('label', { class: 'line small', title: 'Antes de tirar, la app muestra qué dados hacen falta' }, h('span', { class: 'mono' }, 'DADOS'), dm), macrosNode(),
    h('div', { class: 'line' }, expr, h('button', { class: 'mini', onclick: roll }, 'Tirar')),
    h('div', { class: 'line' }, filter, h('label', { class: 'chk small', title: 'Muestra en el mapa, por unos segundos, lo que hacen los demás' }, h('input', { type: 'checkbox', checked: feedOn, onchange: (ev) => { feedOn = ev.target.checked; try { localStorage.setItem('vtt.feed', feedOn ? '1' : '0') } catch { /* */ } } }), 'Avisos en el mapa'), download), list]
}
let logFilter = 'all', feedOn = (() => { try { return localStorage.getItem('vtt.feed') !== '0' } catch { return true } })(), lastLogSeq = null
/** Avisos en el mapa: lo que hicieron los demás desde la última actualización (ataques, daño, estructura…). */
function feedNew() {
  const max = view.log.length ? view.log[view.log.length - 1].seq : 0
  if (lastLogSeq === null) { lastLogSeq = max; return }
  const fresh = view.log.filter(e => e.seq > lastLogSeq && ['attack', 'damage', 'destroyed', 'structure', 'stress', 'check', 'save', 'roll', 'reaction'].includes(e.kind))
  lastLogSeq = max
  if (!feedOn) return
  let box = document.querySelector('.feed')
  if (!box) { box = h('div', { class: 'feed', 'aria-live': 'polite' }); stage.append(box) }
  for (const e of fresh.filter(e => { const a = e.actorId && byId(e.actorId); return !(a && controls(a) && !gm()) }).slice(-4)) {
    const card = h('div', { class: 'feed-card lg-' + e.kind }, e.text)
    box.append(card); setTimeout(() => card.remove(), 7000)
    while (box.childElementCount > 4) box.firstElementChild.remove()
  }
}
let chatNode = null, chatCtl = null, chatUnread = 0
function chatPanel() {
  if (!chatNode) { chatNode = h('div', { class: 'chat-wrap' }); chatCtl = mountChat(chatNode, { campaignId: rec.campaignId, user, members, compact: true }) }
  return chatNode
}

// ================================================================ herramientas del mapa (barra izquierda)
const TOOLS = [['select', '⌖', 'Seleccionar y mover (V) · arrastrá tus tokens', 'v'], ['ruler', '⟷', 'Regla (M) · clic agrega tramos, clic derecho termina', 'm'], ['template', '◬', 'Plantillas de área (T): LINE, CONE, BLAST, BURST', 't']]
function renderTools() {
  const rail = $('#tools')
  rail.replaceChildren(
    ...TOOLS.map(([k, icon, title, key]) => h('button', { class: 'tool' + (tool === k ? ' on' : ''), title, 'aria-label': title, 'aria-pressed': String(tool === k), onclick: () => setTool(k) }, h('span', {}, icon), h('kbd', {}, key.toUpperCase()))),
    h('span', { class: 'rail-sep' }),
    h('button', { class: 'tool', title: 'Encuadrar el mapa (0)', 'aria-label': 'Encuadrar', onclick: fit }, h('span', {}, '⛶'), h('kbd', {}, '0')),
    h('button', { class: 'tool', title: 'Borrar regla y mis plantillas (Supr)', 'aria-label': 'Borrar marcas', onclick: clearMarks }, h('span', {}, '⌫')),
    h('button', { class: 'tool' + (shareMarks ? ' on' : ''), title: `Compartir mis marcas de objetivo con la mesa (S): ${shareMarks ? 'sí' : 'no'}`, 'aria-label': 'Compartir marcas de objetivo', 'aria-pressed': String(shareMarks), onclick: toggleShare }, h('span', {}, '⇄'), h('kbd', {}, 'S')),
    h('button', { class: 'tool', title: 'Atajos de teclado (?)', 'aria-label': 'Atajos de teclado', onclick: showShortcuts }, h('span', {}, '?')),
    h('span', { class: 'grow' }),
    h('button', { class: 'tool' + (panels.tracker ? ' on' : ''), title: 'Orden de turnos', 'aria-label': 'Mostrar u ocultar el orden de turnos', onclick: () => togglePanel('tracker') }, h('span', {}, '☰')),
    h('button', { class: 'tool' + (panels.side ? ' on' : ''), title: 'Ficha, registro y GM', 'aria-label': 'Mostrar u ocultar el panel derecho', onclick: () => togglePanel('side') }, h('span', {}, '▤')))
  const pop = $('#toolpop')
  if (tool === 'template') {
    pop.hidden = false
    const mine = (view.templates ?? []).filter(t => gm() || t.ownerId === user.id)
    pop.replaceChildren(h('div', { class: 'tp-title' }, 'PLANTILLA'),
      h('div', { class: 'seg' }, ...['Line', 'Cone', 'Blast', 'Burst'].map(p => h('button', { class: tpl.pattern === p ? 'on' : '', onclick: () => { tpl.pattern = p; tpl.origin = null; tpl.preview = null; renderTools(); draw() } }, p.toUpperCase()))),
      h('div', { class: 'seg' }, ...(tpl.pattern === 'Line' ? [3, 5, 8, 10, 20] : [1, 2, 3, 4, 5]).map(v => h('button', { class: tpl.val === v ? 'on' : '', onclick: () => { tpl.val = v; tpl.key = ''; renderTools(); draw() } }, String(v)))),
      h('p', { class: 'muted small' }, tpl.pattern === 'Blast' ? 'Clic en el centro.' : tpl.pattern === 'Burst' ? 'Clic en la casilla (o el token) de origen.' : tpl.origin ? 'Clic hacia dónde apunta.' : 'Clic en el origen, después hacia dónde apunta.'),
      mine.length ? h('div', { class: 'tp-list' }, ...mine.map(t => h('div', { class: 'line' }, h('span', { class: 'mono grow' }, `${t.pattern.toUpperCase()} ${t.val} @ ${t.origin}`), h('button', { class: 'mini', onclick: () => act({ type: 'template_remove', templateId: t.id }, { quiet: true }) }, '✕')))) : null)
  } else pop.hidden = true
}
function toggleShare() { shareMarks = !shareMarks; try { localStorage.setItem('vtt.shareMarks', shareMarks ? '1' : '0') } catch { /* */ } publishMarks(); renderTools(); toast(shareMarks ? 'Tus marcas de objetivo se ven en la mesa' : 'Tus marcas de objetivo quedan solo para vos') }
function zoomBy(f, cx = canvas.clientWidth / 2, cy = canvas.clientHeight / 2) {
  const z = Math.min(6, Math.max(0.05, viewState.zoom * f))
  viewState.x = cx - (cx - viewState.x) * (z / viewState.zoom); viewState.y = cy - (cy - viewState.y) * (z / viewState.zoom); viewState.zoom = z; draw()
}
function setTool(k) { tool = k; ruler = null; tpl.origin = null; tpl.preview = null; canvas.dataset.tool = k; renderTools(); draw() }
function clearMarks() { ruler = null; tpl.origin = null; tpl.preview = null; if ((view.templates ?? []).some(t => gm() || t.ownerId === user.id)) act({ type: 'template_clear' }, { quiet: true }); draw() }
function togglePanel(k) { panels[k] = !panels[k]; try { localStorage.setItem('vtt.panels', JSON.stringify(panels)) } catch { /* */ } applyPanels(); renderTools(); renderSidePanel() }
/** Paneles minimizados y pestañas del borde del mapa para minimizarlos o volver a abrirlos. */
function applyPanels() {
  for (const [k, label, open, closed] of [['tracker', 'Turnos', '‹', '›'], ['side', 'Ficha', '›', '‹']]) {
    const on = panels[k], tab = $('#edge-' + k), title = `${on ? 'Minimizar' : 'Abrir'} ${k === 'tracker' ? 'turnos' : 'ficha'}`
    $('#layout').classList.toggle('no-' + k, !on)
    tab.onclick = () => togglePanel(k); tab.title = title; tab.setAttribute('aria-label', title); tab.setAttribute('aria-expanded', String(on))
    tab.replaceChildren(h('span', {}, on ? open : closed), ...(on ? [] : [h('b', {}, label)]), ...(!on && k === 'side' && chatUnread ? [h('i', { title: 'Mensajes sin leer' }, String(chatUnread))] : []))
  }
}
async function refreshTemplatePreview() {
  if (tool !== 'template' || !map || !hover) return
  const k = G.cellKey(hover.c, hover.r)
  const origin = tpl.pattern === 'Blast' || tpl.pattern === 'Burst' ? k : tpl.origin
  const aim = tpl.pattern === 'Line' || tpl.pattern === 'Cone' ? (tpl.origin ? k : null) : null
  if (!origin || ((tpl.pattern === 'Line' || tpl.pattern === 'Cone') && !aim)) { if (tpl.preview) { tpl.preview = null; draw() } return }
  const key = `${tpl.pattern}|${tpl.val}|${origin}|${aim}`; if (key === tpl.key) return; tpl.key = key
  try { const r = await query({ type: 'template', pattern: tpl.pattern, val: tpl.val, origin, aim }); if (tpl.key === key) { tpl.preview = r.cells; paint() } } catch { /* fuera */ }
}

// ================================================================ mapa
/** Último encuadre automático y borde izquierdo del mapa: al cambiar el espacio se vuelve a encuadrar, o si el usuario movió la vista, el mapa queda quieto. */
let fitted = null, stageLeft = null
function resize() {
  const dpr = window.devicePixelRatio || 1, r = stage.getBoundingClientRect()
  canvas.width = Math.max(1, Math.round(r.width * dpr)); canvas.height = Math.max(1, Math.round(r.height * dpr))
  canvas.style.width = r.width + 'px'; canvas.style.height = r.height + 'px'
  const shift = stageLeft === null ? 0 : r.left - stageLeft; stageLeft = r.left
  if (!phone && r.width) {
    if (fitted && fitted.x === viewState.x && fitted.y === viewState.y && fitted.zoom === viewState.zoom) return fit()
    viewState.x -= shift
  }
  draw()
}
function contentSize() { const s = G.gridPixelSize(map.grid); return { width: Math.max(s.width + (map.grid.offsetX || 0), map.background?.width ?? 0), height: Math.max(s.height + (map.grid.offsetY || 0), map.background?.height ?? 0) } }
function fit() {
  if (!map) return
  const r = stage.getBoundingClientRect(), s = contentSize()
  viewState.zoom = Math.min(4, Math.max(0.05, Math.min((r.width - 40) / s.width, (r.height - 40) / s.height)))
  viewState.x = (r.width - s.width * viewState.zoom) / 2; viewState.y = (r.height - s.height * viewState.zoom) / 2; fitted = { ...viewState }; draw()
}
const toMapXY = (ev) => { const r = canvas.getBoundingClientRect(); return { x: (ev.clientX - r.left - viewState.x) / viewState.zoom, y: (ev.clientY - r.top - viewState.y) / viewState.zoom } }
const cellFromEvent = (ev) => { if (!map) return null; const p = toMapXY(ev), c = G.cellAt(map.grid, p.x, p.y); return G.inBounds(map.grid, c.c, c.r) ? c : null }
let raf = 0
function draw() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint() }); refreshArea(); refreshTemplatePreview() }
const areaOf = (w) => w?.range.find(r => ['Blast', 'Burst', 'Cone', 'Line'].includes(r.type))
async function refreshArea() {
  const fc = mode?.kind === 'cell' && mode.forced ? forced : null
  const c = fc ? byId(fc.attackerId) : sel(), w = fc ? fc.weapon : ab?.active ? c?.weapons.find(x => x.key === ab.active) : null, pat = areaOf(w)
  if (!pat || !map || !c?.cell) { if (areaPreview) { areaPreview = null; draw() } areaKey = ''; return }
  const aim = (fc ? null : ab.center[ab.active]) ?? (pat.type === 'Burst' ? null : hover && G.cellKey(hover.c, hover.r))
  const key = `${c.id}|${w.key}|${aim}`; if (key === areaKey) return; areaKey = key
  if (pat.type !== 'Burst' && !aim) { areaPreview = null; return }
  try { const r = await query({ type: 'area', id: c.id, weapon: w.key, aim }); if (areaKey === key) { areaPreview = r; draw() } } catch { /* fuera del mapa */ }
}
function poly(c, r) { const pts = G.cellPolygon(map.grid, c, r); ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y); ctx.closePath() }
const hexA = (color, a) => { const n = parseInt(color.slice(1), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})` }

let staticCache = null
/** Dibuja en un canvas aparte lo que no cambia al mover el puntero; se reutiliza mientras no cambie el mapa, la niebla o la escala. */
function staticLayer(dpr) {
  const g = map.grid, s = G.gridPixelSize(g), L = map.layers ?? {}
  const x0 = Math.min(0, g.offsetX), y0 = Math.min(0, g.offsetY)
  const W = Math.max(g.offsetX + s.width, map.background?.width ?? 0) - x0, H = Math.max(g.offsetY + s.height, map.background?.height ?? 0) - y0
  let sc = Math.pow(2, Math.round(Math.log2(Math.max(0.25, Math.min(2, dpr * viewState.zoom)))))
  while ((W * sc > 8192 || H * sc > 8192) && sc > 0.125) sc /= 2
  const key = [map, regionCache, bgImg, L.background?.visible, view.fog, gm(), sc]
  if (staticCache && staticCache.key.every((v, i) => v === key[i])) return staticCache
  const cv = document.createElement('canvas'); cv.width = Math.ceil(W * sc); cv.height = Math.ceil(H * sc)
  const K = cv.getContext('2d'); K.setTransform(sc, 0, 0, sc, -x0 * sc, -y0 * sc)
  const pxs = dpr / sc // grosor de línea ≈ constante en pantalla dentro de cada escalón de zoom
  K.fillStyle = bgImg ? '#1a1c20' : '#3b4048'; K.fillRect(g.offsetX, g.offsetY, s.width, s.height)
  if (bgImg && L.background?.visible !== false) K.drawImage(bgImg, 0, 0, map.background.width, map.background.height)
  // terreno y zonas: cada bloque contiguo se dibuja como UNA pieza (contorno exterior) con UNA etiqueta
  for (const R of regionCache.list) {
    K.beginPath(); for (const k of R.cells) { const p = G.parseKey(k), pts = G.cellPolygon(g, p.c, p.r); K.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) K.lineTo(pts[i].x, pts[i].y); K.closePath() }
    K.fillStyle = hexA(R.color, R.fill); K.fill()
    K.beginPath(); for (const [a, b] of R.edges) { K.moveTo(a.x, a.y); K.lineTo(b.x, b.y) }
    K.strokeStyle = hexA(R.color, R.kind === 'zone' ? 0.95 : 0.9); K.lineWidth = (R.kind === 'structure' ? 3 : 2) * pxs; if (R.dash) K.setLineDash([6 * pxs, 4 * pxs]); K.stroke(); K.setLineDash([])
  }
  // grilla
  if (g.opacity > 0) { K.strokeStyle = hexA(g.color, g.opacity); K.lineWidth = pxs; K.beginPath(); for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) { const pts = G.cellPolygon(g, c, r); K.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) K.lineTo(pts[i].x, pts[i].y); K.closePath() } K.stroke() }
  // niebla de guerra: los jugadores no ven lo que su bando no ve (lo explorado queda en penumbra); el GM ve una sombra suave
  if (view.fog) {
    const F = fogSets(), dim = new Path2D(), dark = new Path2D()
    for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) {
      const k = G.cellKey(c, r); if (F.visible.has(k)) continue
      const P = gm() || F.explored.has(k) ? dim : dark, pts = G.cellPolygon(g, c, r)
      P.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) P.lineTo(pts[i].x, pts[i].y); P.closePath()
    }
    K.fillStyle = gm() ? '#00000045' : '#000000a8'; K.fill(dim)
    K.fillStyle = '#05070af5'; K.fill(dark)
  }
  staticCache = { key, cv, x0, y0, w: W, h: H }
  return staticCache
}
let fogCache = null
function fogSets() { if (fogCache?.src !== view.fog) fogCache = { src: view.fog, visible: new Set(view.fog.visible), explored: new Set(view.fog.explored) }; return fogCache }
function paint() {
  const dpr = window.devicePixelRatio || 1
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#0b0c0e'; ctx.fillRect(0, 0, canvas.width, canvas.height)
  if (!map) { ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--muted').trim() || '#9097a0'; ctx.font = `${14 * dpr}px Segoe UI, sans-serif`; ctx.fillText(tg('Combate sin mapa: las distancias y la cobertura las decide el GM.'), 20 * dpr, 30 * dpr); $('#hud').textContent = ''; return }
  const g = map.grid, L = map.layers ?? {}
  ctx.setTransform(dpr * viewState.zoom, 0, 0, dpr * viewState.zoom, dpr * viewState.x, dpr * viewState.y)
  const px = 1 / viewState.zoom, s = G.gridPixelSize(g)
  const bkey = JSON.stringify(view.breaches ?? [])
  if (!regionCache || regionCache.map !== map || regionCache.bkey !== bkey) regionCache = { map, bkey, list: buildRegions() }
  // capa estática (fondo, terreno, zonas, grilla, niebla) en caché: se redibuja solo si cambia algo o el zoom salta de escala
  const sl = staticLayer(dpr); ctx.drawImage(sl.cv, sl.x0, sl.y0, sl.w, sl.h)
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  const showText = g.cellSize * viewState.zoom > 18
  if (showText) for (const R of regionCache.list) if (R.label) regionLabel(R, px)
  // alcance de movimiento
  if (mode?.kind === 'move' && reach) {
    for (const x of reach.cells) { const p = G.parseKey(x.cell); poly(p.c, p.r); ctx.fillStyle = x.stop ? '#f08a2440' : '#2ec4d62e'; ctx.fill() }
  }
  if (tokDrag?.moved && hover) dragGhost(px)
  if ((mode?.kind === 'place' || mode?.kind === 'push' || mode?.kind === 'cell') && hover) { poly(hover.c, hover.r); ctx.strokeStyle = '#f2a516'; ctx.lineWidth = 3 * px; ctx.stroke() }
  // área de BLAST
  // áreas (BLAST, BURST, CONE, LINE; p. 64): las calcula el servidor
  if (areaPreview) for (const k of areaPreview.cells) { const p = G.parseKey(k); if (p) { poly(p.c, p.r); ctx.fillStyle = '#e5484d38'; ctx.fill(); ctx.strokeStyle = '#e5484d99'; ctx.lineWidth = px; ctx.stroke() } }
  // plantillas compartidas y la que se está poniendo
  for (const t of view.templates ?? []) cellsFill(t.cells, t.color, 0.2, 0.7, px)
  if (tpl.preview) cellsFill(tpl.preview, '#2ec4d6', 0.28, 1, px)
  if (mode?.kind === 'section') cellsFill(mode.cells, '#f2a516', 0.4, 1, px)
  if (tool === 'template' && tpl.origin) { const o = G.parseKey(tpl.origin); poly(o.c, o.r); ctx.strokeStyle = '#2ec4d6'; ctx.lineWidth = 3 * px; ctx.stroke() }
  // carga (rasgo automatizado): destinos válidos
  if (mode?.kind === 'charge' && chargeInfo) cellsFill(chargeInfo.cells.filter(x => x.cost > 0).map(x => x.cell), '#f08a24', 0.22, 0.8, px)
  // tokens
  // los desplegables de área (overlay) van primero, debajo de todo
  for (const c of [...cs().filter(x => x.overlay), ...cs().filter(x => !x.overlay)]) {
    if (!c.cell || !c.deployed) continue
    if (c.section) { drawSection(c, px); continue }
    const p = G.parseKey(c.cell), dead = c.statuses.includes('destroyed'), size = c.stats.size ?? 1
    const zone = c.overlay ? (view.templates ?? []).find(t => t.itemId === c.id)?.cells.map(k => G.parseKey(k)).filter(Boolean) : null
    // huella por SIZE (p. 59): 1 hex, triángulo de 3, 7, 12, 19…; SIZE ½ y pilotos, más chicos dentro de su hex
    const fp = zone?.length ? zone : G.footprint(g, p.c, p.r, size), cens = fp.map(x => G.cellCenter(g, x.c, x.r))
    const ctr = { x: cens.reduce((a, b) => a + b.x, 0) / cens.length, y: cens.reduce((a, b) => a + b.y, 0) / cens.length }
    // INVISIBLE: el token se sigue viendo (todos lo ven), a media opacidad; la regla (50 % de fallar, p. 77) la aplica el motor
    ctx.globalAlpha = c.statuses.includes('invisible') ? 0.5 : zone?.length ? 0.8 : 1
    const small = c.kind === 'pilot' ? 0.55 : size < 1 && !zone?.length ? 0.7 : 1
    const rad = (Math.max(0, ...cens.map(q => Math.hypot(q.x - ctr.x, q.y - ctr.y))) + g.cellSize * 0.48) * small
    const col = c.side === 'player' ? (c.kind === 'pc' ? '#4f8fe0' : '#3fb26b') : '#e0524a'
    const shape = () => { ctx.beginPath(); for (const x of fp) { const pts = G.cellPolygon(g, x.c, x.r).map(q => ({ x: ctr.x + (q.x - ctr.x) * small, y: ctr.y + (q.y - ctr.y) * small })); ctx.moveTo(pts[0].x, pts[0].y); for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y); ctx.closePath() } }
    const img = dead ? null : c.kind === 'pc' ? (customArt(c.ref?.pilotId, `mech:${c.ref?.mechId}`) ?? (c.art ? frameImg(`${c.ref?.frameId}__${c.art}`) : null) ?? frameImg(c.ref?.frameId)) : c.kind === 'npc' ? npcArt(c) : c.kind === 'pilot' ? pilotArt(c) : c.kind === 'drone' || c.kind === 'object' ? depArt(c) : null
    if (c.kind === 'pilot') { ctx.beginPath(); ctx.arc(ctr.x, ctr.y, rad * 0.8, 0, Math.PI * 2) } else shape()
    ctx.fillStyle = dead ? '#2a2d33' : hexA(col, img ? 0.45 : 0.85); ctx.fill()
    if (img) { ctx.save(); if (c.kind === 'pilot') { ctx.beginPath(); ctx.arc(ctr.x, ctr.y, rad * 0.8, 0, Math.PI * 2) } else shape(); ctx.clip()
      if (c.rotation) { ctx.translate(ctr.x, ctr.y); ctx.rotate(c.rotation * Math.PI / 180); ctx.translate(-ctr.x, -ctr.y) } // gira solo el arte; huella, nombre y barras quedan derechos
      if (c.kind === 'pc' || c.kind === 'npc' ? false : true) { const sz = rad * 2; ctx.drawImage(img, ctr.x - sz / 2, ctr.y - sz / 2, sz, sz) }
      else { // caja de la huella; el arte de PJ ya viene con la forma, el de NPC se encaja sin deformar
        const all = fp.flatMap(x => G.cellPolygon(g, x.c, x.r)).map(q => ({ x: ctr.x + (q.x - ctr.x) * small, y: ctr.y + (q.y - ctr.y) * small }))
        const x0 = Math.min(...all.map(q => q.x)), x1 = Math.max(...all.map(q => q.x)), y0 = Math.min(...all.map(q => q.y)), y1 = Math.max(...all.map(q => q.y))
        if (c.kind === 'pc' && !img._custom) ctx.drawImage(img, x0, y0, x1 - x0, y1 - y0)
        else { const k = Math.min((x1 - x0) / img.naturalWidth, (y1 - y0) / img.naturalHeight), w = img.naturalWidth * k, hh = img.naturalHeight * k; ctx.drawImage(img, (x0 + x1 - w) / 2, (y0 + y1 - hh) / 2, w, hh) }
      }
      ctx.restore() }
    if (c.kind === 'pilot') { ctx.beginPath(); ctx.arc(ctr.x, ctr.y, rad * 0.8, 0, Math.PI * 2) } else shape()
    // ULTRA / ELITE: marco grueso recortado a la huella, para que no lo tape el token vecino
    const rank = dead ? null : rankColor(c)
    if (rank) { ctx.save(); ctx.clip() }
    ctx.lineWidth = rank ? Math.max(7 * px, g.cellSize * 0.12) : 1.5 * px; ctx.strokeStyle = rank ?? hexA(col, 0.9)
    if (c.statuses.includes('hidden')) ctx.setLineDash([5 * px, 4 * px])
    ctx.stroke(); ctx.setLineDash([])
    if (rank) ctx.restore()
    // bando con forma además de color (daltonismo): ▲ hostil, ◆ aliado NPC; los PJ no llevan marca
    if (!dead && g.cellSize * viewState.zoom > 22 && (c.side === 'hostile' || (c.side === 'player' && c.kind === 'npc'))) {
      const bx = ctr.x - rad * 0.78, by = ctr.y + rad * 0.62, r2 = Math.max(3.5 * px, rad * 0.16)
      ctx.beginPath()
      if (c.side === 'hostile') { ctx.moveTo(bx, by - r2); ctx.lineTo(bx + r2, by + r2 * 0.8); ctx.lineTo(bx - r2, by + r2 * 0.8) }
      else { ctx.moveTo(bx, by - r2); ctx.lineTo(bx + r2, by); ctx.lineTo(bx, by + r2); ctx.lineTo(bx - r2, by) }
      ctx.closePath(); ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = 1 * px; ctx.strokeStyle = '#0a0c0f'; ctx.stroke()
    }
    if (c.id === selectedId) brackets(ctr, rad + 4 * px, '#2ec4d6', px)
    if (turn()?.actorId === c.id) brackets(ctr, rad + 9 * px, '#f0f2f5', px, true)
    // NPC: nombre de la clase; PJ sin arte: nombre del frame; resto: iniciales
    if (c.kind === 'npc' && img && g.cellSize * viewState.zoom > 26) { // con arte: el nombre en una placa arriba, para distinguir varios de la misma clase
      const nm = (c.name || '?').toUpperCase(); ctx.font = `700 ${9 * px}px ${MONO}`; const w = ctx.measureText(nm).width + 8 * px, y = ctr.y - rad - 9 * px
      ctx.fillStyle = '#0a0c0fdd'; ctx.fillRect(ctr.x - w / 2, y - 6 * px, w, 12 * px); ctx.fillStyle = col; ctx.fillRect(ctr.x - w / 2, y - 6 * px, 2 * px, 12 * px); ctx.fillStyle = '#e8ecf0'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(nm, ctr.x, y + px)
    }
    const label = c.kind === 'npc' ? (img ? '' : c.name || '?') : c.kind === 'pc' && !img ? (c.label?.split(' · ').pop() || initials(c.name)) : img ? '' : c.kind === 'pilot' ? 'P' : initials(c.name)
    if (label) { ctx.fillStyle = dead ? '#9097a0' : '#fff'; let fs = Math.max(8, rad * 0.42); ctx.font = `700 ${fs}px "Barlow Condensed", Bahnschrift, sans-serif`; while (fs > 7 && ctx.measureText(label).width > rad * 1.7) { fs -= 1; ctx.font = `700 ${fs}px "Barlow Condensed", Bahnschrift, sans-serif` } ctx.fillText(label, ctr.x, ctr.y + px) }
    if (c.flying || c.altitude) { ctx.fillStyle = '#111d'; ctx.fillRect(ctr.x - rad * 0.95, ctr.y - rad * 0.95, 26 * px, 14 * px); ctx.fillStyle = '#7fd4ff'; ctx.font = `700 ${10 * px}px "Barlow Condensed", Bahnschrift, sans-serif`; ctx.fillText(`↑${c.altitude ?? 0}`, ctr.x - rad * 0.95 + 13 * px, ctr.y - rad * 0.95 + 7 * px) }
    if (c.jockeyOn) { ctx.fillStyle = '#f2a516'; ctx.font = `700 ${11 * px}px "Barlow Condensed", Bahnschrift, sans-serif`; ctx.fillText('J', ctr.x + rad * 0.75, ctr.y + rad * 0.6) }
    if (dead) { ctx.strokeStyle = '#e0524a'; ctx.lineWidth = 3 * px; ctx.beginPath(); ctx.moveTo(ctr.x - rad * 0.6, ctr.y - rad * 0.6); ctx.lineTo(ctr.x + rad * 0.6, ctr.y + rad * 0.6); ctx.moveTo(ctr.x + rad * 0.6, ctr.y - rad * 0.6); ctx.lineTo(ctr.x - rad * 0.6, ctr.y + rad * 0.6); ctx.stroke() }
    if (!dead) tokenBars(c, ctr, rad, px)
    if (c.conditions.length || c.statuses.some(s => s !== 'destroyed')) { const n = c.conditions.length + c.statuses.filter(s => s !== 'destroyed').length; ctx.fillStyle = '#f08a24'; ctx.beginPath(); ctx.moveTo(ctr.x + rad * 0.72, ctr.y - rad * 0.95); ctx.lineTo(ctr.x + rad * 0.72 + 14 * px, ctr.y - rad * 0.95); ctx.lineTo(ctr.x + rad * 0.72 + 14 * px, ctr.y - rad * 0.95 + 10 * px); ctx.lineTo(ctr.x + rad * 0.72 + 4 * px, ctr.y - rad * 0.95 + 10 * px); ctx.closePath(); ctx.fill(); ctx.fillStyle = '#111'; ctx.font = `700 ${8 * px}px ${MONO}`; ctx.fillText(String(n), ctr.x + rad * 0.72 + 8 * px, ctr.y - rad * 0.95 + 5.5 * px) }
    ctx.globalAlpha = 1
    // marcadores de objetivo
    const ti = targetInfo?.get(c.id)
    if ((mode?.kind === 'target' || mode?.forced) && ti) { ctx.beginPath(); ctx.arc(ctr.x, ctr.y, rad + 8 * px, 0, Math.PI * 2); ctx.strokeStyle = !ti.los ? '#e5484d' : !ti.inRange ? '#6b7380' : ti.cover === 'hard' ? '#f08a24' : ti.cover === 'soft' ? '#e8c547' : '#46c17a'; ctx.lineWidth = 1.5 * px; ctx.setLineDash([4 * px, 3 * px]); ctx.stroke(); ctx.setLineDash([]) }
    const targeted = Object.values(ab?.targets ?? {}).some(L => L.includes(c.id)) || (tb?.options ?? []).some(o => o.target === c.id) || marked.includes(c.id)
    if (targeted) { brackets(ctr, rad + 12 * px, '#e5484d', px); reticle(ctr, rad, px) }
    else if (markedByOthers(c).length) { ctx.setLineDash([5 * px, 4 * px]); brackets(ctr, rad + 12 * px, '#2ec4d6', px); ctx.setLineDash([]) }
  }
  if (ruler) drawRuler(px)
  drawPings(px)
  hud()
}
/** Sección destructible: contorno sobre sus hexes, nombre y HP. */
function drawSection(c, px) {
  const g = map.grid, cells = c.section.cells, R = { edges: outlineEdges(cells) }
  for (const k of cells) { const p = G.parseKey(k); poly(p.c, p.r); ctx.fillStyle = '#f2a51622'; ctx.fill() }
  ctx.beginPath(); for (const [a, b] of R.edges) { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y) }
  ctx.strokeStyle = c.id === selectedId ? '#2ec4d6' : '#f2a516'; ctx.lineWidth = 2.5 * px; ctx.setLineDash([7 * px, 4 * px]); ctx.stroke(); ctx.setLineDash([])
  const an = anchorCell(cells), txt = `${c.name.toUpperCase()} · ${c.hp ?? '?'}/${c.stats.hp ?? '?'} HP`
  ctx.font = `700 ${9 * px}px ${MONO}`; const w = ctx.measureText(txt).width + 10 * px
  ctx.fillStyle = '#0a0c0fe6'; ctx.fillRect(an.x - w / 2, an.y - 7 * px, w, 14 * px); ctx.fillStyle = '#f2a516'; ctx.fillRect(an.x - w / 2, an.y - 7 * px, 2 * px, 14 * px)
  const pct = c.stats.hp ? Math.max(0, c.hp) / c.stats.hp : 0; ctx.fillStyle = '#46c17a'; ctx.fillRect(an.x - w / 2, an.y + 5 * px, w * pct, 2 * px)
  ctx.fillStyle = '#e8ecf0'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(txt, an.x, an.y)
  const ti = targetInfo?.get(c.id), targeted = Object.values(ab?.targets ?? {}).some(L => L.includes(c.id)) || marked.includes(c.id)
  if (((mode?.kind === 'target' || mode?.forced) && ti) || targeted) { const r = g.cellSize * 0.6; if (targeted) reticle(an, r, px); else brackets(an, r, !ti.los ? '#e5484d' : !ti.inRange ? '#6b7380' : '#46c17a', px) }
}
let regionCache = null
/** Agrupa las celdas de terreno y zonas en piezas contiguas (estructuras por altura, cada marca, cada desnivel, cada zona). */
function buildRegions() {
  const g = map.grid, groups = new Map()
  const add = (key, k, meta) => { if (!groups.has(key)) groups.set(key, { ...meta, set: new Set() }); groups.get(key).set.add(k) }
  const markDef = (id) => profile.marks.find(m => m.id === id)
  const breachOf = (k) => (view.breaches ?? []).find(b => b.cells.includes(k))
  for (const b of view.breaches ?? []) if (b.height) for (const k of b.cells) add('b:' + b.id, k, { kind: 'mark', color: '#f2a516', fill: 0.3, dash: true, name: `${b.name} · hueco H${b.height}`, short: `H${b.height}` })
  for (const [k, t] of Object.entries(map.terrain ?? {})) {
    if (t.structure && breachOf(k)?.height === null) continue // la sección destruida se llevó la estructura
    if (t.structure) add('s:' + t.structure, k, { kind: 'structure', color: '#e5484d', fill: 0.42 })  // cada altura es su propio bloque, con su contorno
    for (const id of t.marks ?? []) { const d = markDef(id); if (d) add('m:' + id, k, { kind: 'mark', color: d.color, fill: 0.22, dash: id === 'soft_cover', name: d.name ?? d.short, short: d.short }) }
    if (t.elevation) add('e:' + t.elevation, k, { kind: 'elev', color: '#9aa3ad', fill: 0.12, dash: true, name: `H${t.elevation}`, short: `H${t.elevation}` })
  }
  for (const z of map.zones ?? []) if (!z.gmOnly || gm()) for (const k of z.cells) add('z:' + z.id, k, { kind: 'zone', color: z.color, fill: 0.16, name: z.label || z.type?.toUpperCase(), short: z.label || z.type?.toUpperCase() })
  const out = []
  for (const grp of groups.values()) {
    const left = new Set(grp.set)
    while (left.size) {
      const first = left.values().next().value, comp = [first], stack = [first]; left.delete(first)
      while (stack.length) { const p = G.parseKey(stack.pop()); for (const n of G.neighbors(g, p.c, p.r)) { const k = G.cellKey(n.c, n.r); if (left.has(k)) { left.delete(k); comp.push(k); stack.push(k) } } }
      let label = grp.name
      if (grp.kind === 'structure') label = String(map.terrain[comp[0]].structure)
      out.push({ ...grp, set: undefined, cells: comp, edges: outlineEdges(comp), label, anchor: anchorCell(comp) })
    }
  }
  const order = { zone: 0, elev: 1, mark: 2, structure: 3 }
  return out.sort((a, b) => order[a.kind] - order[b.kind])
}
/** Bordes exteriores de un conjunto de celdas: los lados que no comparte con otra celda del conjunto. */
function outlineEdges(cells) {
  const g = map.grid, seen = new Map(), key = (a, b) => { const p = `${Math.round(a.x * 4)},${Math.round(a.y * 4)}`, q = `${Math.round(b.x * 4)},${Math.round(b.y * 4)}`; return p < q ? p + '|' + q : q + '|' + p }
  for (const k of cells) { const c = G.parseKey(k), pts = G.cellPolygon(g, c.c, c.r)
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length], kk = key(a, b); seen.set(kk, seen.has(kk) ? null : [a, b]) } }
  return [...seen.values()].filter(Boolean)
}
/** Celda de la pieza más cercana a su centro: ahí va la única etiqueta. */
function anchorCell(cells) {
  const cen = cells.map(k => { const p = G.parseKey(k); return G.cellCenter(map.grid, p.c, p.r) })
  const mx = cen.reduce((a, b) => a + b.x, 0) / cen.length, my = cen.reduce((a, b) => a + b.y, 0) / cen.length
  let best = 0; cen.forEach((c, i) => { if (Math.hypot(c.x - mx, c.y - my) < Math.hypot(cen[best].x - mx, cen[best].y - my)) best = i })
  return { x: cells.length > 2 ? mx : cen[best].x, y: cells.length > 2 ? my : cen[best].y, inside: cen[best] }
}
function regionLabel(R, px) {
  const g = map.grid, a = R.kind === 'structure' ? R.anchor.inside : R.anchor
  if (R.kind === 'structure') { // altura en una placa, como en los mapas de batalla
    const sz = Math.max(12 * px, g.cellSize * 0.34); ctx.fillStyle = '#0a0c0fdd'; ctx.fillRect(a.x - sz * 0.6, a.y - sz * 0.6, sz * 1.2, sz * 1.2); ctx.strokeStyle = '#e5484d'; ctx.lineWidth = 1.5 * px; ctx.strokeRect(a.x - sz * 0.6, a.y - sz * 0.6, sz * 1.2, sz * 1.2)
    ctx.fillStyle = '#f0f2f5'; ctx.font = `700 ${sz * 0.8}px ${MONO}`; ctx.fillText(R.label, a.x, a.y + px); return }
  const big = R.cells.length >= 4 && g.cellSize * viewState.zoom > 34
  const text = tg(big ? R.name : R.short ?? R.name ?? '').toUpperCase(); if (!text) return
  const fs = R.kind === 'zone' ? Math.max(11 * px, g.cellSize * 0.3) : Math.max(9 * px, g.cellSize * 0.22)
  ctx.font = `700 ${fs}px "Barlow Condensed", Bahnschrift, "Roboto Condensed", sans-serif`
  const w = ctx.measureText(text).width + fs * 0.8, hh = fs * 1.4
  ctx.fillStyle = '#0a0c0fcc'; ctx.fillRect(a.x - w / 2, a.y - hh / 2, w, hh); ctx.strokeStyle = hexA(R.color, 0.9); ctx.lineWidth = px; ctx.strokeRect(a.x - w / 2, a.y - hh / 2, w, hh)
  ctx.fillStyle = R.kind === 'zone' ? hexA(R.color, 1) : '#e8ecf0'; ctx.fillText(text, a.x, a.y + px)
}
const MONO = '"Cascadia Mono", Consolas, "JetBrains Mono", "SFMono-Regular", monospace'
function cellsFill(cells, color, a, sa, px) { for (const k of cells) { const p = G.parseKey(k); if (!p) continue; poly(p.c, p.r); ctx.fillStyle = hexA(color, a); ctx.fill(); ctx.strokeStyle = hexA(color, sa * 0.6); ctx.lineWidth = px; ctx.stroke() } }
/** Corchetes de esquina alrededor de un token (selección, turno, objetivo). */
function brackets(ctr, r, color, px, thin) {
  const L = Math.max(6 * px, r * 0.32); ctx.strokeStyle = color; ctx.lineWidth = (thin ? 1.5 : 2.5) * px; ctx.beginPath()
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const x = ctr.x + sx * r, y = ctr.y + sy * r; ctx.moveTo(x, y - sy * L); ctx.lineTo(x, y); ctx.lineTo(x - sx * L, y) }
  ctx.stroke()
}
function reticle(ctr, r, px) { ctx.strokeStyle = '#e5484dcc'; ctx.lineWidth = px; ctx.beginPath(); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(ctr.x + dx * (r + 14 * px), ctr.y + dy * (r + 14 * px)); ctx.lineTo(ctr.x + dx * (r + 4 * px), ctr.y + dy * (r + 4 * px)) } ctx.stroke() }
/** Lecturas bajo el token: HP, HEAT y contadores de STRUCTURE / STRESS (tamaño fijo en pantalla). */
function tokenBars(c, ctr, rad, px) {
  const bw = Math.max(46 * px, rad * 1.7), x0 = ctr.x - bw / 2; let y = ctr.y + rad + 4 * px
  const bar2 = (frac, color, text) => {
    ctx.fillStyle = '#0a0c0fe6'; ctx.fillRect(x0 - px, y - px, bw + 2 * px, 9 * px)
    ctx.fillStyle = color; ctx.fillRect(x0, y, bw * Math.max(0, Math.min(1, frac)), 7 * px)
    if (text) { ctx.fillStyle = '#f0f2f5'; ctx.font = `600 ${7 * px}px ${MONO}`; ctx.textAlign = 'center'; ctx.fillText(text, ctr.x, y + 3.8 * px) }
    y += 9 * px
  }
  if (c.hp === null) { const f = { healthy: 1, damaged: 0.55, critical: 0.2 }[c.health] ?? 0; bar2(f, f > 0.6 ? '#2f9e62' : f > 0.3 ? '#c8902c' : '#c33d41', ''); return }
  if (c.stats.hp) bar2(c.hp / c.stats.hp, c.hp / c.stats.hp > 0.5 ? '#2f9e62' : c.hp / c.stats.hp > 0.25 ? '#c8902c' : '#c33d41', `${c.hp}/${c.stats.hp}${c.overshield ? `+${c.overshield}` : ''}`)
  if (c.stats.heatcap) bar2(c.heat / c.stats.heatcap, c.heat >= c.stats.heatcap / 2 ? '#e5484d' : '#d8731f', `H ${c.heat}/${c.stats.heatcap}`)
  // contadores: STRUCTURE (claro) y STRESS (naranja)
  const pip = (n, max, color, label) => {
    if (!max || max <= 1 && c.kind !== 'pc') return
    const w = 6 * px, gap = 2 * px, total = 12 * px + max * (w + gap)
    let x = ctr.x - total / 2
    ctx.fillStyle = '#0a0c0fe6'; ctx.fillRect(x - px, y - px, total + 2 * px, 8 * px)
    ctx.fillStyle = color; ctx.font = `700 ${6.5 * px}px ${MONO}`; ctx.textAlign = 'left'; ctx.fillText(label, x + px, y + 3 * px); x += 12 * px
    for (let i = 0; i < max; i++) { ctx.fillStyle = i < n ? color : '#2a3038'; ctx.fillRect(x, y, w, 6 * px); x += w + gap }
    ctx.textAlign = 'center'; y += 8 * px
  }
  pip(c.structure, c.stats.structure, '#d8dde3', 'S'); if (c.stats.heatcap) pip(c.stress, c.stats.stress, '#f08a24', 'R')
}
function dragGhost(px) {
  const c = byId(tokDrag.id); if (!c?.cell) return
  const k = G.cellKey(hover.c, hover.r), from = G.parseKey(c.cell)
  let path = [c.cell, k], cost = null, ok = true
  if (tokDrag.kind === 'move') {
    const node = reach?.cells.find(x => x.cell === k); ok = !!node; cost = node?.cost ?? null
    if (node) { const prev = new Map([...reach.cells, ...(reach.via ?? [])].map(x => [x.cell, x.prev])); path = [k]; let cur = k; for (let i = 0; i < 99 && prev.get(cur); i++) { cur = prev.get(cur); path.unshift(cur) } }
  }
  const pts = path.map(x => { const p = G.parseKey(x); return G.cellCenter(map.grid, p.c, p.r) })
  ctx.strokeStyle = ok ? '#2ec4d6' : '#e5484d'; ctx.lineWidth = 3 * px; ctx.setLineDash([8 * px, 5 * px]); ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.stroke(); ctx.setLineDash([])
  poly(hover.c, hover.r); ctx.fillStyle = ok ? '#2ec4d640' : '#e5484d40'; ctx.fill()
  const end = pts[pts.length - 1]; label(end.x, end.y - map.grid.cellSize * 0.55, ok ? (cost !== null ? `${cost} MOV` : `${G.distance(map.grid, from, hover)} HEX`) : tg('NO LLEGA'), ok ? '#2ec4d6' : '#e5484d', px)
}
function label(x, y, text, color, px) {
  ctx.font = `700 ${11 * px}px ${MONO}`; const w = ctx.measureText(text).width + 10 * px, hgt = 16 * px
  ctx.fillStyle = '#0a0c0fee'; ctx.beginPath(); ctx.moveTo(x - w / 2, y - hgt / 2); ctx.lineTo(x + w / 2 - 4 * px, y - hgt / 2); ctx.lineTo(x + w / 2, y - hgt / 2 + 4 * px); ctx.lineTo(x + w / 2, y + hgt / 2); ctx.lineTo(x - w / 2, y + hgt / 2); ctx.closePath(); ctx.fill()
  ctx.strokeStyle = color; ctx.lineWidth = px; ctx.stroke(); ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x, y + px)
}
function drawRuler(px) {
  const pts = [...ruler.points, ...(ruler.live && hover && !ruler.done ? [hover] : [])]
  if (!pts.length) return
  const cen = pts.map(p => G.cellCenter(map.grid, p.c, p.r))
  ctx.strokeStyle = '#2ec4d6'; ctx.lineWidth = 2.5 * px; ctx.beginPath(); cen.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.stroke()
  for (const p of pts) { poly(p.c, p.r); ctx.strokeStyle = '#2ec4d6aa'; ctx.lineWidth = 1.5 * px; ctx.stroke() }
  let total = 0
  for (let i = 1; i < pts.length; i++) {
    const d = G.distance(map.grid, pts[i - 1], pts[i]); total += d
    const mx = (cen[i - 1].x + cen[i].x) / 2, my = (cen[i - 1].y + cen[i].y) / 2
    if (pts.length > 2) label(mx, my, String(d), '#7fdbe6', px)
  }
  const e = cen[cen.length - 1]; if (pts.length > 1) label(e.x, e.y - map.grid.cellSize * 0.6, `${total} HEX`, '#2ec4d6', px)
}
/** Señales breves en el mapa (mantener el clic en una casilla): las ve toda la mesa y se borran solas. */
const PING_MS = 3000
let pings = []
const stillMotion = matchMedia('(prefers-reduced-motion: reduce)')
function addPing(p) { pings = [...pings.filter(x => x.userId !== p.userId), { ...p, at: performance.now() }]; draw() }
function drawPings(px) {
  const now = performance.now(); pings = pings.filter(p => now - p.at < PING_MS)
  for (const p of pings) {
    const cell = G.parseKey(p.cell); if (!cell) continue
    const ctr = G.cellCenter(map.grid, cell.c, cell.r), t = now - p.at, color = p.gm ? '#f2a516' : '#2ec4d6', R = Math.max(map.grid.cellSize * 0.5, 16 * px)
    ctx.save(); ctx.globalAlpha = Math.min(1, (PING_MS - t) / 500)
    poly(cell.c, cell.r); ctx.fillStyle = hexA(color, 0.3); ctx.fill(); ctx.strokeStyle = color; ctx.lineWidth = 3 * px; ctx.stroke()
    const alpha = ctx.globalAlpha
    for (const off of stillMotion.matches ? [] : [0, 0.5]) { const f = (t / 1000 + off) % 1; ctx.globalAlpha = alpha * (1 - f); ctx.beginPath(); ctx.arc(ctr.x, ctr.y, R * (0.6 + f * 1.8), 0, Math.PI * 2); ctx.stroke() }
    ctx.globalAlpha = alpha; label(ctr.x, ctr.y - R - 14 * px, p.name, color, px)
    ctx.restore()
  }
  if (pings.length) draw()
}
const initials = (n) => { const w = n.split(/\s+/).filter(Boolean); return (w.length > 1 ? w.map(x => x[0]).join('') : (w[0] ?? '?').slice(0, 2)).slice(0, 3).toUpperCase() }
function hud() {
  const parts = []
  if (hover) {
    const k = G.cellKey(hover.c, hover.r), t = map.terrain?.[k], here = cs().find(c => c.cell === k)
    parts.push(`[${k}]`)
    if (t?.elevation) parts.push(`H${t.elevation}`); if (t?.structure) parts.push(`■${t.structure}`)
    for (const m of t?.marks ?? []) parts.push(profile.marks.find(x => x.id === m)?.name ?? m)
    if (here) parts.push(here.name)
    const om = here && markedByOthers(here); if (om?.length) parts.push(tg(`marcado por ${om.map(m => m.name).join(', ')}`))
    const s = sel(); if (s?.cell && G.parseKey(s.cell)) parts.push(`${G.distance(map.grid, G.parseKey(s.cell), hover)} hex desde ${s.name}`)
    const ti = here && targetInfo?.get(here.id); if (ti) parts.push(`${ti.los ? 'con línea de visión' : 'SIN línea de visión'}${ti.cover !== 'none' ? ` · cobertura ${ti.cover === 'hard' ? 'dura' : 'blanda'}` : ''}${ti.inRange ? '' : ' · fuera de alcance'}`)
    const rc = mode?.kind === 'move' && reach?.cells.find(x => x.cell === k); if (rc) parts.push(`costo ${rc.cost}${rc.stop ? ' · queda en enfrentamiento' : ''}`)
  }
  $('#hud').replaceChildren(...parts.map((x, i) => h('span', { class: i ? '' : 'hud-k' }, x)))
}

// interacción con el mapa
let drag = null
const canDrag = (c) => !!c && !c.section && controls(c) && c.deployed && !!map && (view.phase === 'setup' || (gm() && !myTurn(c)) || (myTurn(c) && view.phase === 'active' && (!mode || mode.kind === 'move')))
/** Mantener el clic quieto en una casilla la señala a toda la mesa. En táctil espera más: en un token, el toque largo abre su menú. */
let hold = null, pinged = false
function cancelHold() { if (hold) clearTimeout(hold.timer); hold = null }
function startHold(ev, cell) {
  cancelHold(); pinged = false; if (!cell) return
  hold = { x: ev.clientX, y: ev.clientY, timer: setTimeout(() => {
    hold = null; pinged = true
    api(`/api/combats/${combatId}/ping`, { method: 'POST', body: { cell: G.cellKey(cell.c, cell.r) } }).catch(e => toast(e.message, true))
  }, ev.pointerType === 'touch' ? 700 : 500) }
}
attachPinch(canvas, viewState, { onStart: () => { cancelHold(); drag = null; tokDrag = null; canvas.classList.remove('grabbing') }, onChange: draw })
canvas.addEventListener('pointerdown', (ev) => {
  if (ev.button === 2 && tool === 'ruler' && ruler && !ruler.done) { ruler.done = true; draw(); return }
  if (ev.button === 1 || ev.button === 2 || ev.shiftKey) { drag = { x: ev.clientX, y: ev.clientY, vx: viewState.x, vy: viewState.y, moved: false }; canvas.setPointerCapture(ev.pointerId); return }
  const cell = cellFromEvent(ev); startHold(ev, cell)
  const tok = cell && tool === 'select' && (!mode || mode.kind === 'move') ? tokenAt(G.cellKey(cell.c, cell.r)) : null
  if (tok && canDrag(tok)) {
    tokDrag = { id: tok.id, x: ev.clientX, y: ev.clientY, moved: false, kind: view.phase === 'active' && myTurn(tok) ? 'move' : 'place' }
    if (tokDrag.kind === 'move') { selectedId = tok.id; loadReach() }
    canvas.setPointerCapture(ev.pointerId); return
  }
  drag = { x: ev.clientX, y: ev.clientY, vx: viewState.x, vy: viewState.y, moved: false, click: true }
  canvas.setPointerCapture(ev.pointerId)
})
canvas.addEventListener('pointermove', (ev) => {
  const c = cellFromEvent(ev); if ((c?.c !== hover?.c) || (c?.r !== hover?.r)) { hover = c; draw() }
  if (hold && Math.abs(ev.clientX - hold.x) + Math.abs(ev.clientY - hold.y) > 4) cancelHold()
  if (tokDrag && !tokDrag.moved && Math.abs(ev.clientX - tokDrag.x) + Math.abs(ev.clientY - tokDrag.y) > 5) { tokDrag.moved = true; canvas.classList.add('grabbing'); draw() }
  if (drag && (Math.abs(ev.clientX - drag.x) + Math.abs(ev.clientY - drag.y) > 4)) { drag.moved = true; viewState.x = drag.vx + ev.clientX - drag.x; viewState.y = drag.vy + ev.clientY - drag.y; draw() }
})
canvas.addEventListener('pointercancel', cancelHold)
canvas.addEventListener('pointerup', async (ev) => {
  cancelHold(); const wasPing = pinged; pinged = false // si señaló, soltar no cuenta como clic
  canvas.classList.remove('grabbing')
  if (tokDrag) {
    const td = tokDrag; tokDrag = null; const cell = cellFromEvent(ev)
    if (!td.moved) { if (!wasPing) select(td.id); return }
    draw(); if (!cell) return
    const k = G.cellKey(cell.c, cell.r), c = byId(td.id); if (!c || k === c.cell) return
    if (td.kind === 'move') {
      if (!reach?.cells.some(x => x.cell === k)) return toast('No llegás a esa casilla', true)
      const r = await act({ type: 'move', id: c.id, to: k, ...(c.flying ? { altitude: Number($('#fly-alt')?.value ?? c.altitude) } : {}) }, { quiet: true }); if (r) { reach = null; draw() }
    } else await act({ type: 'place', id: c.id, cell: k, ...(gm() ? { force: true } : {}) }, { quiet: true })
    return
  }
  const d = drag; drag = null; panMoved = !!d?.moved; if (d?.click && !d.moved && !wasPing) onCell(cellFromEvent(ev))
})
canvas.addEventListener('dblclick', () => { if (tool === 'ruler' && ruler) { ruler.done = true; draw() } })
let panMoved = false
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault()
  if (panMoved || drag?.moved || (tool === 'ruler' && ruler)) return
  const cell = cellFromEvent(e), tok = cell && tokenAt(G.cellKey(cell.c, cell.r))
  if (tok) { cancelHold(); tokenMenu(tok, e.clientX, e.clientY) }
})

// ================================================================ menú contextual y fichas
/** Mismo criterio que el servidor (canViewSheet): el GM ve todo; los jugadores, su bando y los hostiles escaneados. */
const canSheet = (c) => gm() || c.kind === 'pc' || c.side === 'player' || !!c.scanned
/** Se puede girar: lo propio (o todo, si es el GM) que esté en el mapa; las secciones de estructura no. */
const canRotate = (c) => controls(c) && !c.section && !!c.cell && c.deployed && alive(c) && view.phase !== 'ended'
/** Gira el arte un paso: 60°, o 120° en SIZE par, cuya huella es triangular y con 60° el arte se saldría. */
function rotateToken(c, dir) {
  const size = Math.ceil(c.stats.size ?? 1), step = c.kind !== 'pilot' && size % 2 === 0 ? 120 : 60
  return act({ type: 'adjust', id: c.id, patch: { rotation: (c.rotation ?? 0) + dir * step } }, { quiet: true })
}
function closeMenu() { document.querySelector('.ctx-menu')?.remove() }
function tokenMenu(c, x, y) {
  closeMenu()
  const ok = canSheet(c)
  const m = h('div', { class: 'ctx-menu', role: 'menu' },
    h('div', { class: 'ctx-t' }, c.name),
    (() => { const a = turn() && byId(turn().actorId); return a && controls(a) && a.id !== c.id && alive(c) && view.phase === 'active'
      ? h('button', { role: 'menuitem', onclick: () => { closeMenu(); toggleMark(c) } }, marked.includes(c.id) ? 'Quitar marca de objetivo' : 'Marcar como objetivo', h('small', {}, `Para el próximo ataque o tech de ${a.name}`)) : null })(),
    h('button', { role: 'menuitem', disabled: !ok, onclick: () => { closeMenu(); openSheet(`/api/combats/${combatId}/sheet/${c.id}`, { toast }) } }, 'Ver ficha', ok ? null : h('small', {}, 'Requiere SCAN o que el GM lo marque')),
    // el menú queda abierto para girar varios pasos seguidos
    ...(canRotate(c) ? [['Girar a la derecha', 1, 'R'], ['Girar a la izquierda', -1, 'Shift + R']].map(([t, dir, key]) =>
      h('button', { role: 'menuitem', onclick: () => { const now = byId(c.id); if (now) rotateToken(now, dir) } }, t, h('small', {}, key))) : []),
    gm() && c.kind === 'npc' && c.side === 'hostile'
      ? h('button', { role: 'menuitem', onclick: () => { closeMenu(); act({ type: 'scan_mark', id: c.id, scanned: !c.scanned }) } }, c.scanned ? 'Quitar escaneado' : 'Marcar como escaneado', h('small', {}, c.scanned ? 'Los jugadores dejan de ver su ficha' : 'Los jugadores podrán ver su ficha'))
      : null,
    gm() && c.section && alive(c) ? h('button', { role: 'menuitem', onclick: () => { closeMenu(); const v = prompt('Hueco que deja al romperse (altura desde el suelo; 0 = borra la estructura entera)', String(c.section.breach ?? 0)); if (v !== null) act({ type: 'section_set', id: c.id, breach: Number(v) || null }) } }, 'Cambiar el hueco que deja', h('small', {}, c.section.breach ? `Ahora: H${c.section.breach}` : 'Ahora: la borra entera')) : null,
    gm() && c.section ? h('button', { role: 'menuitem', onclick: () => { closeMenu(); act({ type: 'remove', id: c.id }) } }, 'Quitar la sección', h('small', {}, 'Deja de ser un objetivo')) : null)
  document.body.append(m)
  const r = m.getBoundingClientRect()
  m.style.left = Math.min(x, innerWidth - r.width - 6) + 'px'; m.style.top = Math.min(y, innerHeight - r.height - 6) + 'px'
  m.querySelector('button:not(:disabled)')?.focus()
}
window.addEventListener('pointerdown', (e) => { if (!/** @type {any} */ (e.target).closest?.('.ctx-menu')) closeMenu() }, true)
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu() })
window.addEventListener('blur', closeMenu)
canvas.addEventListener('wheel', (ev) => {
  ev.preventDefault(); const r = canvas.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top
  const z = Math.min(6, Math.max(0.05, viewState.zoom * (ev.deltaY < 0 ? 1.12 : 1 / 1.12)))
  viewState.x = mx - (mx - viewState.x) * (z / viewState.zoom); viewState.y = my - (my - viewState.y) * (z / viewState.zoom); viewState.zoom = z; draw()
}, { passive: false })

/** Celdas que ocupa un token: su huella por SIZE (p. 59) o las celdas de la sección de estructura. */
function cellsOf(c) {
  if (!c.cell) return []
  if (c.section) return c.section.cells
  const p = G.parseKey(c.cell); return p && map ? G.footprint(map.grid, p.c, p.r, c.stats.size ?? 1).map(x => G.cellKey(x.c, x.r)) : [c.cell]
}
/** Token en la celda: cualquier hex de su huella es clickeable; prefiere personajes vivos a secciones y restos. */
function tokenAt(k) {
  // desplegables de área: se agarran desde cualquier casilla de su área (si no hay otro token ahí)
  const zoneHas = (c) => c.overlay && (view.templates ?? []).some(t => t.itemId === c.id && t.cells.includes(k))
  const here = cs().filter(c => c.deployed && (cellsOf(c).includes(k) || zoneHas(c)))
  return here.find(c => alive(c) && !c.section && !c.overlay) ?? here.find(alive) ?? here[0] ?? null
}
async function onCell(cell) {
  if (!cell) return
  const k = G.cellKey(cell.c, cell.r), tok = tokenAt(k)
  if (tool === 'ruler') { if (!ruler || ruler.done) ruler = { points: [cell], live: true }; else ruler.points.push(cell); draw(); return }
  if (tool === 'template') {
    if (tpl.pattern === 'Blast' || tpl.pattern === 'Burst') { await act({ type: 'template_add', pattern: tpl.pattern, val: tpl.val, origin: k }, { quiet: true }); tpl.preview = null; tpl.key = ''; renderTools(); return }
    if (!tpl.origin) { tpl.origin = k; tpl.key = ''; renderTools(); draw(); return }
    await act({ type: 'template_add', pattern: tpl.pattern, val: tpl.val, origin: tpl.origin, aim: k }, { quiet: true }); tpl.origin = null; tpl.preview = null; tpl.key = ''; renderTools(); return
  }
  if (mode?.kind === 'charge') { await finishCharge(k); return }
  if (mode?.kind === 'move') {
    const c = sel(); if (!reach?.cells.some(x => x.cell === k)) return toast('No llegás a esa casilla', true)
    const r = await act({ type: 'move', id: c.id, to: k, ...(c.flying ? { altitude: Number($('#fly-alt')?.value ?? c.altitude) } : {}) }, { quiet: true }); if (r) { mode = null; reach = null; renderAll() }
    return
  }
  if (mode?.kind === 'place') { const r = await act({ type: 'place', id: mode.id, cell: k }, { quiet: true }); if (r) cancelMode(); return }
  if (mode?.kind === 'cell') { const then = mode.then; const r = await then(k); if (r) cancelMode(); return }
  if (mode?.kind === 'push') { const r = await act({ type: 'forced_move', id: mode.id, by: mode.by, to: k }); if (r) cancelMode(); return }
  if (mode?.kind === 'section') { const i = mode.cells.indexOf(k); if (i >= 0) mode.cells.splice(i, 1); else mode.cells.push(k); renderModeBar(); draw(); return }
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
  if (/** @type {any} */ (e.target).closest?.('input, textarea, select')) return
  if (e.key === 'Escape') { if (ruler || tpl.origin) { ruler = null; tpl.origin = null; tpl.preview = null; draw() } else cancelMode() }
  if (e.key === '0') fit()
  if (e.ctrlKey || e.metaKey || e.altKey) return
  const k = e.key.toLowerCase()
  if (k === 'v') setTool('select'); if (k === 'm') setTool('ruler'); if (k === 't') setTool('template')
  if (k === 's') toggleShare()
  if (k === 'r') { const c = sel(); if (c && canRotate(c)) rotateToken(c, e.shiftKey ? -1 : 1) }
  if (e.key === '?') showShortcuts()
  if (e.key === '+' || e.key === '=') zoomBy(1.2); if (e.key === '-' || e.key === '_') zoomBy(1 / 1.2)
  if (e.key === '[') togglePanel('tracker'); if (e.key === ']') togglePanel('side')
  const pan = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key]
  if (pan && (e.target === document.body || e.target === canvas)) { e.preventDefault(); viewState.x += pan[0]; viewState.y += pan[1]; draw() }
  if (e.key === 'Delete') clearMarks()
})
new ResizeObserver(resize).observe(stage)


// ================================================================ tour guiado
const COMBAT_TOUR = [
  { sel: '#tools', title: 'Herramientas', text: 'Seleccionar y mover (V), regla (M), plantillas de área (T). Con ? ves todos los atajos de teclado.' },
  { sel: '#tracker', title: 'Orden de turnos', text: 'Lista de combatientes con HP, HEAT, STRUCTURE y STRESS. En tu turno, tocá Empezar turno. Clic derecho (o Marcar objetivo) para elegir a quién atacar.' },
  { sel: '#canvas', title: 'Mapa', text: 'Arrastrá tu token para moverte: se ve el camino, el costo y si no llegás. Rueda o pinza para zoom; Shift + arrastrar para desplazar.' },
  { sel: '#dock', title: 'Acciones', text: 'Movimiento, ataques, tech, activaciones, skills y estados, con la economía del turno. Las reglas las aplica el servidor; los efectos de texto, el GM.' },
  { sel: '#side-tabs', title: 'Ficha, registro y chat', text: 'Ficha del seleccionado, registro de todo lo que pasó (con los dados) y el chat de la mesa. El registro tiene macros: tiradas y chequeos guardados.' },
  { sel: '#mybar', title: 'Vista teléfono', text: 'Arriba, tu mecha; abajo, las secciones. Se activa con 📱.' },
  { sel: 'a.mini-link[href="/compendium.html"]', title: 'Compendio', text: 'Buscá frames, armas, sistemas, NPC y las reglas que cita el motor con su página del manual.' }]
const startTour = () => runTour('combat', COMBAT_TOUR)

// ================================================================ vista teléfono y resumen accesible
let phone = (() => { try { const v = localStorage.getItem('vtt.phone'); return v === null ? matchMedia('(max-width: 700px)').matches : v === '1' } catch { return false } })()
let phoneTab = 'actions'
const PHONE_TABS = [['actions', 'Acciones'], ['targets', 'Turnos'], ['map', 'Mapa'], ['sheet', 'Ficha'], ['chat', 'Chat']]
function setPhone(on) { phone = on; try { localStorage.setItem('vtt.phone', on ? '1' : '0') } catch { /* */ } renderAll(); requestAnimationFrame(resize) }
function setPhoneTab(k) { phoneTab = k; if (k === 'sheet') sideTab = 'sheet'; if (k === 'chat') sideTab = 'chat'; renderAll(); requestAnimationFrame(() => { resize(); if (k === 'map') fit() }) }
/** Mi mecha arriba (HP, HEAT, STRUCTURE, STRESS, turno) y navegación por secciones abajo. */
function renderPhone() {
  document.body.classList.toggle('phone', phone)
  document.body.dataset.pt = phone ? phoneTab : ''
  $('#mybar').hidden = !phone; $('#phone-nav').hidden = !phone
  if (!phone) return
  const mine = cs().filter(c => c.mine && c.kind !== 'pilot' && !c.section)
  const c = (sel()?.mine && sel()) || mine.find(x => turn()?.actorId === x.id) || mine.find(own) || mine[0]
  const t = turn(), myTurnNow = c && t?.actorId === c.id
  const canStart = c && view.phase === 'active' && !t && alive(c) && c.remainingTurns > 0 && c.side === view.nextSide
  $('#mybar').replaceChildren(...(c ? /** @type {any[]} */ ([
    h('div', { class: 'my-h' }, h('strong', {}, c.name), h('span', { class: 'muted small' }, myTurnNow ? 'tu turno' : view.phase === 'active' ? (t ? `turno de ${byId(t.actorId)?.name ?? 'hostil'}` : `eligen: ${view.nextSide === 'player' ? 'jugadores' : 'hostiles'}`) : view.phase === 'setup' ? 'preparación' : 'terminado'),
      canStart ? h('button', { class: 'primary mini', onclick: () => act({ type: 'start_turn', id: c.id }) }, 'Empezar turno') : null,
      myTurnNow ? h('button', { class: 'mini', onclick: () => act({ type: 'end_turn' }) }, 'Terminar turno') : null),
    c.hp === null ? null : h('div', { class: 'tbars' }, bar(c.hp, c.stats.hp, 'hp', 'HP'), c.stats.heatcap ? bar(c.heat, c.stats.heatcap, 'heat' + (c.dangerZone ? ' dz' : ''), 'HEAT') : null,
      h('div', { class: 'pp' }, pips(c.structure, c.stats.structure, 'st'), c.stats.heatcap ? pips(c.stress, c.stats.stress, 'ss') : null)),
    h('div', { class: 'chips' }, ...chips(c)), macrosNode()]).filter(Boolean) : [h('p', { class: 'muted small' }, gm() ? 'Vista teléfono: elegí un combatiente en Turnos.' : 'No controlás ningún mecha en este combate.')]),
    ...($('#pending').childElementCount && phoneTab !== 'actions' ? [h('button', { class: 'primary', onclick: () => setPhoneTab('actions') }, '⚠ Hay una reacción pendiente: ver')] : []),
    h('button', { class: 'mini phone-off', onclick: () => setPhone(false), title: 'Volver a la vista completa' }, 'Vista completa'))
  $('#phone-nav').replaceChildren(...PHONE_TABS.map(([k, l]) => h('button', { 'aria-current': String(k === phoneTab), onclick: () => setPhoneTab(k) }, l + (k === 'chat' && chatUnread ? ` (${chatUnread})` : ''))))
}
/** Resumen en texto del tablero para lectores de pantalla (se anuncia al cambiar). */
let lastSummary = ''
function mapSummary() {
  const t = turn(), actor = t && byId(t.actorId), s = sel()
  const vis = cs().filter(c => !c.section && c.deployed)
  const txt = [view.phase === 'active' ? `Ronda ${view.round}.` : view.phase === 'setup' ? 'Preparación.' : 'Combate terminado.',
    actor ? `Turno de ${actor.name}.` : '', `${vis.filter(c => c.side === 'player').length} del bando de los jugadores y ${vis.filter(c => c.side !== 'player').length} hostiles a la vista.`,
    s ? `Seleccionado: ${s.name}${s.hp !== null ? `, ${s.hp} de ${s.stats.hp} HP` : ''}.` : ''].filter(Boolean).join(' ')
  if (txt !== lastSummary) { lastSummary = txt; $('#map-summary').textContent = txt }
  canvas.setAttribute('aria-label', 'Mapa de combate. ' + txt + ' La lista de turnos tiene la misma información y se maneja con teclado.')
}

// ================================================================ arranque
$('#btn-start').onclick = () => act({ type: 'start' })
$('#btn-end').onclick = () => { if (confirm('¿Terminar el combate?')) act({ type: 'end' }) }
$('#btn-undo').onclick = async () => { try { apply(await api(`/api/combats/${combatId}/undo`, { method: 'POST' })); toast('Se deshizo la última acción') } catch (e) { toast(e.message, true) } }

try {
  user = await requireUser()
  if (!combatId) throw new Error('Falta el combate')
  await load()
  const nav = document.querySelector('.nav')
  nav.prepend(h('a', { href: `/play.html?campaign=${encodeURIComponent(rec?.campaignId ?? '')}`, class: 'back' }, '← Jugar'))
  nav.append(h('button', { class: 'mini', title: 'Vista para teléfono: mi mecha, acciones y secciones', onclick: () => setPhone(!phone) }, '📱'))
  if (campaignVoice) nav.append(h('a', { href: campaignVoice, target: '_blank', rel: 'noopener noreferrer', class: 'voice-link', title: 'Canal de voz de la mesa' }, '🎧 Voz'))
  mountUserBadge(user)
  resize(); fit(); connect()
  if (rec) connectCampaign(rec.campaignId, {
    chat: (m) => { if (chatCtl) chatCtl.push(m); if ((sideTab !== 'chat' || !(panels.side || phone)) && m.userId !== user.id) { chatUnread++; renderSide() } },
    handout: (x) => showEntry(x.id, { by: x.by })
  })
  document.fonts?.ready.then(() => draw())  // el canvas redibuja cuando llega la tipografía propia
  if (!tourSeen('combat') && !/[?&]notour/.test(location.search)) setTimeout(startTour, 600)
  ;/** @type {any} */ (window).__startTour = startTour
} catch (e) {
  document.querySelector('.combat-layout').replaceChildren(h('main', { class: 'narrow' }, h('p', { class: 'form-err' }, e.message), h('a', { href: '/home.html' }, 'Volver al inicio')))
}
// Ayuda para pruebas automatizadas: centro de una celda en coordenadas de pantalla.
;/** @type {any} */ (window).__combatVersion = () => rec?.version ?? 0
;/** @type {any} */ (window).__cellToScreen = (c, r) => { const p = G.cellCenter(map.grid, c, r), b = canvas.getBoundingClientRect(); return { x: b.left + viewState.x + p.x * viewState.zoom, y: b.top + viewState.y + p.y * viewState.zoom } }
