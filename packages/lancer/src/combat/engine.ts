/**
 * Rules Engine de combate de Lancer. Funciones puras sobre CombatState: (estado, acción, contexto) → (estado nuevo, eventos).
 * No conoce HTTP, SQLite ni Supabase. Toda regla lleva su página del Lancer Core Rulebook (numeración impresa).
 * Lo que no está en el manual se marca como DECISIÓN (de diseño del proyecto) o INFERENCIA.
 */
import { computeFog } from './fog'
import type { CombatContext, CombatViewer } from '@vtt/core'
import { d3, die, parseDice, rollAccuracy, rollCheck, rollDamage, type Rng } from './dice'
import { buildDeployed, buildSection, tagOf } from './build'
import { automationFor, moveOptionsFor } from './automations'
import { proposeEffects } from './effects'
import { Tactical, alive, cellOf, parse, type Cover } from './geo'
import { CONDITIONS, STATUSES, type Combatant, type CombatState, type ConditionId, type DamagePacket, type DamagePart, type DamageType, type Pending, type Side, type StatusId, type TurnState, type WeaponState } from './types'
import { Handler, Run, controlledBy, dangerZone, evasionOf, fail, remainingIn } from './rules/core'
import { attackAccuracy, chargeDistance, chargeReach, isMelee, patternOf, rangeOf, templateCells, threatOf } from './rules/attacks'
import { H_ADMIN } from './rules/h-admin'
import { H_OBJECTIVE, refreshLive } from './rules/objective'
import { scoreboard } from './objectives'
import { H_TURN } from './rules/h-turn'
import { H_FIGHT } from './rules/h-fight'
import { H_ACTIVATE } from './rules/h-activate'
import { forcedWeapons } from './rules/forced'
import { H_PINS } from './rules/pins'
import { H_SUPPRESS, pruneSuppress } from './rules/suppress'
import { H_WHITE_WITCH } from './rules/white-witch'
import { H_TALENTS, bonusReach, talentsAfterAction } from './rules/talents'
export { RuleError, dangerZone } from './rules/core'
export { applyPacket, addHeat } from './rules/damage'

export function newCombatState(input: { name: string; combatants: Combatant[]; encounterId?: string | null; mapId?: string | null; sitrepId?: string; environment?: CombatState['environment']; gmNotes?: string; objective?: CombatState['objective'] }): CombatState {
  return {
    version: 1, name: input.name, phase: 'setup', round: 0, nextSide: 'player', lastSide: null, turn: null, turnSeq: 0,
    combatants: input.combatants, pending: [], log: [], logSeq: 0,
    settings: { dangerousDamageType: 'Kinetic', showNpcNumbers: false, autoMeltdownSaves: true },
    encounterId: input.encounterId ?? null, mapId: input.mapId ?? null, sitrepId: input.sitrepId, environment: input.environment, gmNotes: input.gmNotes,
    ...(input.objective ? { objective: input.objective } : {})
  }
}


export const H: Record<string, Handler> = { ...H_ADMIN, ...H_TURN, ...H_FIGHT, ...H_ACTIVATE, ...H_PINS, ...H_SUPPRESS, ...H_WHITE_WITCH, ...H_OBJECTIVE, ...H_TALENTS }

// ============================================================ API del motor
export function applyAction(state: CombatState, action: any, ctx: CombatContext) {
  const s: CombatState = structuredClone(state)
  const r = new Run(s, ctx)
  r.retro = r.gm && action?.retro === true
  const type = String(action?.type ?? '')
  const h = H[type]; if (!h) fail(`Acción desconocida: ${type}`)
  if (s.phase === 'ended' && !['reopen', 'note', 'roll'].includes(type)) fail('El combate terminó')
  if (s.phase === 'setup' && !['start', 'place', 'deploy', 'reveal', 'scan_mark', 'remove', 'add_combatant', 'adjust', 'condition', 'status', 'settings', 'note', 'roll', 'end', 'fly', 'dice_mode'].includes(type)) fail('El combate todavía no empezó')
  const reactionTypes = ['respond', 'skip_pending', 'note', 'roll', 'adjust', 'condition', 'status', 'end', 'save', 'damage', 'heal', 'dice_mode']
  if (s.pending.length && !reactionTypes.includes(type)) fail('Primero hay que resolver las reacciones pendientes')
  const hiddenBefore = new Set(s.combatants.filter(c => c.statuses.includes('hidden')).map(c => c.id))
  h(r, action)
  talentsAfterAction(r, hiddenBefore, type)
  pruneSuppress(r)
  // áreas de desplegables (RAZOR SWARMS): siguen a su token si se lo reposiciona
  for (const tp of s.templates ?? []) {
    if (!tp.itemId) continue
    const it = s.combatants.find(c => c.id === tp.itemId)
    if (it?.cell && it.cell !== tp.origin && r.t.hasMap) { tp.origin = it.cell; tp.cells = [...templateCells(r.t, tp.pattern, tp.val, it.cell, null, tp.pattern === 'Burst' ? it : null)] }
  }
  refreshLive(r)
  if (s.settings.fog && ctx.map) s.fog = computeFog(s, ctx.map, s.fog)
  else delete s.fog
  return { state: s, events: r.events }
}

/** Consultas sin cambios: alcance de movimiento, línea de visión, objetivos de un arma. */
export function queryCombat(state: CombatState, q: any, ctx: CombatContext) {
  const t = new Tactical(ctx.map, state)
  if (q.type === 'effects') {
    // propuestas a partir del texto oficial; las revisa y confirma quien lo usa (acción apply_effects)
    const c = state.combatants.find(x => x.id === q.id); if (!c) fail('Combatiente no encontrado')
    const item: any = c!.systems.find(x => x.key === q.key) ?? c!.weapons.find(x => x.key === q.key); if (!item) fail('Sistema o arma no encontrado')
    const text = q.part === 'onHit' ? item.onHit : item.effect
    const tier = c!.kind === 'npc' ? c!.stats.tierBonus : 1
    return { source: item.name, text: text ?? '', saveTarget: c!.stats.save, proposals: proposeEffects(text, { tier, defaultTarget: 'target' }) }
  }
  if (q.type === 'template') {
    const src = q.pattern === 'Burst' ? state.combatants.find(c => c.deployed && c.cell && t.cells(c).includes(String(q.origin))) ?? null : null
    return { cells: [...templateCells(t, String(q.pattern), Math.max(1, Number(q.val) || 1), src?.cell ?? String(q.origin), q.aim ? String(q.aim) : null, src)] }
  }
  if (q.type === 'charge') {
    const c = state.combatants.find(x => x.id === q.id); if (!c) fail('Combatiente no encontrado')
    const s = c!.systems.find(x => x.key === q.system), auto = s && automationFor(s.id); if (!auto) fail('Rasgo sin automatización')
    const run = { t, s: state } as any
    // de un aliado: el alcance se mide desde el aliado elegido
    const mover = auto!.ally && q.target ? state.combatants.find(x => x.id === q.target) ?? c! : c!
    const reach = chargeReach(run, mover, auto!)
    const w = auto!.weapon ? c!.weapons.find(x => auto!.weapon!.test(x.name)) : undefined
    return {
      kind: auto!.kind, ally: auto!.ally ?? null, reposition: !!auto!.reposition, straight: auto!.straight, teleport: !!auto!.teleport, fly: !!auto!.fly, optional: !!auto!.optional, distance: auto!.reposition ? null : chargeDistance(mover, auto!), note: auto!.note ?? null,
      target: auto!.target ?? null, weapon: w?.key ?? null, source: auto!.source, cells: [...reach.entries()].filter(([, v]) => v.end).map(([k, v]) => ({ cell: k, cost: v.cost, path: v.path }))
    }
  }
  if (q.type === 'bonus_reach') {
    const c = state.combatants.find(x => x.id === q.id); if (!c) fail('Combatiente no encontrado')
    const o = moveOptionsFor(c!).find(x => x.key === q.key); if (!o) fail('Ese movimiento no le corresponde')
    const reach = bonusReach(new Run(state, ctx), c!, o!)
    return { name: o!.name, distance: o!.action === 'blinkspace' ? state.turn?.blink ?? null : o!.distance, anyCell: o!.action === 'blinkspace', teleport: !!o!.teleport, fly: !!o!.fly, note: o!.note ?? null, cells: [...reach.entries()].filter(([, v]) => v.end).map(([k, v]) => ({ cell: k, cost: v.cost, path: v.path })) }
  }
  if (q.type === 'reach') {
    const c = state.combatants.find(x => x.id === q.id); if (!c) fail('Combatiente no encontrado')
    const turn = state.turn && (state.turn.actorId === c!.id || state.turn.actorId === c!.linkId) ? state.turn : null
    let budget = q.budget !== undefined ? Number(q.budget) : turn ? turn.standardLeft + turn.boostLeft : c!.stats.speed
    if (c!.kind === 'pilot') budget = Math.min(budget, c!.stats.speed)
    const reach = t.reachable(c!, budget, { disengage: turn?.disengaged })
    return { budget, cells: [...reach.entries()].filter(([, v]) => v.end).map(([k, v]) => ({ cell: k, cost: v.cost, stop: v.stop, prev: v.prev })), via: [...reach.entries()].filter(([, v]) => !v.end).map(([k, v]) => ({ cell: k, prev: v.prev })) }
  }
  if (q.type === 'area') {
    const a = state.combatants.find(x => x.id === q.id); if (!a) fail('Combatiente no encontrado')
    const w = a!.weapons.find(x => x.key === q.weapon), pat = w ? patternOf(w) : q.pattern ? { type: q.pattern, val: Number(q.val) || 1 } : null
    if (!pat) return { cells: [], targets: [] }
    const area = t.area(a!, pat.type, pat.val, q.aim ?? null)
    return { pattern: pat, cells: [...area], targets: state.combatants.filter(x => x.id !== a!.id && alive(x) && x.cell && t.inArea(x, area)).map(x => x.id) }
  }
  if (q.type === 'footprint') {
    const a = state.combatants.find(x => x.id === q.id); if (!a) fail('Combatiente no encontrado')
    return { cells: q.cell ? t.footprintAt(q.cell, a!.stats.size) : t.cells(a!), fits: q.cell ? t.fits(a!, q.cell, { flying: !!a!.flying }) : true }
  }
  if (q.type === 'los') {
    const a = state.combatants.find(x => x.id === q.from), b = state.combatants.find(x => x.id === q.to)
    if (!a || !b) fail('Combatiente no encontrado')
    return { ...t.sightBetween(a!, b!), engaged: t.engagedWith(a!).map(x => x.id) }
  }
  if (q.type === 'targets') {
    const a = state.combatants.find(x => x.id === q.id); if (!a) fail('Combatiente no encontrado')
    const w = a!.weapons.find(x => x.key === q.weapon)
    const melee = w ? isMelee(w) : false
    // Lunge (p. 96): con un arma AUXILIARY melee, entran los objetivos a 3 más (vuela antes del ataque)
    const lunge = !!q.lunge && !!w && melee && w.size === 'Auxiliary' && moveOptionsFor(a!).some(o => o.key === 'lunge') ? 3 : 0
    const max = (w ? (melee ? threatOf(w) : Number(rangeOf(w, 'Range') ?? 0) + (patternOf(w)?.type !== 'Blast' ? patternOf(w)?.val ?? 0 : 0)) : a!.stats.sensors) + lunge
    const run = new Run(state, ctx)
    return state.combatants.filter(x => x.id !== a!.id && alive(x) && x.cell).map(x => {
      // SEEKING (p. 105): ignora cobertura y no necesita línea de visión; ARCING (p. 105): no necesita línea de visión
      const seeking = !!w && !!tagOf(w.tags, 'tg_seeking'), arcing = !!w && !!tagOf(w.tags, 'tg_arcing')
      const sgt = t.sightBetween(a!, x), cover = melee || x.section || seeking ? 'none' : sgt.cover
      // modificadores que el motor aplica solo (p. 64–66, 77–78): se muestran en la ventana de ataque
      const m = attackAccuracy(run, a!, x, w ?? null, w ? (melee ? 'melee' : 'ranged') : 'tech', cover as Cover, { consumeLockOn: q.consumeLockOn !== false })
      return { id: x.id, distance: sgt.distance, inRange: sgt.distance === null || sgt.distance <= max || (melee && (state.pins ?? []).some(p => p.targetId === a!.id && p.witchId === x.id)), los: sgt.los || seeking || arcing, cover, mods: m.parts, net: m.net }
    })
  }
  fail('Consulta desconocida')
}

export { fail as ruleFail }
export const combatStatus = (s: CombatState) => s.phase

// ============================================================ vista por espectador
/** Templates que se reconocen a la vista, sin SCAN (decisión del usuario): el marco del token los distingue. */
const VISIBLE_TEMPLATES = ['npct_ultra', 'npct_elite']

export function viewCombat(state: CombatState, viewer: CombatViewer) {
  const gm = viewer.role === 'gm'
  const fogged = !gm && !!state.settings.fog && !!state.fog
  const seen = new Set(state.fog?.seen ?? [])
  const visible = (c: Combatant) => gm || c.kind === 'pc' || c.side === 'player' || (c.revealed && c.deployed && (!fogged || seen.has(c.id)))
  const showNumbers = (c: Combatant) => gm || !!c.section || c.side === 'player' || c.scanned || state.settings.showNpcNumbers
  const mine = (c: Combatant) => controlledBy(c, viewer)
  const combatants = state.combatants.filter(visible).map(c => {
    const full = showNumbers(c)
    const hiddenFromMe = !gm && c.side !== 'player' && c.statuses.includes('hidden')
    const base = {
      ...c, weapons: c.weapons.map(w => (w.onHit === '[object Object]' ? { ...w, onHit: '' } : w)), // combates guardados con el error de on_hit como objeto
      systems: c.systems.map(x => { const au = automationFor(x.id); return au ? { ...x, auto: { kind: au.kind, ally: au.ally ?? null, reposition: !!au.reposition, straight: au.straight, target: au.target ?? null, onDestroyed: !!au.onDestroyed, source: au.source, teleport: !!au.teleport, fly: !!au.fly, optional: !!au.optional, cost: au.cost ?? null, note: au.note ?? null, distance: au.distance } } : x }), mine: mine(c), dangerZone: dangerZone(c), remainingTurns: remainingIn(state)(c) ? Math.max(1, c.activations - c.turnsThisRound) : 0,
      cell: hiddenFromMe ? null : c.cell
    }
    // EVASION que usa el motor (STUNNED o SHUT DOWN: máximo 5, p. 78), para mostrarla en la mesa
    if (full) return { ...base, effectiveEvasion: evasionOf(c), moveOptions: moveOptionsFor(c) }
    // Sin SCAN los jugadores ven el estado general, no los números (DECISIÓN del proyecto)
    const pct = c.stats.hp ? c.hp / c.stats.hp : 0
    return {
      ...base, stats: { size: c.stats.size } as any, hp: null, heat: null, structure: null, stress: null, repairs: null, burn: c.burn > 0 ? -1 : 0, overshield: null,
      weapons: [], systems: [], notes: '', ref: { classId: c.ref.classId, tier: c.ref.tier, templateIds: (c.ref.templateIds ?? []).filter(t => VISIBLE_TEMPLATES.includes(t)) }, resist: [], immune: [],
      health: c.statuses.includes('destroyed') ? 'destroyed' : pct > 0.66 ? 'healthy' : pct > 0.33 ? 'damaged' : 'critical'
    }
  })
  const ids = new Set(combatants.map(c => c.id))
  return {
    ...state,
    combatants,
    // marcador PF/EF: los jugadores no cuentan hostiles que no ven; los ids de la presencia no salen del servidor
    objective: state.objective ? { ...state.objective, live: undefined } : state.objective,
    score: scoreboard(state.objective, gm ? undefined : (id) => !!combatants.find(c => c.id === id)?.cell),
    fog: state.settings.fog && state.fog ? { visible: state.fog.visible, explored: state.fog.explored } : null,
    pending: state.pending.filter(p => gm || (p.kind === 'brace' || p.kind === 'forced_attack' ? ids.has(p.targetId) : true)).map(p => p.kind === 'forced_attack'
      // quien elige ve las armas usables del afectado aunque no lo haya escaneado (las necesita para decidir)
      ? { ...p, weapons: gm || state.combatants.some(c => c.id === p.actorId && mine(c)) ? forcedWeapons(state.combatants.find(c => c.id === p.targetId)!) : null }
      : p.kind === 'overwatch' && !gm
      ? { ...p, opportunities: p.opportunities.filter(o => state.combatants.some(c => c.id === o.combatantId && mine(c))) }
      : p),
    log: state.log.filter(e => gm || !e.gmOnly).slice(-400),
    turn: state.turn && (gm || ids.has(state.turn.actorId)) ? state.turn : state.turn ? { ...state.turn, actorId: null, hidden: true } : null
  }
}
