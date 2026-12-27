/** Motor de combate de Lancer — parte `core` (separado de engine.ts; ver engine.ts para la API). */
import type { CombatContext, CombatViewer } from '@vtt/core'
import { d3, die, parseDice, rollAccuracy, rollCheck, rollDamage, type Rng } from '../dice'
import { buildDeployed, buildSection, tagOf } from '../build'
import { automationFor } from '../automations'
import { Tactical, alive, cellOf, parse, type Cover } from '../geo'
import { CONDITIONS, STATUSES, type Combatant, type CombatState, type ConditionId, type DamagePacket, type DamagePart, type DamageType, type Pending, type Side, type StatusId, type TurnState, type WeaponState } from '../types'

import type { AbilityFreq } from '../abilities'

export class RuleError extends Error { statusCode = 400 }
export const fail = (msg: string): never => { throw new RuleError(msg) }
export const forbid = (msg: string): never => { throw Object.assign(new RuleError(msg), { statusCode: 403 }) }

export const CONDITION_NAMES: Record<ConditionId, string> = { immobilized: 'IMMOBILIZED', impaired: 'IMPAIRED', jammed: 'JAMMED', lock_on: 'LOCK ON', shredded: 'SHREDDED', slowed: 'SLOWED', stunned: 'STUNNED' }
export const STATUS_NAMES: Record<StatusId, string> = { exposed: 'EXPOSED', hidden: 'HIDDEN', invisible: 'INVISIBLE', prone: 'PRONE', shut_down: 'SHUT DOWN', destroyed: 'DESTRUIDO', braced: 'BRACE', down_and_out: 'DOWN AND OUT' }
export const SKILL_NAMES: Record<string, string> = { hull: 'HULL', agi: 'AGILITY', sys: 'SYSTEMS', eng: 'ENGINEERING' }


// ============================================================ contexto de una aplicación
export class Run {
  readonly t: Tactical
  readonly events: any[] = []
  /** El GM pidió activar un protocolo fuera del inicio del turno (`retro` en la acción). Solo cambia el costo `protocol`. */
  retro = false
  constructor(readonly s: CombatState, readonly ctx: CombatContext) { this.t = new Tactical(ctx.map, s) }
  get rng(): Rng { return this.ctx.rng }
  get gm() { return this.ctx.viewer.role === 'gm' }
  log(kind: string, text: string, extra: { actorId?: string; gmOnly?: boolean; rolls?: any; ref?: any } = {}) {
    const actor = extra.actorId ? this.s.combatants.find(c => c.id === extra.actorId) : undefined
    const gmOnly = extra.gmOnly ?? (actor ? actor.kind === 'npc' && !actor.revealed : false)
    const e = { seq: ++this.s.logSeq, at: this.ctx.now, round: this.s.round, kind, text, ...(extra.actorId ? { actorId: extra.actorId } : {}), ...(gmOnly ? { gmOnly } : {}), ...(extra.rolls ? { rolls: extra.rolls } : {}), ...(extra.ref ? { ref: extra.ref } : {}) }
    this.s.log.push(e); if (this.s.log.length > 3000) this.s.log.splice(0, this.s.log.length - 3000)
    this.events.push(e)
  }
  get(id: string) { const c = this.s.combatants.find(x => x.id === id); if (!c) fail('Combatiente no encontrado'); return c! }
  control(c: Combatant) { if (!this.gm && !controlledBy(c, this.ctx.viewer)) forbid(`No controlás a ${c.name}`) }
}

// ============================================================ control de combatientes
/** ¿Lo maneja este usuario? El dueño siempre; además, los jugadores a los que el GM les dio el control. (Los permisos del GM van aparte.) */
export const controlledBy = (c: Combatant, viewer: CombatViewer) =>
  c.controller === viewer.userId || (viewer.role !== 'gm' && (c.shared === 'all' || !!c.shared?.includes(viewer.userId)))
/** El control cedido dura hasta que termina el combate. */
export const clearShared = (s: CombatState) => { for (const c of s.combatants) delete c.shared }

// ============================================================ utilidades de estado
export const hasCond = (c: Combatant, id: ConditionId) => c.conditions.some(x => x.id === id)
export const hasStatus = (c: Combatant, id: StatusId) => c.statuses.includes(id)
export const isMech = (c: Combatant) => c.stats.heatcap > 0
export function addCond(r: Run, c: Combatant, id: ConditionId, until: 'next' | 'manual' = 'next', source?: string) {
  if (c.immune.some(x => x.toLowerCase() === id.replace('_', ' ') || x.toLowerCase() === CONDITION_NAMES[id].toLowerCase())) { r.log('info', `${c.name} es inmune a ${CONDITION_NAMES[id]}.`, { actorId: c.id }); return }
  const until2 = until === 'next' ? c.turnCount + 1 : null
  const cur = c.conditions.find(x => x.id === id)
  if (cur) { if (cur.untilEndOfTurn !== null && (until2 === null || until2 > cur.untilEndOfTurn)) cur.untilEndOfTurn = until2 }
  else c.conditions.push({ id, untilEndOfTurn: until2, ...(source ? { source } : {}) })
}
export const delCond = (c: Combatant, id: ConditionId) => { c.conditions = c.conditions.filter(x => x.id !== id) }
/** ROOTED (White Witch, rasgo del frame; LCP `mf_white_witch`): mientras está IMMOBILIZED resiste KINETIC y no puede ser empujado ni quedar PRONE. */
export const rooted = (c: Combatant) => c.ref?.frameId === 'mf_white_witch' && c.kind === 'pc' && hasCond(c, 'immobilized')
/** Inmunidad a PRONE o EXPOSED (p. ej. ULTRA, SHIP): el estado no se aplica. */
export const addStatus = (c: Combatant, id: StatusId) => { if (id === 'prone' && rooted(c)) return; if ((id === 'prone' || id === 'exposed') && c.immune.some(x => x.toLowerCase() === id)) return; if (!c.statuses.includes(id)) c.statuses.push(id) }
export const delStatus = (c: Combatant, id: StatusId) => { c.statuses = c.statuses.filter(x => x !== id) }
/** DANGER ZONE (p. 81): calor ≥ la mitad del HEAT CAP. */
export const dangerZone = (c: Combatant) => isMech(c) && c.heat >= c.stats.heatcap / 2
/** STUNNED: EVASION máxima 5 (p. 78). */
export const evasionOf = (c: Combatant) => (hasCond(c, 'stunned') || hasStatus(c, 'shut_down') ? Math.min(5, c.stats.evasion) : c.stats.evasion)
/**
 * ¿Le queda turno esta ronda? El jugador juega su turno con el mecha (el piloto comparte esas acciones, p. 74);
 * el piloto a pie solo tiene turno propio si su mecha ya no está. Drones y desplegables no tienen turno.
 */
export const remainingIn = (s: CombatState) => (c: Combatant) => {
  if (c.kind === 'drone' || c.kind === 'object') return false
  // Refuerzos sin desplegar y NPC que el GM todavía no mostró: fuera de la iniciativa hasta que aparezcan
  if (!c.deployed || (c.kind === 'npc' && !c.revealed)) return false
  if (c.kind === 'pilot') { const m = s.combatants.find(x => x.id === c.linkId); return alive(c) && !c.mounted && (!m || !alive(m)) && c.turnsThisRound < 1 }
  if (!alive(c)) return false
  if (c.turnsThisRound < c.activations) return true
  return specOpsExtraAvailable(s, c)
}
/**
 * COORDINATED CARNAGE (SPEC OPS, Dustgrave p. 84): cuando todos los Spec Ops tomaron sus turnos, uno solo (el que
 * elija el GM) puede tomar un turno extra en el orden habitual. El GM también puede descartarlo.
 */
export function specOpsExtraAvailable(s: CombatState, c: Combatant) {
  if (c.group?.kind !== 'specops' || s.specOpsExtraRound === s.round) return false
  const team = s.combatants.filter(x => x.group?.kind === 'specops' && x.deployed && alive(x) && (x.kind !== 'npc' || x.revealed))
  return team.every(x => x.turnsThisRound >= x.activations)
}
export const canAct = (c: Combatant) => !hasCond(c, 'stunned') && !hasStatus(c, 'shut_down') && !hasStatus(c, 'destroyed') && !hasStatus(c, 'down_and_out')
/** Es el turno de este combatiente (o del mecha/piloto vinculado, que comparten acciones). */
export const onTurn = (r: Run, c: Combatant) => !!r.s.turn && (r.s.turn.actorId === c.id || r.s.turn.actorId === c.linkId)
export const grappling = (r: Run, c: Combatant) => (r.s.grapples ?? []).filter(g => g.attackerId === c.id || g.defenderId === c.id)

export function canReact(r: Run, c: Combatant, name: string) {
  if (!alive(c) || !canAct(c) || hasCond(c, 'jammed')) return false            // JAMMED: sin reacciones (p. 78)
  if (c.braceUntilTurn !== null) return false                                      // BRACE: sin reacciones hasta el fin de su próximo turno (p. 73)
  if (c.reactionsUsed.includes(name)) return false                                 // cada reacción 1/ronda (p. 73)
  if (c.lastReactionTurn === r.s.turnSeq) return false                             // una reacción por turno (p. 61)
  if (grappling(r, c).length) return false                                         // GRAPPLE: sin reacciones (p. 69)
  if (c.kind === 'object') return false
  return true
}
export function useReaction(r: Run, c: Combatant, name: string) { c.reactionsUsed.push(name); c.lastReactionTurn = r.s.turnSeq; delStatus(c, 'hidden') }

// ============================================================ economía de acciones (p. 61, 68)
export type Cost = 'quick' | 'full' | 'free' | 'protocol' | 'reaction' | 'none'
const markProtocol = (c: Combatant, name: string) => {
  const names = c.protocolsUsed?.turn === c.turnCount ? c.protocolsUsed.names : []
  c.protocolsUsed = { turn: c.turnCount, names: [...names, name] }
}
/**
 * Protocolo olvidado: el GM lo activa después del inicio del turno, o con el turno ya terminado y hasta que empiece el
 * próximo. DECISIÓN DEL PROYECTO, no regla oficial (el libro: solo al inicio del turno). Se mantiene "each Protocol can
 * only be taken once per turn". El efecto corre desde ahora: no recalcula lo que ya pasó.
 */
function spendRetro(r: Run, c: Combatant, name: string) {
  const mine = onTurn(r, c)
  if (!alive(c)) fail(`${c.name} está fuera de combate`)
  if (!mine && c.turnCount < 1) fail(`${c.name} todavía no tuvo un turno`)
  if (mine && r.s.turn!.braceRestricted) fail('Después de BRACE solo podés tomar una acción rápida (p. 73)')
  if (c.protocolsUsed?.turn === c.turnCount && c.protocolsUsed.names.includes(name)) fail(`${c.name} ya usó ese protocolo en su turno`)
  if (mine) r.s.turn!.actions.push(name)
  markProtocol(c, name)
  r.log('gm', `El GM le permite a ${c.name} un protocolo fuera del inicio del turno (retroactivo): el efecto corre desde ahora.`, { actorId: c.id })
}
export function spend(r: Run, c: Combatant, name: string, cost: Cost, force = false) {
  if (cost === 'none' || cost === 'reaction') return
  const turn = r.s.turn
  if (cost === 'protocol' && r.retro) return spendRetro(r, c, name)
  if (force && r.gm) { if (turn && onTurn(r, c)) turn.actions.push(name); return }
  if (!turn || !onTurn(r, c)) fail(`No es el turno de ${c.name}`)
  if (c.kind === 'pc' && c.mounted === false) fail(`${c.name} no tiene a su piloto adentro (p. 74)`)
  if (!canAct(c)) fail(`${c.name} está ${hasStatus(c, 'shut_down') ? 'SHUT DOWN' : 'STUNNED'}: no puede actuar (p. 78)`)
  const t = turn!
  // LEGION (Enhanced Combat p. 66): una sola acción rápida, y solo BOOST, SKIRMISH u OVERWATCH (COMMANDOS suma LOCK ON)
  if (c.group?.kind === 'legion' && (cost === 'quick' || cost === 'full')) {
    const ok = ['BOOST', 'SKIRMISH', ...(c.group.commandos ? ['QUICK TECH: lock_on'] : [])]
    if (cost === 'full' || !ok.includes(name)) fail(`LEGION: cada Legionnaire solo puede BOOST, SKIRMISH u OVERWATCH${c.group.commandos ? ' (y LOCK ON por COMMANDOS)' : ''}. El GM puede forzarlo.`)
    if (t.quickUsed >= 1) fail('LEGION: cada Legionnaire hace una sola acción rápida por turno. El GM puede forzarlo.')
  }
  if (t.braceRestricted && cost !== 'quick') fail('Después de BRACE solo podés tomar una acción rápida (p. 73)')
  if (t.braceRestricted && (t.quickUsed >= 1)) fail('Después de BRACE solo podés tomar una acción rápida (p. 73)')
  if (cost === 'protocol' && (t.moved || t.quickUsed || t.fullUsed)) fail('Los protocolos se activan al inicio del turno (p. 73)')
  if (cost === 'protocol') markProtocol(c, name)
  if (cost === 'free' || cost === 'protocol') { t.actions.push(name); return }
  const dup = t.actions.includes(name)
  if (cost === 'full') {
    if (t.fullUsed || t.quickUsed > 0) fail('Ya no te queda una acción completa: dos rápidas o una completa por turno (p. 61)')
    if (dup) fail(`Ya tomaste ${name} este turno (p. 68)`)
    t.fullUsed = true
  } else if (!dup && !t.fullUsed && t.quickUsed < 2) t.quickUsed++
  else if (t.overchargeFree > 0) t.overchargeFree--
  else fail(dup ? `Ya tomaste ${name} este turno; con OVERCHARGE podés repetir una acción rápida (p. 68, 73)` : 'No te quedan acciones rápidas (p. 61)')
  t.actions.push(name)
}

// ============================================================ tiradas
export function check(r: Run, c: Combatant, skill: 'hull' | 'agi' | 'sys' | 'eng', target: number, opts: { save?: boolean; acc?: number; label?: string } = {}) {
  if ((skill === 'hull' || skill === 'agi') && (hasCond(c, 'stunned') || hasStatus(c, 'shut_down'))) {
    r.log('save', `${c.name}: ${opts.label ?? SKILL_NAMES[skill]} — falla automáticamente (STUNNED, p. 78).`, { actorId: c.id })
    return { success: false, total: 0, auto: true }
  }
  let net = opts.acc ?? 0
  if (hasCond(c, 'impaired')) net -= 1                                               // IMPAIRED: +1 dificultad (p. 78)
  if (c.bolsterUntilTurn !== null) { net += 2; c.bolsterUntilTurn = null }           // BOLSTER: +2 accuracy (p. 69)
  const roll = rollCheck(r.rng, c.stats[skill], net, `${c.name}: ${opts.label ?? SKILL_NAMES[skill]}`)
  const success = roll.total >= target
  r.log(opts.save ? 'save' : 'check', `${c.name}: ${opts.label ?? SKILL_NAMES[skill]} ${roll.total} (d20 ${roll.d20} ${fmtSigned(c.stats[skill])}${roll.acc.dice.length ? ` ${fmtAcc(roll.acc)}` : ''}) vs ${target} → ${success ? 'éxito' : 'falla'}`, { actorId: c.id, rolls: roll })
  return { success, total: roll.total, auto: false }
}
export const fmtSigned = (n: number) => (n >= 0 ? `+${n}` : `${n}`)
export const fmtAcc = (a: { net: number; dice: number[]; bonus: number }) => `${a.net > 0 ? 'acc' : 'dif'} ${a.dice.join('/')}→${fmtSigned(a.bonus)}`


// ============================================================ acciones
export type Handler = (r: Run, act: any) => void

export const actor = (r: Run, act: any) => { const c = r.get(act.id); r.control(c); return c }
export const inSensors = (r: Run, a: Combatant, x: Combatant) => { const d = r.t.between(a, x); return d === null || d <= a.stats.sensors }

/** SQUAD (Core p. 323): no puede hacer GRAPPLE ni RAM (SPREAD OUT) y es inmune a ambos (STRENGTH IN NUMBERS). El GM puede forzarlo. */
export function squadBlocks(r: Run, a: Combatant, x: Combatant, what: 'RAM' | 'GRAPPLE', act: any) {
  if (act.force && r.gm) return
  if (a.squad) fail(`${a.name} es un SQUAD: no puede hacer ${what} (SPREAD OUT, p. 323)`)
  if (x.immune.some(i => i.toLowerCase() === what.toLowerCase())) fail(`${x.name} es inmune a ${what}${x.squad ? ' (STRENGTH IN NUMBERS, p. 323)' : ''}`)
}
export const immuneKnockback = (x: Combatant) => rooted(x) || x.immune.some(i => i.toLowerCase() === 'knockback')

/** Momento que cuenta para una frecuencia: la ronda, el turno en curso (de cualquiera) o la escena. */
const freqAt = (r: Run, f: AbilityFreq) => f.per === 'round' ? `r${r.s.round}` : f.per === 'turn' ? `t${r.s.turn?.seq ?? `r${r.s.round}`}` : 'scene'
/** 1/round, 2/round, 1/turn, 1/scene (p. 61: "1/round" = una vez por ronda). */
export function freqCheck(r: Run, a: Combatant, key: string, f: AbilityFreq, label: string) {
  const u = a.freqUsed?.[key]
  if (u && u.at === freqAt(r, f) && u.n >= f.n) fail(`${label}: ${f.n}/${f.per === 'round' ? 'round' : f.per === 'turn' ? 'turn' : 'scene'}`)
}
export function freqMark(r: Run, a: Combatant, key: string, f: AbilityFreq) {
  const at = freqAt(r, f), u = a.freqUsed?.[key]
  a.freqUsed = { ...(a.freqUsed ?? {}), [key]: { at, n: u && u.at === at ? u.n + 1 : 1 } }
}

/** EFFICIENT (frames variantes de Enhanced Combat): al final de la escena en que se usó el core, se recupera 1 CP. */
export function efficientRegain(r: Run) {
  for (const c of r.s.combatants) {
    const core = c.systems.find(x => x.kind === 'core')
    if (c.kind === 'pc' && !c.cp && c.usedRound?.core !== undefined && core?.tags.some(t => t.id === 'tg_efficient')) { c.cp = true; r.log('status', `${c.name} recupera 1 CP (EFFICIENT).`, { actorId: c.id }) }
  }
}
