/** Motor de combate de Lancer — parte `h-admin` (separado de engine.ts; ver engine.ts para la API). */
import { resumeInterrupted } from './talents'
import type { CombatContext, CombatViewer } from '@vtt/core'
import { d3, die, parseDice, rollAccuracy, rollCheck, rollDamage, type Rng } from '../dice'
import { buildDeployed, buildSection, tagOf } from '../build'
import { automationFor } from '../automations'
import { Tactical, alive, cellOf, parse, type Cover } from '../geo'
import { CONDITIONS, STATUSES, type Combatant, type CombatState, type CombatStats, type ConditionId, type DamagePacket, type DamagePart, type DamageType, type Pending, type Side, type StatusId, type TurnState, type WeaponState } from '../types'
import { CONDITION_NAMES, Handler, Run, STATUS_NAMES, addCond, addStatus, clearShared, controlledBy, delCond, delStatus, fail, forbid, hasStatus, efficientRegain } from './core'
import { applyPacket } from './damage'
import { guardPinnedCondition } from './pins'
import { templateCells } from './attacks'
import { resumeMoves } from './tech'
import { cancelBrace } from './turns'

/** Estadísticas que el GM corrige a mano en el combate: nombre visible, mínimo y máximo. SIZE va aparte (solo valores del libro). */
const STAT_LIMITS: Record<Exclude<keyof CombatStats, 'size'>, [string, number, number]> = {
  hp: ['HP máx.', 1, 999], heatcap: ['HEAT CAP', 0, 99], structure: ['STRUCTURE máx.', 1, 20], stress: ['STRESS máx.', 1, 20], repcap: ['REPAIR CAP', 0, 99],
  armor: ['ARMOR', 0, 99], evasion: ['EVASION', 0, 99], edef: ['E-DEFENSE', 0, 99], speed: ['SPEED', 0, 99], sensors: ['SENSORS', 0, 99], save: ['SAVE TARGET', 0, 99],
  attackBonus: ['ATTACK BONUS', -20, 20], techAttack: ['TECH ATTACK', -20, 20], tierBonus: ['BONUS DE TIER', 1, 20],
  hull: ['HULL', -20, 20], agi: ['AGILITY', -20, 20], sys: ['SYSTEMS', -20, 20], eng: ['ENGINEERING', -20, 20]
}
const SIZES = [0.5, 1, 2, 3, 4]

/** El GM cambia estadísticas por efectos que la app no aplica sola. Vale para este combate: no toca la ficha ni la clase NPC. */
function setStats(r: Run, c: Combatant, patch: Record<string, unknown>): string[] {
  const out: string[] = []
  for (const [k, raw] of Object.entries(patch)) {
    const n = raw === '' || raw === null ? NaN : Number(raw)
    let label = 'SIZE'
    if (k === 'size') { if (!SIZES.includes(n)) fail('SIZE: tiene que ser 1/2, 1, 2, 3 o 4') }
    else {
      if (!Object.hasOwn(STAT_LIMITS, k)) fail(`Campo no ajustable: ${k}`)
      const [name, min, max] = STAT_LIMITS[k as keyof typeof STAT_LIMITS]; label = name
      if (!Number.isInteger(n) || n < min || n > max) fail(`${name}: tiene que ser un número entero entre ${min} y ${max}`)
    }
    const key = k as keyof CombatStats, before = c.stats[key]
    if (before === n) continue
    c.stats[key] = n
    if (key === 'sys' && c.kind === 'npc') c.stats.techAttack = n   // en los NPC el TECH ATTACK es su SYSTEMS
    if (key === 'hp' || key === 'structure' || key === 'stress') c[key] = Math.min(c[key], n)
    // en su propio turno, el SPEED nuevo cuenta para el movimiento estándar que le queda (si ya no le quedaba, no le devuelve)
    const t = r.s.turn
    if (key === 'speed' && t?.actorId === c.id && t.standardLeft > 0) t.standardLeft = Math.max(0, t.standardLeft + n - before)
    out.push(`${label} ${before} → ${n}`)
    if (key === 'size' && c.cell && r.t.hasMap && !r.t.fits(c, c.cell, { flying: !!c.flying })) out.push('no entra en su casilla, hay que reubicarlo')
  }
  return out
}

/** Acciones: GM: preparación, control y ajustes. */
export const H_ADMIN: Record<string, Handler> = {
  // ---- GM: preparación y control
  start(r) {
    if (!r.gm) forbid('Solo el GM inicia el combate')
    if (r.s.phase !== 'setup') fail('El combate ya empezó')
    r.s.phase = 'active'; r.s.round = 1; r.s.nextSide = 'player'
    r.log('round', 'Empieza el combate. Ronda 1: siempre actúan primero los jugadores (p. 60).')
  },
  end(r) {
    if (!r.gm) forbid('Solo el GM termina el combate')
    if (r.s.phase === 'ended') fail('El combate ya terminó')
    r.s.phase = 'ended'; r.s.turn = null; r.s.pending = []; clearShared(r.s)
    r.log('round', 'Fin del combate.')
    efficientRegain(r)
  },
  reopen(r) { if (!r.gm) forbid('Solo el GM'); if (r.s.phase !== 'ended') fail('El combate no terminó'); r.s.phase = r.s.round ? 'active' : 'setup'; r.log('round', 'El GM reabre el combate.') },
  place(r, act) {
    const c = r.get(act.id)
    if (!r.gm && (!controlledBy(c, r.ctx.viewer) || r.s.phase !== 'setup')) forbid('Solo el GM mueve tokens libremente (los jugadores colocan el suyo antes de empezar)')
    if (act.cell === null) { c.cell = null; return }
    const p = parse(String(act.cell)); if (!p || !r.t.inBounds(p)) fail('Celda fuera del mapa')
    if (!r.t.fits(c, act.cell, { flying: !!c.flying })) fail(`No entra ahí: la huella de SIZE ${c.stats.size} pisa algo ocupado u obstruido (p. 59)`)
    c.cell = act.cell
    if (act.deploy) { c.deployed = true }
    r.log('place', `${c.name} se coloca en el mapa.`, { actorId: c.id, gmOnly: !c.revealed })
  },
  deploy(r, act) {
    if (!r.gm) forbid('Solo el GM despliega refuerzos'); const c = r.get(act.id)
    c.deployed = true; c.revealed = act.reveal !== false; if (act.cell) c.cell = act.cell
    r.log('place', `Llegan refuerzos: ${c.name}.`, { actorId: c.id })
  },
  /** El GM marca o desmarca un NPC como escaneado (los jugadores ven su ficha y sus números, como tras un SCAN, p. 70). */
  scan_mark(r, act) { if (!r.gm) forbid('Solo el GM'); const c = r.get(act.id); c.scanned = act.scanned !== false; r.log('action', `${c.name}: ${c.scanned ? 'marcado como escaneado por el GM' : 'ya no figura como escaneado'}.`, { actorId: c.id, gmOnly: !c.revealed }) },
  /** El GM marca una sección destructible de estructura (p. 67): hexes contiguos con estructura sólida. */
  section_add(r, act) {
    if (!r.gm) forbid('Solo el GM')
    if (!r.t.hasMap) fail('Hace falta un mapa')
    const cells: string[] = [...new Set<string>((Array.isArray(act.cells) ? act.cells : []).map(String))]
    if (!cells.length) fail('Elegí los hexes de la sección')
    if (cells.length > 40) fail('Máximo 40 hexes por sección')
    const bad = cells.filter(k => r.t.structure(k) <= 0); if (bad.length) fail(`${bad.length} hexes no tienen estructura sólida`)
    const taken = r.s.combatants.filter(o => o.section && alive(o)).flatMap(o => o.section!.cells)
    if (cells.some(k => taken.includes(k))) fail('Algún hex ya es parte de otra sección')
    const height = Math.max(...cells.map(k => r.t.structure(k)))
    const breach = act.breach === null || act.breach === undefined || act.breach === '' ? null : Math.max(1, Math.min(height, Math.round(Number(act.breach)) || 1))
    const c = buildSection({ name: String(act.name || `Sección ${r.s.combatants.filter(o => o.section).length + 1}`), cells, height, armor: act.armor, breach })
    r.s.combatants.push(c)
    r.log('place', `${c.name}: sección destructible de ${cells.length} hex${cells.length > 1 ? 'es' : ''} (EVASION 5, ${c.stats.hp} HP, ARMOR ${c.stats.armor}${breach ? `; al romperse deja un hueco de H${breach}` : ''}; p. 67).`, { actorId: c.id })
  },
  /** El GM cambia el hueco que deja la sección o su ARMOR. */
  section_set(r, act) {
    if (!r.gm) forbid('Solo el GM')
    const c = r.get(act.id), sec = c.section; if (!sec) return fail('No es una sección de estructura')
    if ('breach' in act) sec.breach = act.breach ? Math.max(1, Math.round(Number(act.breach)) || 1) : null
    if ('armor' in act) c.stats.armor = Math.max(0, Math.min(4, Math.round(Number(act.armor)) || 0))
  },
  /** Deshace una brecha (el GM corrigió un error): vuelve la estructura del mapa. */
  breach_remove(r, act) { if (!r.gm) forbid('Solo el GM'); r.s.breaches = (r.s.breaches ?? []).filter(b => b.id !== act.id) },
  reveal(r, act) { if (!r.gm) forbid('Solo el GM'); const c = r.get(act.id); c.revealed = !!act.revealed; if (c.revealed) r.log('place', `${c.name} aparece en el campo.`, { actorId: c.id }) },
  remove(r, act) { const c = r.get(act.id); if (!r.gm && !((c.kind === 'drone' || c.kind === 'object') && controlledBy(c, r.ctx.viewer))) forbid('Solo el GM'); r.s.combatants = r.s.combatants.filter(x => x.id !== c.id); if (r.s.templates) r.s.templates = r.s.templates.filter(t => t.itemId !== c.id); r.s.pending = r.s.pending.filter(p => (p.kind === 'brace' ? p.targetId : p.kind === 'interrupt' ? p.protectorId : p.kind === 'forced_attack' ? p.targetId : p.moverId) !== c.id && (p.kind !== 'forced_attack' || p.actorId !== c.id)); if (r.s.turn?.actorId === c.id) r.s.turn = null; r.log('info', `${c.name} sale del combate.`, { gmOnly: true }) },
  add_combatant(r, act) {
    if (!r.gm) forbid('Solo el GM'); const c: Combatant = act.combatant
    if (!c?.id || r.s.combatants.some(x => x.id === c.id)) fail('Combatiente inválido')
    r.s.combatants.push(c); r.log('place', `Se suma ${c.name}${c.deployed ? '' : ' (refuerzo, sin desplegar)'}.`, { actorId: c.id })
  },
  /** GM: da (o quita, con la lista vacía) el control de un PJ a otros jugadores. El dueño lo conserva. Vale para el mecha, el piloto y lo que desplegaron. */
  share_control(r, act) {
    if (!r.gm) forbid('Solo el GM da el control de un personaje')
    if (r.s.phase === 'ended') fail('El combate ya terminó')
    const c = r.get(act.id), mech = c.kind === 'pilot' ? r.s.combatants.find(x => x.id === c.linkId) ?? c : c
    if (mech.kind !== 'pc' && mech.kind !== 'pilot') fail('Solo se da el control de personajes jugadores')
    const users = act.users === 'all' ? 'all' as const : [...new Set((Array.isArray(act.users) ? act.users : []).map(String))].filter(u => u !== mech.controller) as string[]
    const own = new Set([mech.id, mech.linkId])
    for (const x of r.s.combatants) {
      if (!own.has(x.id) && !((x.kind === 'drone' || x.kind === 'object') && x.linkId && own.has(x.linkId))) continue
      if (users.length) x.shared = users; else delete x.shared
    }
    r.log('gm', users === 'all' ? `Todos los jugadores pueden manejar a ${mech.name}.` : users.length ? `El GM comparte el control de ${mech.name}.` : `${mech.name} vuelve a manejarlo solo su dueño.`, { actorId: mech.id })
  },
  adjust(r, act) {
    const c = r.get(act.id); r.control(c)
    // el jugador anota a mano el estado de lo suyo (efectos que el sistema no aplica solo); el GM ajusta todo
    const allowed = r.gm ? ['hp', 'heat', 'structure', 'stress', 'repairs', 'burn', 'overshield', 'overchargeCount', 'activations', 'name', 'side', 'controller', 'notes', 'altitude', 'art', 'rotation'] : ['hp', 'heat', 'structure', 'stress', 'repairs', 'burn', 'overshield', 'notes', 'art', 'rotation']
    const changes: string[] = []
    for (const [k, v] of Object.entries(act.patch ?? {})) {
      if (k === 'stats' && r.gm) { changes.push(...setStats(r, c, (v ?? {}) as Record<string, unknown>)); continue }
      if (k === 'cp' && r.gm) continue   // se aplica abajo
      if (!allowed.includes(k)) fail(`Campo no ajustable: ${k}`)
      if (k === 'name' || k === 'notes') (c as any)[k] = String(v).slice(0, k === 'name' ? 60 : 2000)
      else if (k === 'side') c.side = v === 'hostile' ? 'hostile' : 'player'
      else if (k === 'controller') c.controller = v ? String(v) : null
      else if (k === 'art') { const a = v ? String(v) : ''; if (a && !/^[a-z0-9_-]{1,40}$/i.test(a)) fail('Arte inválido'); (c as any).art = a || null }
      else if (k === 'rotation') { const n = Number(v); if (!Number.isInteger(n)) fail('Giro inválido'); c.rotation = ((n % 360) + 360) % 360; continue }   // visual: no va al registro
      else { const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < 0) fail(`${k}: valor inválido`); (c as any)[k] = n }
      changes.push(`${k} → ${v}`)
    }
    if (act.patch?.cp !== undefined) c.cp = !!act.patch.cp
    if (c.hp > 0 && hasStatus(c, 'destroyed') && act.patch?.structure > 0) delStatus(c, 'destroyed')
    if (!changes.length && act.patch?.rotation !== undefined && act.patch?.cp === undefined) return
    r.log('gm', `${r.gm ? 'GM' : 'Jugador'} ajusta ${c.name}: ${changes.join(', ') || (act.patch?.cp !== undefined ? `CP ${c.cp ? 'disponible' : 'usado'}` : '—')}.`, { actorId: c.id })
  },
  condition(r, act) {
    const c = r.get(act.id); const id = act.condition as ConditionId
    if (!CONDITIONS.includes(id)) fail('Condición desconocida')
    if (!r.gm) forbid('Las condiciones las aplica el GM (o las reglas)')
    if (!act.on && !act.force) guardPinnedCondition(r, c, id)
    // force: el GM aplica la condición aunque el personaje sea inmune (decisión de mesa)
    if (act.on && act.force && !c.conditions.some(x => x.id === id)) c.conditions.push({ id, untilEndOfTurn: act.until === 'manual' ? null : c.turnCount + 1, ...(act.source ? { source: act.source } : {}) })
    else if (act.on) addCond(r, c, id, act.until === 'manual' ? 'manual' : 'next', act.source); else delCond(c, id)
    r.log('status', `${c.name}: ${act.on ? '+' : '−'}${CONDITION_NAMES[id]}${act.on && act.until !== 'manual' ? ' (hasta el fin de su próximo turno)' : ''}.`, { actorId: c.id })
  },
  status(r, act) {
    const c = r.get(act.id); const id = act.status as StatusId
    if (!STATUSES.includes(id)) fail('Estado desconocido')
    if (!r.gm) forbid('Los estados los aplica el GM (o las reglas)')
    if (act.on) addStatus(c, id); else if (id === 'braced') cancelBrace(r, c); else delStatus(c, id)
    if (id === 'destroyed' && !act.on && c.structure <= 0) { c.structure = 1; c.hp = c.stats.hp }
    r.log('status', `${c.name}: ${act.on ? '+' : '−'}${STATUS_NAMES[id]}.`, { actorId: c.id })
  },
  damage(r, act) {
    const c = r.get(act.id); r.control(c)   // GM sobre cualquiera; el jugador anota daño recibido en lo suyo
    const parts: DamagePart[] = (act.parts ?? []).map((p: any) => ({ type: p.type, amount: Math.max(0, Math.round(Number(p.amount) || 0)), ap: !!p.ap || p.type === 'Burn' }))
    if (!parts.length) fail('Falta el daño')
    applyPacket(r, c, { parts, source: act.source || (r.gm ? 'GM' : 'anotado por el jugador') }, { brace: !!act.brace })
  },
  heal(r, act) { const c = r.get(act.id); r.control(c); const n = Math.max(0, Math.round(Number(act.amount) || 0)); c.hp = Math.min(c.stats.hp, c.hp + n); r.log('gm', `${c.name} recupera ${n} HP.`, { actorId: c.id }) },
  settings(r, act) {
    if (!r.gm) forbid('Solo el GM')
    const st = r.s.settings
    if (act.dangerousDamageType) st.dangerousDamageType = act.dangerousDamageType
    if (act.showNpcNumbers !== undefined) st.showNpcNumbers = !!act.showNpcNumbers
    if (act.autoMeltdownSaves !== undefined) st.autoMeltdownSaves = !!act.autoMeltdownSaves
    if (act.fog !== undefined) { st.fog = !!act.fog; r.log('info', st.fog ? 'El GM activó la niebla de guerra.' : 'El GM desactivó la niebla de guerra.') }
    if (act.name) r.s.name = String(act.name).slice(0, 80)
  },
  /** Dados físicos: cada usuario elige si el servidor tira por él o si carga sus resultados a mano. */
  dice_mode(r, act) {
    const uid = r.gm && act.userId ? String(act.userId) : r.ctx.viewer.userId
    const L = new Set(r.s.settings.manualDice ?? [])
    if (act.manual) L.add(uid); else L.delete(uid)
    r.s.settings.manualDice = [...L]
  },
  set_next_side(r, act) { if (!r.gm) forbid('Solo el GM'); r.s.nextSide = act.side === 'hostile' ? 'hostile' : 'player'; r.log('gm', `El GM pasa la elección del próximo turno al bando ${r.s.nextSide === 'player' ? 'de los jugadores' : 'hostil'}.`) },
  /** Plantillas de área (LINE, CONE, BLAST, BURST; p. 64) que cualquiera pone en el mapa para medir. Solo marcan. */
  template_add(r, act) {
    const pattern = String(act.pattern), val = Math.max(1, Math.min(30, Math.round(Number(act.val) || 1)))
    if (!['Line', 'Cone', 'Blast', 'Burst'].includes(pattern)) fail('Plantilla desconocida')
    if (!r.t.hasMap) fail('El combate no tiene mapa')
    const src = pattern === 'Burst' ? r.s.combatants.find(c => c.deployed && c.cell && r.t.cells(c).includes(String(act.origin))) ?? null : null
    const origin = src?.cell ?? String(act.origin ?? ''), aim = act.aim ? String(act.aim) : null
    const cells = [...templateCells(r.t, pattern, val, origin, aim, src)]
    const list = (r.s.templates ??= [])
    list.push({ id: `t${r.s.logSeq + 1}_${list.length}`, ownerId: r.ctx.viewer.userId, pattern: pattern as any, val, origin, aim, cells, color: /^#[0-9a-f]{6}$/i.test(act.color ?? '') ? act.color : '#2ec4d6' })
    if (list.length > 40) list.shift()
  },
  template_remove(r, act) {
    const list = r.s.templates ?? [], t = list.find(x => x.id === act.templateId)
    if (!t) fail('Plantilla no encontrada')
    if (!r.gm && t!.ownerId !== r.ctx.viewer.userId) forbid('Solo quien la puso o el GM')
    r.s.templates = list.filter(x => x !== t)
  },
  template_clear(r) { r.s.templates = (r.s.templates ?? []).filter(x => x.itemId || (!r.gm && x.ownerId !== r.ctx.viewer.userId)) }, // las áreas de desplegables se van con su token
  note(r, act) { if (!r.gm) forbid('Solo el GM'); r.log('gm', String(act.text ?? '').slice(0, 1000), { gmOnly: !!act.gmOnly }) },
  skip_pending(r) {
    if (!r.gm) forbid('Solo el GM')
    const p = r.s.pending[r.s.pending.length - 1]; if (!p) fail('No hay nada pendiente')
    r.log('gm', 'El GM resuelve lo pendiente sin reacción.')
    if (p!.kind === 'interrupt') { r.s.pending.pop(); return resumeInterrupted(r, p!) }
    if (p!.kind === 'forced_attack') r.s.pending.pop()
    else if (p!.kind === 'brace') { r.s.pending.pop(); applyPacket(r, r.get(p!.targetId), p!.packet) } else { p!.opportunities = [] }
    resumeMoves(r)
  },

  // ---- turnos
}
