/**
 * Rules Engine de combate de Lancer. Funciones puras sobre CombatState: (estado, acción, contexto) → (estado nuevo, eventos).
 * No conoce HTTP, SQLite ni Supabase. Toda regla lleva su página del Lancer Core Rulebook (numeración impresa).
 * Lo que no está en el manual se marca como DECISIÓN (de diseño del proyecto) o INFERENCIA.
 */
import { computeFog } from './fog'
import type { CombatContext, CombatViewer } from '@vtt/core'
import { d3, die, parseDice, rollAccuracy, rollCheck, rollDamage, type Rng } from './dice'
import { buildDeployed, buildSection, tagOf } from './build'
import { automationFor } from './automations'
import { Tactical, alive, cellOf, parse, type Cover } from './geo'
import { CONDITIONS, STATUSES, type Combatant, type CombatState, type ConditionId, type DamagePacket, type DamagePart, type DamageType, type Pending, type Side, type StatusId, type TurnState, type WeaponState } from './types'

export class RuleError extends Error { statusCode = 400 }
const fail = (msg: string): never => { throw new RuleError(msg) }
const forbid = (msg: string): never => { throw Object.assign(new RuleError(msg), { statusCode: 403 }) }

const CONDITION_NAMES: Record<ConditionId, string> = { immobilized: 'IMMOBILIZED', impaired: 'IMPAIRED', jammed: 'JAMMED', lock_on: 'LOCK ON', shredded: 'SHREDDED', slowed: 'SLOWED', stunned: 'STUNNED' }
const STATUS_NAMES: Record<StatusId, string> = { exposed: 'EXPOSED', hidden: 'HIDDEN', invisible: 'INVISIBLE', prone: 'PRONE', shut_down: 'SHUT DOWN', destroyed: 'DESTRUIDO', braced: 'BRACE', down_and_out: 'DOWN AND OUT' }
const SKILL_NAMES: Record<string, string> = { hull: 'HULL', agi: 'AGILITY', sys: 'SYSTEMS', eng: 'ENGINEERING' }

export function newCombatState(input: { name: string; combatants: Combatant[]; encounterId?: string | null; mapId?: string | null; sitrepId?: string; gmNotes?: string }): CombatState {
  return {
    version: 1, name: input.name, phase: 'setup', round: 0, nextSide: 'player', lastSide: null, turn: null, turnSeq: 0,
    combatants: input.combatants, pending: [], log: [], logSeq: 0,
    settings: { dangerousDamageType: 'Kinetic', showNpcNumbers: false, autoMeltdownSaves: true },
    encounterId: input.encounterId ?? null, mapId: input.mapId ?? null, sitrepId: input.sitrepId, gmNotes: input.gmNotes
  }
}

// ============================================================ contexto de una aplicación
class Run {
  readonly t: Tactical
  readonly events: any[] = []
  constructor(readonly s: CombatState, readonly ctx: CombatContext) { this.t = new Tactical(ctx.map, s) }
  get rng(): Rng { return this.ctx.rng }
  get gm() { return this.ctx.viewer.role === 'gm' }
  log(kind: string, text: string, extra: { actorId?: string; gmOnly?: boolean; rolls?: any } = {}) {
    const actor = extra.actorId ? this.s.combatants.find(c => c.id === extra.actorId) : undefined
    const gmOnly = extra.gmOnly ?? (actor ? actor.kind === 'npc' && !actor.revealed : false)
    const e = { seq: ++this.s.logSeq, at: this.ctx.now, round: this.s.round, kind, text, ...(extra.actorId ? { actorId: extra.actorId } : {}), ...(gmOnly ? { gmOnly } : {}), ...(extra.rolls ? { rolls: extra.rolls } : {}) }
    this.s.log.push(e); if (this.s.log.length > 3000) this.s.log.splice(0, this.s.log.length - 3000)
    this.events.push(e)
  }
  get(id: string) { const c = this.s.combatants.find(x => x.id === id); if (!c) fail('Combatiente no encontrado'); return c! }
  control(c: Combatant) { if (!this.gm && c.controller !== this.ctx.viewer.userId) forbid(`No controlás a ${c.name}`) }
}

// ============================================================ utilidades de estado
const hasCond = (c: Combatant, id: ConditionId) => c.conditions.some(x => x.id === id)
const hasStatus = (c: Combatant, id: StatusId) => c.statuses.includes(id)
const isMech = (c: Combatant) => c.stats.heatcap > 0
function addCond(r: Run, c: Combatant, id: ConditionId, until: 'next' | 'manual' = 'next', source?: string) {
  if (c.immune.some(x => x.toLowerCase() === id.replace('_', ' ') || x.toLowerCase() === CONDITION_NAMES[id].toLowerCase())) { r.log('info', `${c.name} es inmune a ${CONDITION_NAMES[id]}.`, { actorId: c.id }); return }
  const until2 = until === 'next' ? c.turnCount + 1 : null
  const cur = c.conditions.find(x => x.id === id)
  if (cur) { if (cur.untilEndOfTurn !== null && (until2 === null || until2 > cur.untilEndOfTurn)) cur.untilEndOfTurn = until2 }
  else c.conditions.push({ id, untilEndOfTurn: until2, ...(source ? { source } : {}) })
}
const delCond = (c: Combatant, id: ConditionId) => { c.conditions = c.conditions.filter(x => x.id !== id) }
const addStatus = (c: Combatant, id: StatusId) => { if (!c.statuses.includes(id)) c.statuses.push(id) }
const delStatus = (c: Combatant, id: StatusId) => { c.statuses = c.statuses.filter(x => x !== id) }
/** DANGER ZONE (p. 81): calor ≥ la mitad del HEAT CAP. */
export const dangerZone = (c: Combatant) => isMech(c) && c.heat >= c.stats.heatcap / 2
/** STUNNED: EVASION máxima 5 (p. 78). */
const evasionOf = (c: Combatant) => (hasCond(c, 'stunned') || hasStatus(c, 'shut_down') ? Math.min(5, c.stats.evasion) : c.stats.evasion)
/**
 * ¿Le queda turno esta ronda? El jugador juega su turno con el mecha (el piloto comparte esas acciones, p. 74);
 * el piloto a pie solo tiene turno propio si su mecha ya no está. Drones y desplegables no tienen turno.
 */
const remainingIn = (s: CombatState) => (c: Combatant) => {
  if (c.kind === 'drone' || c.kind === 'object') return false
  // Refuerzos sin desplegar y NPC que el GM todavía no mostró: fuera de la iniciativa hasta que aparezcan
  if (!c.deployed || (c.kind === 'npc' && !c.revealed)) return false
  if (c.kind === 'pilot') { const m = s.combatants.find(x => x.id === c.linkId); return alive(c) && !c.mounted && (!m || !alive(m)) && c.turnsThisRound < 1 }
  return alive(c) && c.turnsThisRound < c.activations
}
const canAct = (c: Combatant) => !hasCond(c, 'stunned') && !hasStatus(c, 'shut_down') && !hasStatus(c, 'destroyed') && !hasStatus(c, 'down_and_out')
/** Es el turno de este combatiente (o del mecha/piloto vinculado, que comparten acciones). */
const onTurn = (r: Run, c: Combatant) => !!r.s.turn && (r.s.turn.actorId === c.id || r.s.turn.actorId === c.linkId)
const grappling = (r: Run, c: Combatant) => (r.s.grapples ?? []).filter(g => g.attackerId === c.id || g.defenderId === c.id)

function canReact(r: Run, c: Combatant, name: string) {
  if (!alive(c) || !canAct(c) || hasCond(c, 'jammed')) return false            // JAMMED: sin reacciones (p. 78)
  if (c.braceUntilTurn !== null) return false                                      // BRACE: sin reacciones hasta el fin de su próximo turno (p. 73)
  if (c.reactionsUsed.includes(name)) return false                                 // cada reacción 1/ronda (p. 73)
  if (c.lastReactionTurn === r.s.turnSeq) return false                             // una reacción por turno (p. 61)
  if (grappling(r, c).length) return false                                         // GRAPPLE: sin reacciones (p. 69)
  if (c.kind === 'object') return false
  return true
}
function useReaction(r: Run, c: Combatant, name: string) { c.reactionsUsed.push(name); c.lastReactionTurn = r.s.turnSeq; delStatus(c, 'hidden') }

// ============================================================ economía de acciones (p. 61, 68)
type Cost = 'quick' | 'full' | 'free' | 'protocol' | 'reaction' | 'none'
function spend(r: Run, c: Combatant, name: string, cost: Cost, force = false) {
  if (cost === 'none' || cost === 'reaction') return
  const turn = r.s.turn
  if (force && r.gm) { if (turn && onTurn(r, c)) turn.actions.push(name); return }
  if (!turn || !onTurn(r, c)) fail(`No es el turno de ${c.name}`)
  if (c.kind === 'pc' && c.mounted === false) fail(`${c.name} no tiene a su piloto adentro (p. 74)`)
  if (!canAct(c)) fail(`${c.name} está ${hasStatus(c, 'shut_down') ? 'SHUT DOWN' : 'STUNNED'}: no puede actuar (p. 78)`)
  const t = turn!
  if (t.braceRestricted && cost !== 'quick') fail('Después de BRACE solo podés tomar una acción rápida (p. 73)')
  if (t.braceRestricted && (t.quickUsed >= 1)) fail('Después de BRACE solo podés tomar una acción rápida (p. 73)')
  if (cost === 'protocol' && (t.moved || t.quickUsed || t.fullUsed)) fail('Los protocolos se activan al inicio del turno (p. 73)')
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
function check(r: Run, c: Combatant, skill: 'hull' | 'agi' | 'sys' | 'eng', target: number, opts: { save?: boolean; acc?: number; label?: string } = {}) {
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
const fmtSigned = (n: number) => (n >= 0 ? `+${n}` : `${n}`)
const fmtAcc = (a: { net: number; dice: number[]; bonus: number }) => `${a.net > 0 ? 'acc' : 'dif'} ${a.dice.join('/')}→${fmtSigned(a.bonus)}`

// ============================================================ daño, calor, structure y stress (p. 67, 80–81)
const KEX: DamageType[] = ['Kinetic', 'Explosive', 'Energy']
const resists = (c: Combatant, type: string) => c.resist.some(x => { const v = x.toLowerCase(); return v === type.toLowerCase() || v === 'all' || v === 'all damage' })
const immuneTo = (c: Combatant, type: string) => c.immune.some(x => x.toLowerCase() === type.toLowerCase() || x.toLowerCase() === 'damage')
const halfUp = (n: number) => Math.ceil(n / 2)  // regla de oro II: redondear hacia arriba (p. 12)

/**
 * Orden del daño (p. 67): 1) tirada y aumentos (EXPOSED duplica), 2) ARMOR, 3) RESISTANCE y otras reducciones, 4) HP.
 * - AP y burn ignoran ARMOR; SHREDDED anula ARMOR y RESISTANCE (p. 78).
 * - BRACE: RESISTANCE a todo el daño, calor y burn del ataque (p. 73).
 * - Calor: no es daño, ignora ARMOR; sin HEAT CAP se recibe como daño de energía (p. 67).
 * - OVERSHIELD absorbe antes que el HP (p. 105).
 */
export function applyPacket(r: Run, c: Combatant, packet: DamagePacket, opts: { brace?: boolean; noMark?: boolean } = {}) {
  if (!alive(c)) return { hp: 0, heat: 0, burn: 0 }
  const shred = hasCond(c, 'shredded'), exposed = hasStatus(c, 'exposed')
  let parts: DamagePart[] = packet.parts.map(p => ({ ...p }))
  if (!isMech(c)) parts = parts.map(p => (p.type === 'Heat' ? { ...p, type: 'Energy' as DamageType, ap: true } : p))
  const notes: string[] = []
  // 1) EXPOSED
  if (exposed) for (const p of parts) if (KEX.includes(p.type)) p.amount *= 2
  if (exposed && parts.some(p => KEX.includes(p.type))) notes.push('EXPOSED ×2')
  // 2) ARMOR, una vez por fuente sobre el daño cinético/explosivo/energía no AP
  let armor = shred ? 0 : c.stats.armor
  if (armor > 0) for (const p of parts) { if (!KEX.includes(p.type) || p.ap || armor <= 0) continue; const a = Math.min(armor, p.amount); p.amount -= a; armor -= a }
  if (c.stats.armor && !shred && packet.parts.some(p => KEX.includes(p.type) && !p.ap)) notes.push(`ARMOR ${c.stats.armor}`)
  if (shred) notes.push('SHREDDED')
  // 3) RESISTANCE / BRACE / inmunidad
  for (const p of parts) {
    if (immuneTo(c, p.type)) { p.amount = 0; notes.push(`inmune a ${p.type}`); continue }
    if (!shred && (opts.brace || resists(c, p.type)) && p.amount > 0) { p.amount = halfUp(p.amount); notes.push(opts.brace ? 'BRACE (resistencia)' : `resiste ${p.type}`) }
  }
  const hpDmg = parts.filter(p => p.type !== 'Heat').reduce((a, p) => a + p.amount, 0)
  const heat = parts.filter(p => p.type === 'Heat').reduce((a, p) => a + p.amount, 0)
  const burn = parts.filter(p => p.type === 'Burn').reduce((a, p) => a + p.amount, 0)
  const desc = parts.filter(p => p.amount > 0).map(p => `${p.amount} ${p.type}${p.ap ? ' AP' : ''}`).join(' + ') || '0'
  r.log('damage', `${c.name} recibe ${desc}${notes.length ? ` (${[...new Set(notes)].join(', ')})` : ''} — ${packet.source}`, { actorId: c.id })
  if (burn > 0 && !opts.noMark) { c.burn += burn; r.log('status', `${c.name} marca ${burn} de burn (total ${c.burn}).`, { actorId: c.id }) }
  if (hpDmg > 0) takeHp(r, c, hpDmg)
  if (heat > 0 && alive(c)) addHeat(r, c, heat, packet.source)
  return { hp: hpDmg, heat, burn }
}

/** Resta HP; a 0 HP: 1 de structure, chequeo, HP al máximo y se aplica el excedente (p. 80). NPC de 1 structure: destruido (p. 281). */
function takeHp(r: Run, c: Combatant, amount: number) {
  if (c.kind === 'pilot') return pilotHp(r, c, amount)
  let left = amount
  if (c.overshield > 0) { const a = Math.min(c.overshield, left); c.overshield -= a; left -= a; if (a) r.log('info', `OVERSHIELD absorbe ${a}.`, { actorId: c.id }) }
  while (left > 0 && alive(c)) {
    if (left < c.hp) { c.hp -= left; left = 0; break }
    left -= c.hp; c.hp = 0
    c.structure -= 1
    if (c.structure <= 0) { c.structure = 0; destroy(r, c, 'llega a 0 STRUCTURE'); break }
    r.log('structure', `${c.name} pierde 1 STRUCTURE (quedan ${c.structure}).`, { actorId: c.id })
    structureCheck(r, c)
    if (!alive(c)) break
    c.hp = c.stats.hp
  }
}

/** Piloto a pie a 0 HP (p. 49): 1d6 — 6 vuelve a 1 HP; 2–5 DOWN AND OUT (STUNNED, EVASION 5); 1 muere. Más daño estando DOWN AND OUT: muere. */
function pilotHp(r: Run, c: Combatant, amount: number) {
  if (hasStatus(c, 'down_and_out')) return destroy(r, c, 'recibe daño estando DOWN AND OUT: muere')
  c.hp -= amount; if (c.hp > 0) return
  c.hp = 0
  const n = die(r.rng, 6, `${c.name}: piloto a 0 HP (6 = 1 HP, 2–5 Down and Out, 1 muere)`)
  if (n === 6) { c.hp = 1; return r.log('structure', `${c.name} [${n}]: se salva por poco, queda con 1 HP.`, { actorId: c.id }) }
  if (n === 1) return destroy(r, c, `[${n}] el piloto muere`)
  addStatus(c, 'down_and_out'); addCond(r, c, 'stunned', 'manual', 'down and out')
  r.log('structure', `${c.name} [${n}]: DOWN AND OUT — inconsciente y STUNNED; si recibe más daño, muere.`, { actorId: c.id })
}

function destroy(r: Run, c: Combatant, why: string, annihilate = false) {
  addStatus(c, 'destroyed'); delStatus(c, 'hidden'); delStatus(c, 'braced')
  c.hp = 0
  r.s.grapples = (r.s.grapples ?? []).filter(g => g.attackerId !== c.id && g.defenderId !== c.id)
  if (c.section) {
    const breach = { id: c.id, name: c.name, cells: [...c.section.cells], height: c.section.breach }
    r.s.breaches = [...(r.s.breaches ?? []).filter(b => b.id !== c.id), breach]; c.cell = null
    return r.log('destroyed', `${c.name} queda destruida: ${breach.height ? `se abre un hueco de H${breach.height} desde el suelo (por debajo se pasa y se ve; arriba sigue la estructura)` : 'esa parte de la estructura desaparece'}.`, { actorId: c.id })
  }
  if (c.kind === 'drone' || c.kind === 'object' || c.kind === 'pilot') { c.cell = null; return r.log('destroyed', `${c.name} queda fuera de combate (${why}).`, { actorId: c.id }) }
  const pilot = c.linkId ? r.s.combatants.find(x => x.id === c.linkId && x.kind === 'pilot') : undefined
  if (annihilate) {
    c.cell = null
    if (pilot && pilot.mounted) { addStatus(pilot, 'destroyed'); r.log('destroyed', `${pilot.name} estaba adentro: muere en la fusión (p. 81).`, { actorId: pilot.id }) }
  } else if (pilot && pilot.mounted) r.log('info', `${pilot.name} puede salir del mecha destruido (DISMOUNT o EJECT, p. 80).`, { actorId: c.id })
  r.log('destroyed', `${c.name} queda DESTRUIDO (${why}).${annihilate ? ' No quedan restos.' : ' Los restos dan cobertura dura y son terreno difícil (p. 82).'}`, { actorId: c.id })
}

/** Tabla de daño de STRUCTURE (p. 80): 1d6 por cada structure marcado, vale el más bajo. */
function structureCheck(r: Run, c: Combatant) {
  const marked = c.stats.structure - c.structure
  const dice = Array.from({ length: Math.max(1, marked) }, () => die(r.rng, 6, `${c.name}: tabla de STRUCTURE`)), low = Math.min(...dice), ones = dice.filter(x => x === 1).length
  const roll = `[${dice.join(', ')}] → ${low}`
  flyingNotice(r, c, 'STRUCTURE')
  if (ones >= 2) return destroy(r, c, `Crushing Hit ${roll}`)
  if (low >= 5) { addCond(r, c, 'impaired'); return r.log('structure', `Glancing Blow ${roll}: ${c.name} queda IMPAIRED hasta el fin de su próximo turno.`, { actorId: c.id }) }
  if (low >= 2) return systemTrauma(r, c, roll)
  directHit(r, c, roll)
}
function directHit(r: Run, c: Combatant, roll: string) {
  if (c.structure >= 3) { addCond(r, c, 'stunned'); return r.log('structure', `Direct Hit ${roll}: ${c.name} queda STUNNED hasta el fin de su próximo turno.`, { actorId: c.id }) }
  if (c.structure === 2) {
    const ok = check(r, c, 'hull', 10, { label: 'Direct Hit: chequeo de HULL' }).success
    if (ok) { addCond(r, c, 'stunned'); return r.log('structure', `Direct Hit ${roll}: supera el HULL; queda STUNNED hasta el fin de su próximo turno.`, { actorId: c.id }) }
    return destroy(r, c, `Direct Hit ${roll}, falló el HULL`)
  }
  destroy(r, c, `Direct Hit ${roll} con 1 STRUCTURE`)
}
function systemTrauma(r: Run, c: Combatant, roll: string) {
  const mounts = [...new Set(c.weapons.filter(w => !w.destroyed && !w.integrated && !(w.uses === 0)).map(w => w.mount))]
  const systems = c.systems.filter(s => !s.destroyed && (s.kind === 'system' || s.kind === 'tech') && !s.integrated && !(s.uses === 0))
  let kind: 'trauma_mount' | 'trauma_system' = d3Like(r) <= 3 ? 'trauma_mount' : 'trauma_system'
  if (kind === 'trauma_mount' && !mounts.length) kind = 'trauma_system'
  if (kind === 'trauma_system' && !systems.length) kind = 'trauma_mount'
  if ((kind === 'trauma_mount' && !mounts.length) || (kind === 'trauma_system' && !systems.length)) return directHit(r, c, `${roll} (System Trauma sin armas ni sistemas válidos)`)
  const note = kind === 'trauma_mount' ? 'Elegí un montaje: se destruyen todas sus armas.' : 'Elegí un sistema: queda destruido.'
  c.pendingChoices.push({ id: `pc${r.s.logSeq + 1}`, kind, note })
  r.log('structure', `System Trauma ${roll}: ${c.name} — ${note} (p. 80)`, { actorId: c.id })
}
const d3Like = (r: Run) => die(r.rng, 6, 'System Trauma: 1–3 montaje, 4–6 sistema')

/** Calor (p. 81). Pasar el HEAT CAP: 1 stress, chequeo, se limpia el calor y se aplica el excedente. NPC de 1 stress: EXPOSED (p. 281). */
export function addHeat(r: Run, c: Combatant, amount: number, source: string) {
  // FAQ (p. 281): un Grunt que recibe calor externo queda destruido, sin fusión del reactor
  if (c.kind === 'npc' && (c.ref.templateIds ?? []).includes('npct_grunt') && amount > 0 && !/OVERCHARGE|SELF|OVERKILL/.test(source)) return destroy(r, c, `Grunt que recibe calor (${source}); FAQ p. 281`)
  if (!isMech(c)) return applyPacket(r, c, { parts: [{ type: 'Energy', amount, ap: true }], source: `${source} (calor como energía)` })
  if (hasStatus(c, 'shut_down')) { r.log('info', `${c.name} está SHUT DOWN: el calor se descarta (p. 72).`, { actorId: c.id }) }
  const before = dangerZone(c)
  c.heat += amount
  r.log('heat', `${c.name} toma ${amount} de calor (${c.heat}/${c.stats.heatcap}) — ${source}`, { actorId: c.id })
  while (c.heat > c.stats.heatcap && alive(c)) {
    c.heat -= c.stats.heatcap + 1
    if (c.kind === 'npc' && c.stats.stress <= 1) {
      addStatus(c, 'exposed')
      r.log('stress', `${c.name} supera su HEAT CAP: queda EXPOSED (NPC con 1 stress, p. 281).`, { actorId: c.id })
      continue
    }
    c.stress -= 1
    r.log('stress', `${c.name} pierde 1 STRESS (quedan ${Math.max(0, c.stress)}).`, { actorId: c.id })
    if (c.stress <= 0) { c.stress = 0; c.meltdownAtTurn = c.turnCount + 1; r.log('stress', `${c.name} llega a 0 STRESS: fusión del reactor al final de su próximo turno (p. 81).`, { actorId: c.id }); break }
    overheatCheck(r, c)
  }
  if (!before && dangerZone(c) && alive(c)) r.log('status', `${c.name} entra en la DANGER ZONE.`, { actorId: c.id })
}
function overheatCheck(r: Run, c: Combatant) {
  const marked = c.stats.stress - c.stress
  const dice = Array.from({ length: Math.max(1, marked) }, () => die(r.rng, 6, `${c.name}: tabla de sobrecalentamiento`)), low = Math.min(...dice), ones = dice.filter(x => x === 1).length
  const roll = `[${dice.join(', ')}] → ${low}`
  flyingNotice(r, c, 'STRESS')
  if (ones >= 2) { c.meltdownAtTurn = c.turnCount + 1; return r.log('stress', `Irreversible Meltdown ${roll}: el reactor de ${c.name} explota al final de su próximo turno.`, { actorId: c.id }) }
  if (low >= 5) { addCond(r, c, 'impaired'); return r.log('stress', `Emergency Shunt ${roll}: ${c.name} queda IMPAIRED hasta el fin de su próximo turno.`, { actorId: c.id }) }
  if (low >= 2) { addStatus(c, 'exposed'); return r.log('stress', `Destabilized Power Plant ${roll}: ${c.name} queda EXPOSED.`, { actorId: c.id }) }
  if (c.stress >= 3) { addStatus(c, 'exposed'); return r.log('stress', `Meltdown ${roll}: con ${c.stress} STRESS, ${c.name} queda EXPOSED.`, { actorId: c.id }) }
  if (c.stress === 2) {
    if (check(r, c, 'eng', 10, { label: 'Meltdown: chequeo de ENGINEERING' }).success) { addStatus(c, 'exposed'); return r.log('stress', `Meltdown ${roll}: supera el ENGINEERING; queda EXPOSED.`, { actorId: c.id }) }
    const n = die(r.rng, 6, `${c.name}: turnos hasta la fusión (1d6, la tira el GM)`); c.meltdownAtTurn = c.turnCount + n
    return r.log('stress', `Meltdown ${roll}: falla el ENGINEERING; el reactor explota en ${n} turnos suyos (1d6). Errata: se puede evitar repitiendo el chequeo de ENGINEERING como acción completa (p. 81).`, { actorId: c.id, gmOnly: true })
  }
  c.meltdownAtTurn = c.turnCount + 1
  r.log('stress', `Meltdown ${roll}: con 1 STRESS, el reactor de ${c.name} explota al final de su próximo turno.`, { actorId: c.id })
}

/** Fusión del reactor (p. 81) y SELF-DESTRUCT (p. 72): BURST 2, 4d6 explosivo, AGILITY save para la mitad. */
function meltdown(r: Run, c: Combatant) {
  const here = cellOf(c)
  const roll = rollDamage(r.rng, '4d6', {})
  r.log('destroyed', `¡El reactor de ${c.name} explota! BURST 2, ${roll.total} explosivo (4d6: ${roll.dice.join(', ')}).`, { actorId: c.id, gmOnly: false })
  const victims = here && r.t.hasMap ? r.s.combatants.filter(o => o.id !== c.id && alive(o) && o.cell && (r.t.between(c, o) ?? 99) <= 2) : []
  destroy(r, c, 'fusión del reactor', true)
  for (const v of victims) {
    // REGLA DE LA MESA: el manual pide un AGILITY save sin número (p. 81); acá se tira un AGILITY check contra 10 (p. 13).
    const ok = r.s.settings.autoMeltdownSaves ? check(r, v, 'agi', 10, { label: 'AGILITY check (explosión del reactor)' }).success : false
    applyPacket(r, v, { parts: [{ type: 'Explosive', amount: ok ? halfUp(roll.total) : roll.total, ap: false }], source: `explosión de ${c.name}` })
  }
  if (!r.t.hasMap) r.log('info', 'Sin mapa: el GM aplica el daño de la explosión a quienes estén a 2 casillas.')
}

// ============================================================ turnos (p. 60)
function sideHasTurns(s: CombatState, side: Side) { return s.combatants.some(c => c.side === side && remainingIn(s)(c)) }
function nextSideAfter(s: CombatState, last: Side): Side {
  const other: Side = last === 'player' ? 'hostile' : 'player'
  return sideHasTurns(s, other) ? other : last
}

function startTurn(r: Run, c: Combatant, force: boolean) {
  const s = r.s
  if (s.phase !== 'active') fail('El combate no empezó')
  if (s.turn) fail(`Todavía está el turno de ${r.get(s.turn.actorId).name}`)
  if (!alive(c)) fail(`${c.name} no puede tomar turnos`)
  if (!remainingIn(s)(c)) fail(`${c.name} ya tomó ${c.activations > 1 ? 'todos sus turnos' : 'su turno'} esta ronda`)
  if (!force && c.side !== s.nextSide) fail(`Ahora elige el bando ${s.nextSide === 'player' ? 'de los jugadores' : 'hostil'} (p. 60)`)
  if (!r.gm && c.side !== 'player') forbid('Solo el GM inicia turnos hostiles')
  s.turnSeq++
  c.turnCount++; c.turnsThisRound++; c.reactionsUsed = []
  const stuck = hasCond(c, 'immobilized') || !canAct(c) || grappleHeld(r, c)
  const turn: TurnState = {
    actorId: c.id, seq: s.turnSeq, side: c.side, standardLeft: stuck ? 0 : c.stats.speed, boostLeft: 0, moved: false,
    quickUsed: 0, fullUsed: false, actions: [], techOptions: [], overchargeFree: 0, overcharged: false, disengaged: false,
    braceRestricted: c.braceUntilTurn === c.turnCount, knockback: {}
  }
  s.turn = turn
  r.log('turn', `Turno de ${c.name}${c.activations > 1 ? ` (${c.turnsThisRound}/${c.activations})` : ''}.`, { actorId: c.id })
  if (turn.braceRestricted) { turn.standardLeft = 0; r.log('info', `${c.name} viene de BRACE: solo una acción rápida, sin mover ni sobrecargar (p. 73).`, { actorId: c.id }) }
  // Recharge (p. 281): una tirada por NPC al inicio de su turno
  const pend = [...c.weapons, ...c.systems].filter(x => x.recharge !== null && !x.charged && !x.destroyed)
  if (pend.length) {
    const n = die(r.rng, 6, `${c.name}: Recharge`), ok = pend.filter(x => n >= (x.recharge ?? 7))
    ok.forEach(x => { x.charged = true })
    r.log('recharge', `${c.name}: Recharge ${n}${ok.length ? ` — recarga ${ok.map(x => x.name).join(', ')}` : ' — nada'}.`, { actorId: c.id })
  }
  if (c.meltdownAtTurn !== null) r.log('stress', `${c.name}: el reactor explota al final del turno ${c.meltdownAtTurn - c.turnCount === 0 ? 'actual' : `en ${c.meltdownAtTurn - c.turnCount} turnos`}.`, { actorId: c.id })
}

function endTurn(r: Run) {
  const s = r.s
  if (!s.turn) fail('No hay un turno en curso')
  if (s.pending.length) fail('Hay reacciones pendientes de resolver')
  const c = r.get(s.turn!.actorId)
  // Efectos de fin de turno (p. 68): terreno peligroso, burn, fusión, expiraciones
  if (alive(c) && c.cell && !c.flying && r.t.marks(c.cell).includes('dangerous')) dangerousCheck(r, c)
  if (alive(c) && c.flying && !c.hover && !s.turn!.moved) r.log('flight', `${c.name} vuela y no se movió este turno: empieza a caer (p. 63). La caída la resuelve el GM.`, { actorId: c.id })
  if (alive(c) && c.flying && (hasCond(c, 'immobilized') || hasCond(c, 'stunned'))) r.log('flight', `${c.name} vuela pero no puede moverse: empieza a caer (p. 63). La caída la resuelve el GM.`, { actorId: c.id })
  if (alive(c) && c.burn > 0) {
    if (check(r, c, 'eng', 10, { label: `Burn ${c.burn}: chequeo de ENGINEERING` }).success) { c.burn = 0; r.log('status', `${c.name} apaga el burn.`, { actorId: c.id }) }
    else applyPacket(r, c, { parts: [{ type: 'Burn', amount: c.burn, ap: true }], source: 'burn marcado' }, { noMark: true })
  }
  if (alive(c) && c.meltdownAtTurn !== null && c.meltdownAtTurn <= c.turnCount) meltdown(r, c)
  const expired = c.conditions.filter(x => x.untilEndOfTurn !== null && x.untilEndOfTurn <= c.turnCount)
  if (expired.length) { c.conditions = c.conditions.filter(x => !expired.includes(x)); r.log('status', `${c.name}: termina ${expired.map(x => CONDITION_NAMES[x.id]).join(', ')}.`, { actorId: c.id }) }
  if (c.bolsterUntilTurn !== null && c.bolsterUntilTurn <= c.turnCount) c.bolsterUntilTurn = null
  if (c.braceUntilTurn !== null && c.braceUntilTurn <= c.turnCount) { c.braceUntilTurn = null; delStatus(c, 'braced') }
  s.lastSide = s.turn!.side
  s.turn = null
  if (!s.combatants.some(remainingIn(s))) {
    s.round++
    for (const x of s.combatants) x.turnsThisRound = 0
    s.nextSide = nextSideAfter(s, s.lastSide)
    r.log('round', `Ronda ${s.round}. Empieza el bando ${s.nextSide === 'player' ? 'de los jugadores' : 'hostil'} (p. 60).`)
  } else s.nextSide = nextSideAfter(s, s.lastSide)
}

/** Terreno peligroso (p. 62): ENGINEERING; si falla, 5 de daño. Una vez por ronda. */
function dangerousCheck(r: Run, c: Combatant) {
  if (c.dangerousCheckedRound === r.s.round) return
  c.dangerousCheckedRound = r.s.round
  if (!check(r, c, 'eng', 10, { label: 'Terreno peligroso: ENGINEERING' }).success) {
    const type = r.s.settings.dangerousDamageType
    applyPacket(r, c, { parts: [{ type, amount: 5, ap: type === 'Burn' }], source: 'terreno peligroso' })
  }
}

// ============================================================ movimiento (p. 62–63, 69)
function doMove(r: Run, c: Combatant, to: string, kind: 'standard' | 'boost', path?: string[], altitude?: number) {
  void kind
  const t = r.s.turn!
  if (!r.t.hasMap) { t.moved = true; r.log('move', `${c.name} se mueve.`, { actorId: c.id }); return }
  if (!c.cell) fail(`${c.name} no está en el mapa`)
  let budget = t.standardLeft + t.boostLeft
  if (c.kind === 'pilot') budget = Math.min(budget, c.stats.speed)   // el piloto usa el movimiento del turno con su propio SPEED
  const reach = r.t.reachable(c, budget, { disengage: t.disengaged })
  const node = reach.get(to)
  if (!node) fail('No llegás a esa casilla (movimiento, obstrucciones o enganche)')
  if (!node!.end) fail('No podés terminar el movimiento en una casilla ocupada (p. 62)')
  const route = path ?? r.t.path(reach, to)
  let cost = node!.cost
  // vuelo: subir o bajar también cuesta; vale el mayor entre lo horizontal y lo vertical (INFERENCIA sobre p. 63)
  const alt = c.flying && altitude !== undefined ? Math.max(0, Math.round(altitude)) : c.altitude ?? 0
  if (c.flying) cost = Math.max(cost, Math.abs(alt - (c.altitude ?? 0)))
  if (cost > budget) fail(`No te alcanza el movimiento (${cost} > ${budget})`)
  if (cost === 0 && to === c.cell) fail('Elegí otra casilla o cambiá la altura')
  const shown = cost
  const fromStd = Math.min(cost, t.standardLeft); t.standardLeft -= fromStd; cost -= fromStd; t.boostLeft -= cost
  const prevCell = c.cell
  c.cell = to; t.moved = true
  if (c.flying) c.altitude = alt
  r.log('move', `${c.name} se mueve ${shown} (${route.length - 1} casillas${c.flying ? `, vuela a altura ${alt}` : ''})${node!.stop ? ' y queda ENGAGED: se detiene (p. 62)' : ''}.`, { actorId: c.id })
  if (c.flying && alt > 10) r.log('flight', `${c.name} está a más de 10 casillas sobre la superficie: solo puede moverse y hacer BOOST, sin reacciones (p. 63).`, { actorId: c.id })
  if (!c.flying) for (const k of route.slice(1)) if (r.t.marks(k).includes('dangerous')) { dangerousCheck(r, c); break }
  dragGrappled(r, c, prevCell!)
  if (node!.stop) { t.standardLeft = 0; t.boostLeft = 0 }
}

/** Oportunidades de OVERWATCH al empezar a moverse dentro de la THREAT de un hostil (p. 73). */
function overwatchOpportunities(r: Run, mover: Combatant) {
  if (!r.t.hasMap || !mover.cell || hasStatus(mover, 'hidden') || r.s.turn?.disengaged) return []
  const out: { combatantId: string; weaponKeys: string[] }[] = []
  for (const o of r.s.combatants) {
    if (o.side === mover.side || !alive(o) || !o.cell || !canReact(r, o, 'overwatch')) continue
    const d = r.t.between(o, mover); if (d === null) continue
    const keys = o.weapons.filter(w => usable(w) && !tagOf(w.tags, 'tg_ordnance') && w.size !== 'Superheavy' && d <= threatOf(w)).map(w => w.key)
    if (keys.length && r.t.sightBetween(o, mover).los) out.push({ combatantId: o.id, weaponKeys: keys })
  }
  return out
}

// ============================================================ ataques (p. 64–67, 70–71, 104–105)
const usable = (w: WeaponState) => !w.destroyed && w.loaded && w.charged && w.uses !== 0
const rangeOf = (w: WeaponState, type: string) => w.range.find(x => x.type === type)?.val
const isMelee = (w: WeaponState) => /melee/i.test(w.wtype)
/** THREAT por defecto 1 (p. 64). */
const threatOf = (w: WeaponState) => Number(rangeOf(w, 'Threat') ?? 1)
const patternOf = (w: WeaponState) => w.range.find(x => ['Blast', 'Burst', 'Cone', 'Line'].includes(x.type))

interface AttackSpec { weapon: string; targets: string[]; center?: string; aim?: string; damageType?: string; aux?: boolean }
interface AttackOpts { acc?: number; diff?: number; consumeLockOn?: boolean; bonusDamage?: { type: string; val: string | number }[]; ignoreRange?: boolean }

function attackAccuracy(r: Run, a: Combatant, target: Combatant, w: WeaponState | null, kind: 'melee' | 'ranged' | 'tech', cover: Cover, opts: AttackOpts) {
  const why: string[] = [], parts: { label: string; v: number; auto: boolean }[] = []
  let net = 0
  const add = (v: number, label: string, auto = true) => { if (!v) return; net += v; parts.push({ label, v, auto }); why.push(v > 0 ? (v === 1 ? label : `${fmtSigned(v)} ${label}`) : (v === -1 ? label : `${v} ${label}`)) }
  if (opts.acc) { net += opts.acc; why.push(`+${opts.acc} acc manual`) }
  if (opts.diff) { net -= opts.diff; why.push(`+${opts.diff} dif manual`) }
  if (w) {
    if (w.accuracy) add(w.accuracy, 'acc del arma')
    if (tagOf(w.tags, 'tg_accurate')) add(1, 'ACCURATE')
    if (tagOf(w.tags, 'tg_inaccurate')) add(-1, 'INACCURATE')
  }
  if (hasCond(a, 'impaired')) add(-1, 'IMPAIRED')
  if (kind === 'ranged' && r.t.engagedWith(a).length) add(-1, 'ENGAGED')
  if (kind === 'ranged' && !(w && tagOf(w.tags, 'tg_seeking'))) {
    if (cover === 'soft') add(-1, 'cobertura blanda')
    if (cover === 'hard') add(-2, 'cobertura dura')
  }
  if (hasStatus(target, 'prone') && kind !== 'tech') add(1, 'objetivo PRONE')
  if (target.braceUntilTurn !== null) add(-1, 'objetivo con BRACE')
  const lock = hasCond(target, 'lock_on') && opts.consumeLockOn !== false
  if (lock) add(1, 'consume LOCK ON')
  return { net, why, lock, parts }
}

/** Valida y resuelve un ataque con un arma contra uno o más objetivos. Devuelve los impactos (el daño se aplica después). */
function resolveWeaponAttack(r: Run, a: Combatant, w: WeaponState, spec: AttackSpec, opts: AttackOpts, mode: string) {
  const targets = spec.targets.map(id => r.get(id))
  if (!targets.length) fail('Elegí al menos un objetivo')
  if (!usable(w)) fail(`${w.name} no se puede usar (${w.destroyed ? 'destruida' : !w.loaded ? 'sin recargar (LOADING)' : !w.charged ? 'sin recargar (Recharge)' : 'sin usos (LIMITED)'})`)
  if (hasCond(a, 'jammed')) fail(`${a.name} está JAMMED: solo IMPROVISED ATTACK, GRAPPLE o RAM (p. 78)`)
  const melee = isMelee(w), pattern = patternOf(w)
  const smart = !!tagOf(w.tags, 'tg_smart'), arcing = !!tagOf(w.tags, 'tg_arcing'), seeking = !!tagOf(w.tags, 'tg_seeking')
  if (tagOf(w.tags, 'tg_ordnance')) {
    const t = r.s.turn
    if (mode === 'overwatch') fail('Las armas ORDNANCE no sirven para OVERWATCH (p. 105)')
    if (t && t.actorId === a.id && (t.moved || t.actions.length > 1)) fail('ORDNANCE: solo antes de moverte o tomar otra acción en el turno (p. 105)')
    if (targets.some(x => r.t.adjacent(a, x))) fail('ORDNANCE: no se puede usar contra objetivos enganchados con vos (p. 105)')
  }
  if (targets.length > 1 && !pattern) fail(`${w.name} ataca a un solo objetivo`)
  // alcance, área y línea de visión
  let origin: { cells: string[]; base: number; size: number } | null = null
  if (r.t.hasMap && !opts.ignoreRange) {
    if (!a.cell) fail(`${a.name} no está en el mapa`)
    const range = Number(rangeOf(w, 'Range') ?? 0), threat = threatOf(w)
    if (pattern) {
      // Áreas (p. 64): se elige el punto (centro del BLAST o dirección de LINE/CONE); entran todos los que toca el área
      const aim = spec.center ?? spec.aim ?? null
      if (pattern.type !== 'Burst' && !aim) fail(`${pattern.type.toUpperCase()}: elegí ${pattern.type === 'Blast' ? 'el centro' : 'la dirección'} del área`)
      if (pattern.type === 'Blast') {
        const cc = parse(aim!); if (!cc) fail('Centro inválido')
        const d = Math.min(...r.t.cells(a).map(k => r.t.dist(parse(k)!, cc!)))
        if (d > Math.max(range, melee ? threat : 0)) fail(`El centro del BLAST está fuera de alcance (${d} > ${range})`)
        const s2 = r.t.sight(r.t.profile(a), { cells: [aim!], base: r.t.elev(aim!), size: 1 })
        if (!s2.los && !arcing && !seeking) fail('No hay línea de visión al centro del BLAST (p. 64)')
        origin = { cells: [aim!], base: r.t.elev(aim!), size: 0.5 }   // cobertura y visión desde el centro del BLAST (p. 64)
      }
      const area = r.t.area(a, pattern.type, pattern.val, aim)
      for (const x of targets) if (!x.cell || !r.t.inArea(x, area)) fail(`${x.name} no está dentro del ${pattern.type.toUpperCase()} ${pattern.val}`)
    } else {
      const x = targets[0], d = r.t.between(a, x)
      if (d === null) fail(`${x.name} no está en el mapa`)
      const max = melee ? threat : range
      if (mode === 'overwatch' && d! > threat) fail(`OVERWATCH: ${x.name} no está dentro de la THREAT ${threat}`)
      if (mode !== 'overwatch' && d! > max) fail(`${x.name} está a ${d}; ${w.name} llega a ${max} (${melee ? 'THREAT' : 'RANGE'})`)
    }
  }
  const multi = targets.length > 1
  // Daño: una sola tirada para todos los objetivos de un área (p. 64); bonus a la mitad si hay varios objetivos (p. 67)
  const hits: { target: Combatant; crit: boolean; packet: DamagePacket }[] = []
  const rolls: any[] = []
  const isNpc = a.kind === 'npc'
  const dmgEntries = w.damage.map(d => ({ ...d, type: (/variable/i.test(String(d.type)) ? spec.damageType ?? w.damageTypeOptions?.[0] ?? 'Kinetic' : spec.damageType && w.damageTypeOptions?.includes(spec.damageType) ? spec.damageType : d.type) as DamageType }))
  let sharedNormal: { type: DamageType; amount: number; dice: any }[] | null = null
  let sharedCrit: { type: DamageType; amount: number; dice: any }[] | null = null
  let overkillHeat = 0
  const roll = (crit: boolean) => {
    const out = dmgEntries.map(d => {
      if (isNpc) return { type: d.type, amount: Number(d.val) || 0, dice: null }
      const x = rollDamage(r.rng, d.val, { crit, overkill: !!tagOf(w.tags, 'tg_overkill') }); overkillHeat += x.overkillHeat
      return { type: d.type, amount: x.total, dice: x }
    })
    if (!spec.aux && opts.bonusDamage?.length) for (const b of opts.bonusDamage) {
      const x = isNpc ? { total: Number(b.val) || 0 } : rollDamage(r.rng, b.val, { crit })
      const type = (['Kinetic', 'Explosive', 'Energy'].includes(String(b.type)) ? b.type : 'Kinetic') as DamageType  // bonus: solo cinético/explosivo/energía (p. 67)
      out.push({ type, amount: multi ? halfUp(x.total) : x.total, dice: null })
    }
    return out
  }
  const ap = !!tagOf(w.tags, 'tg_ap')
  const reliable = Number(tagOf(w.tags, 'tg_reliable')?.val ?? 0)
  for (const x of targets) {
    if (!alive(x)) fail(`${x.name} ya está destruido`)
    if (x.id === a.id) fail('No podés atacarte a vos mismo (p. 65)')
    if (hasStatus(x, 'hidden') && !pattern) fail(`${x.name} está HIDDEN: no se lo puede atacar directamente, solo con áreas (p. 69)`)
    const sight = origin && r.t.hasMap
      ? (() => { const s3 = r.t.sight(origin!, r.t.profile(x)); return { los: s3.los, cover: s3.cover } })()
      : r.t.sightBetween(a, x)
    if (!sight.los && !arcing && !seeking && r.t.hasMap && !opts.ignoreRange) fail(`Sin línea de visión a ${x.name} (p. 65)`)
    const cover: Cover = x.section || (melee && !tagOf(w.tags, 'tg_thrown')) ? 'none' : seeking ? 'none' : sight.cover // la estructura no se cubre con sí misma
    const acc = attackAccuracy(r, a, x, w, melee ? 'melee' : 'ranged', cover, opts)
    // INVISIBLE: 50 % de fallar antes de tirar (p. 65)
    if (hasStatus(x, 'invisible') && die(r.rng, 2, `INVISIBLE: 1 = falla (${x.name})`) === 1) { r.log('attack', `${a.name} → ${x.name} con ${w.name}: falla por INVISIBLE (50 %).`, { actorId: a.id }); continue }
    const bonus = isNpc ? (w.attackBonus ?? 0) : a.stats.attackBonus
    const ck = rollCheck(r.rng, bonus, acc.net, `${a.name} → ${x.name} (${w.name})`)
    const def = smart ? (x.stats.edef || 8) : evasionOf(x)
    const hit = ck.total >= def
    const crit = hit && !isNpc && ck.total >= 20 && !x.immune.some(i => /critical/i.test(i))   // críticos: 20+ (p. 64); los NPC no hacen críticos (p. 281)
    if (acc.lock) delCond(x, 'lock_on')
    const accTxt = acc.why.length ? ` [${acc.why.join(', ')}]` : ''
    r.log('attack', `${a.name} → ${x.name} con ${w.name}: ${ck.total} (d20 ${ck.d20} ${fmtSigned(bonus)}${ck.acc.dice.length ? ` ${fmtAcc(ck.acc)}` : ''}) vs ${smart ? 'E-DEF' : 'EVASION'} ${def} → ${hit ? (crit ? '¡CRÍTICO!' : 'impacta') : 'falla'}${accTxt}`, { actorId: a.id, rolls: ck })
    if (hit) {
      if (crit) sharedCrit ??= roll(true); else sharedNormal ??= roll(false)
      const parts = (crit ? sharedCrit! : sharedNormal!).map(p => ({ type: p.type, amount: p.amount, ap: ap || p.type === 'Burn' }))
      if (reliable && parts[0] && parts[0].amount < reliable) parts[0].amount = reliable   // RELIABLE: nunca menos de X (p. 105)
      hits.push({ target: x, crit, packet: { parts, source: `${w.name} de ${a.name}`, attackerId: a.id, onHit: w.onHit } })
      const kb = Number(tagOf(w.tags, 'tg_knockback')?.val ?? 0)
      if (kb && r.s.turn?.actorId === a.id) r.s.turn.knockback[x.id] = (r.s.turn.knockback[x.id] ?? 0) + kb
      if (kb) r.log('info', `KNOCKBACK ${kb}: ${a.name} puede empujar a ${x.name} (p. 105).`, { actorId: a.id })
      if (w.onHit) r.log('info', `On hit (${w.name}): ${w.onHit}`, { actorId: a.id })
    } else if (reliable) {
      hits.push({ target: x, crit: false, packet: { parts: [{ type: dmgEntries[0]?.type ?? 'Kinetic', amount: reliable, ap }], source: `${w.name} de ${a.name} (RELIABLE ${reliable})`, attackerId: a.id } })
    }
  }
  rolls.push(sharedNormal, sharedCrit)
  const dmgLog = (lbl: string, xs: typeof sharedNormal) => xs && r.log('roll', `Daño${lbl ? ' ' + lbl : ''}${multi ? ' (una tirada para todos)' : ''}: ${xs.map(p => `${p.amount} ${p.type}${p.dice ? ` (${p.dice.expr}: ${p.dice.dice.join(', ')}${p.dice.dice.length !== p.dice.kept.length ? ` → ${p.dice.kept.join(', ')}` : ''})` : ''}`).join(' + ')}`, { actorId: a.id })
  dmgLog('', sharedNormal); dmgLog('crítico', sharedCrit)
  // costo del arma
  if (tagOf(w.tags, 'tg_loading')) w.loaded = false
  if (w.uses !== null) w.uses = Math.max(0, w.uses - 1)
  if (w.recharge !== null) w.charged = false
  const self = Number(tagOf(w.tags, 'tg_heat_self')?.val ?? 0)
  if (self) addHeat(r, a, self, `HEAT ${self} (SELF) de ${w.name}`)
  if (overkillHeat) addHeat(r, a, overkillHeat, `OVERKILL de ${w.name}`)
  if (w.effect) r.log('info', `${w.name}: ${w.effect}`, { actorId: a.id })
  delStatus(a, 'hidden')
  return hits
}

/** Aplica impactos; los PJ que pueden reaccionar con BRACE quedan pendientes (p. 73). Los NPC no hacen BRACE (p. 280). */
function deliver(r: Run, hits: { target: Combatant; packet: DamagePacket }[]) {
  for (const h of hits) {
    if (!alive(h.target)) continue
    if (h.target.kind === 'pc' && canReact(r, h.target, 'brace') && h.packet.parts.some(p => p.amount > 0)) {
      r.s.pending.push({ id: `p${r.s.logSeq + 1}_${h.target.id.slice(0, 4)}`, kind: 'brace', targetId: h.target.id, attackerId: h.packet.attackerId ?? '', packet: h.packet, label: h.packet.source })
      r.log('pending', `${h.target.name} puede reaccionar con BRACE antes de recibir el daño.`, { actorId: h.target.id })
    } else applyPacket(r, h.target, h.packet)
  }
}

function attackAction(r: Run, a: Combatant, act: any) {
  const mode: string = act.mode ?? 'skirmish'
  const specs: AttackSpec[] = Array.isArray(act.attacks) ? act.attacks : []
  if (!specs.length) fail('Falta el arma y el objetivo')
  const ws = specs.map(sp => { const w = a.weapons.find(x => x.key === sp.weapon); if (!w) fail('Arma no encontrada'); return w! })
  const primaries = specs.filter(sp => !sp.aux), auxes = specs.filter(sp => sp.aux)
  const sizeOf = (sp: AttackSpec) => ws[specs.indexOf(sp)].size
  // SKIRMISH: un arma (+ un auxiliar distinto del mismo montaje, sin bonus). BARRAGE: dos armas o una superpesada (+ auxiliares). (p. 70–71)
  if (mode === 'skirmish' || mode === 'overwatch' || mode === 'free') {
    if (primaries.length !== 1) fail('SKIRMISH: un arma')
    if (sizeOf(primaries[0]) === 'Superheavy') fail('Las armas SUPERHEAVY solo se disparan con BARRAGE (p. 70)')
  } else if (mode === 'barrage') {
    if (!primaries.length || primaries.length > 2) fail('BARRAGE: dos armas o una superpesada')
    if (primaries.some(p => sizeOf(p) === 'Superheavy') && primaries.length > 1) fail('BARRAGE con SUPERHEAVY: solo esa arma')
  } else fail('Modo de ataque desconocido')
  if (mode === 'overwatch' && auxes.length) fail('OVERWATCH: un arma')
  const primaryMounts = primaries.map(p => ws[specs.indexOf(p)].mount)
  for (const x of auxes) {
    const w = ws[specs.indexOf(x)]
    if (w.size !== 'Auxiliary') fail(`${w.name} no es auxiliar`)
    if (!primaryMounts.includes(w.mount)) fail(`${w.name}: el auxiliar extra tiene que estar en un montaje que disparó (p. 70)`)
    if (primaries.some(p => p.weapon === x.weapon)) fail('El auxiliar extra tiene que ser otra arma')
  }
  if (a.kind === 'pc' && mode === 'barrage' && new Set(primaries.map(p => p.weapon)).size !== primaries.length) fail('BARRAGE: dos armas distintas')
  if (mode !== 'overwatch') spend(r, a, mode === 'barrage' ? 'BARRAGE' : mode === 'free' ? 'ATAQUE LIBRE' : 'SKIRMISH', mode === 'barrage' ? 'full' : mode === 'free' ? 'free' : 'quick', act.force)
  const all: { target: Combatant; packet: DamagePacket }[] = []
  for (const sp of [...primaries, ...auxes]) all.push(...resolveWeaponAttack(r, a, ws[specs.indexOf(sp)], sp, act.options ?? {}, mode))
  deliver(r, all)
}


// ============================================================ rasgos automatizados (mover + atacar)
/** Destinos válidos de una carga (línea recta o libre) para un rasgo automatizado. */
function chargeReach(r: Run, a: Combatant, auto: NonNullable<ReturnType<typeof automationFor>>) {
  const dist = auto.distance === 'speed' ? a.stats.speed : auto.distance
  if (auto.straight) return r.t.straightLines(a, dist, { ignoreEngagement: auto.ignoreReactions })
  const m = r.t.reachable(a, dist, { disengage: auto.ignoreReactions })
  return new Map([...m.entries()].map(([k, v]) => [k, { ...v, path: r.t.path(m, k) }]))
}
/** Celdas de una plantilla con origen en una celda (SIZE 1). */
function templateCells(t: Tactical, pattern: string, val: number, origin: string, aim: string | null, source?: Combatant | null) {
  if (!parse(origin)) fail('Origen inválido')
  // BURST desde un token: se mide desde toda su huella, así un SIZE 2 o 3 genera un área más amplia (p. 64)
  const fake = source?.cell ? { ...source, id: '__tpl', deployed: false } : { id: '__tpl', cell: origin, stats: { size: 1 }, deployed: false } as any
  const cells = t.area(fake, pattern, val, pattern === 'Blast' ? (aim ?? origin) : aim)
  if (pattern === 'Burst') for (const k of t.cells(fake)) cells.add(k)
  return cells
}
const isCharacter = (c: Combatant) => c.kind === 'pc' || c.kind === 'npc' || c.kind === 'pilot'

// ============================================================ vuelo y GRAPPLE
/** Vuelo (p. 63, FAQ): con daño de STRUCTURE o STRESS en vuelo, AGILITY check o empieza a caer. La caída la resuelve el GM. */
function flyingNotice(r: Run, c: Combatant, what: string) {
  if (c.flying) r.log('flight', `${c.name} vuela y recibió daño de ${what}: AGILITY check o empieza a caer (errata del FAQ: check, no save). La caída la resuelve el GM.`, { actorId: c.id })
}
/**
 * GRAPPLE (p. 69): se suman los SIZE de cada lado. El más grande arrastra al más chico (que queda inmovilizado);
 * con el mismo SIZE manda quien ganó el último HULL enfrentado.
 */
function largerOf(r: Run, a: Combatant, d: Combatant): Combatant | null {
  const gs = (r.s.grapples ?? []).filter(g => g.defenderId === d.id)
  const sa = gs.reduce((t, g) => t + r.get(g.attackerId).stats.size, 0) || a.stats.size
  const g0 = gs.find(g => g.attackerId === a.id)
  if (sa === d.stats.size) return g0?.larger ? r.get(g0.larger) : null
  return sa > d.stats.size ? a : d
}
/** ¿Está retenido por un GRAPPLE (no es el más grande)? */
function grappleHeld(r: Run, c: Combatant) {
  return (r.s.grapples ?? []).some(g => {
    if (g.attackerId !== c.id && g.defenderId !== c.id) return false
    const lg = largerOf(r, r.get(g.attackerId), r.get(g.defenderId))
    return lg ? lg.id !== c.id : true
  })
}
/** El más grande se mueve y arrastra al agarrado a la casilla libre adyacente más cercana a donde estaba. */
function dragGrappled(r: Run, mover: Combatant, _from: string) {
  if (!r.t.hasMap) return
  for (const g of r.s.grapples ?? []) {
    if (g.attackerId !== mover.id && g.defenderId !== mover.id) continue
    const other = r.get(g.attackerId === mover.id ? g.defenderId : g.attackerId)
    if (largerOf(r, r.get(g.attackerId), r.get(g.defenderId))?.id !== mover.id || !other.cell) continue
    if (r.t.adjacent(mover, other)) continue
    const prev = parse(other.cell)!
    const options = r.t.cells(mover).flatMap(k => r.t.cellsInRadius(parse(k)!, 1 + Math.ceil(other.stats.size)))
      .filter(k => r.t.fits(other, k)).map(k => ({ k, d: r.t.dist(parse(k)!, prev) }))
      .sort((x, y) => x.d - y.d)
    const pick = options.find(o => { const save = other.cell; other.cell = o.k; const ok = r.t.adjacent(mover, other); other.cell = save; return ok })
    if (pick) { other.cell = pick.k; r.log('move', `${other.name} es arrastrado por ${mover.name} (GRAPPLE, p. 69).`, { actorId: other.id }) }
  }
  pruneGrapples(r)
}
/** El GRAPPLE termina si se rompe la adyacencia (p. 69). */
function pruneGrapples(r: Run) {
  if (!r.t.hasMap) return
  const before = r.s.grapples ?? []
  r.s.grapples = before.filter(g => { const a = r.get(g.attackerId), d = r.get(g.defenderId); return alive(a) && alive(d) && r.t.adjacent(a, d) })
  for (const g of before) if (!r.s.grapples.includes(g)) r.log('info', `Termina el GRAPPLE entre ${r.get(g.attackerId).name} y ${r.get(g.defenderId).name}.`)
}
/** Celda libre adyacente para un piloto que baja (o queda) junto a su mecha. */
function freeAdjacent(r: Run, of: Combatant, who: Combatant, prefer?: string) {
  if (prefer) {
    if (!r.t.fits(who, prefer)) fail('Esa casilla no está libre')
    const save = who.cell; who.cell = prefer; const ok = r.t.adjacent(of, who); who.cell = save
    if (!ok) fail('Tiene que ser una casilla adyacente')
    return prefer
  }
  for (const k of r.t.cells(of)) for (const n of r.t.cellsInRadius(parse(k)!, 1)) if (r.t.fits(who, n)) return n
  return fail('No hay casillas libres alrededor')
}

// ============================================================ acciones
type Handler = (r: Run, act: any) => void

const actor = (r: Run, act: any) => { const c = r.get(act.id); r.control(c); return c }
const inSensors = (r: Run, a: Combatant, x: Combatant) => { const d = r.t.between(a, x); return d === null || d <= a.stats.sensors }

const H: Record<string, Handler> = {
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
    r.s.phase = 'ended'; r.s.turn = null; r.s.pending = []
    r.log('round', 'Fin del combate.')
  },
  reopen(r) { if (!r.gm) forbid('Solo el GM'); if (r.s.phase !== 'ended') fail('El combate no terminó'); r.s.phase = r.s.round ? 'active' : 'setup'; r.log('round', 'El GM reabre el combate.') },
  place(r, act) {
    const c = r.get(act.id)
    if (!r.gm && (c.controller !== r.ctx.viewer.userId || r.s.phase !== 'setup')) forbid('Solo el GM mueve tokens libremente (los jugadores colocan el suyo antes de empezar)')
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
  remove(r, act) { const c = r.get(act.id); if (!r.gm && !((c.kind === 'drone' || c.kind === 'object') && c.controller === r.ctx.viewer.userId)) forbid('Solo el GM'); r.s.combatants = r.s.combatants.filter(x => x.id !== c.id); r.s.pending = r.s.pending.filter(p => (p.kind === 'brace' ? p.targetId : p.moverId) !== c.id); if (r.s.turn?.actorId === c.id) r.s.turn = null; r.log('info', `${c.name} sale del combate.`, { gmOnly: true }) },
  add_combatant(r, act) {
    if (!r.gm) forbid('Solo el GM'); const c: Combatant = act.combatant
    if (!c?.id || r.s.combatants.some(x => x.id === c.id)) fail('Combatiente inválido')
    r.s.combatants.push(c); r.log('place', `Se suma ${c.name}${c.deployed ? '' : ' (refuerzo, sin desplegar)'}.`, { actorId: c.id })
  },
  adjust(r, act) {
    const c = r.get(act.id); r.control(c)
    // el jugador anota a mano el estado de lo suyo (efectos que el sistema no aplica solo); el GM ajusta todo
    const allowed = r.gm ? ['hp', 'heat', 'structure', 'stress', 'repairs', 'burn', 'overshield', 'overchargeCount', 'activations', 'name', 'side', 'controller', 'notes', 'altitude', 'art'] : ['hp', 'heat', 'structure', 'stress', 'repairs', 'burn', 'overshield', 'notes', 'art']
    const changes: string[] = []
    for (const [k, v] of Object.entries(act.patch ?? {})) {
      if (!allowed.includes(k)) fail(`Campo no ajustable: ${k}`)
      if (k === 'name' || k === 'notes') (c as any)[k] = String(v).slice(0, k === 'name' ? 60 : 2000)
      else if (k === 'side') c.side = v === 'hostile' ? 'hostile' : 'player'
      else if (k === 'controller') c.controller = v ? String(v) : null
      else if (k === 'art') { const a = v ? String(v) : ''; if (a && !/^[a-z0-9_-]{1,40}$/i.test(a)) fail('Arte inválido'); (c as any).art = a || null }
      else { const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < 0) fail(`${k}: valor inválido`); (c as any)[k] = n }
      changes.push(`${k} → ${v}`)
    }
    if (act.patch?.cp !== undefined) c.cp = !!act.patch.cp
    if (c.hp > 0 && hasStatus(c, 'destroyed') && act.patch?.structure > 0) delStatus(c, 'destroyed')
    r.log('gm', `${r.gm ? 'GM' : 'Jugador'} ajusta ${c.name}: ${changes.join(', ') || (act.patch?.cp !== undefined ? `CP ${c.cp ? 'disponible' : 'usado'}` : '—')}.`, { actorId: c.id })
  },
  condition(r, act) {
    const c = r.get(act.id); const id = act.condition as ConditionId
    if (!CONDITIONS.includes(id)) fail('Condición desconocida')
    if (!r.gm) forbid('Las condiciones las aplica el GM (o las reglas)')
    if (act.on) addCond(r, c, id, act.until === 'manual' ? 'manual' : 'next', act.source); else delCond(c, id)
    r.log('status', `${c.name}: ${act.on ? '+' : '−'}${CONDITION_NAMES[id]}${act.on && act.until !== 'manual' ? ' (hasta el fin de su próximo turno)' : ''}.`, { actorId: c.id })
  },
  status(r, act) {
    const c = r.get(act.id); const id = act.status as StatusId
    if (!STATUSES.includes(id)) fail('Estado desconocido')
    if (!r.gm) forbid('Los estados los aplica el GM (o las reglas)')
    if (act.on) addStatus(c, id); else delStatus(c, id)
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
  template_clear(r) { r.s.templates = r.gm ? [] : (r.s.templates ?? []).filter(x => x.ownerId !== r.ctx.viewer.userId) },
  note(r, act) { if (!r.gm) forbid('Solo el GM'); r.log('gm', String(act.text ?? '').slice(0, 1000), { gmOnly: !!act.gmOnly }) },
  skip_pending(r) {
    if (!r.gm) forbid('Solo el GM')
    const p = r.s.pending[r.s.pending.length - 1]; if (!p) fail('No hay nada pendiente')
    r.log('gm', 'El GM resuelve lo pendiente sin reacción.')
    if (p!.kind === 'brace') { r.s.pending.pop(); applyPacket(r, r.get(p!.targetId), p!.packet) } else { p!.opportunities = [] }
    resumeMoves(r)
  },

  // ---- turnos
  start_turn(r, act) { const c = r.get(act.id); if (!r.gm) r.control(c); startTurn(r, c, !!act.force && r.gm) },
  end_turn(r, act) { const t = r.s.turn; if (!t) fail('No hay un turno en curso'); const c = r.get(t!.actorId); if (!r.gm) r.control(c); void act; endTurn(r) },

  // ---- movimiento
  move(r, act) {
    const c = actor(r, act), t = r.s.turn
    if (!t || !onTurn(r, c)) fail(`No es el turno de ${c.name}`)
    if (grappleHeld(r, c)) fail(`${c.name} está agarrado (GRAPPLE): se mueve con quien lo agarra (p. 69)`)
    if (!canAct(c) || hasCond(c, 'immobilized')) fail(`${c.name} no puede moverse (${hasCond(c, 'immobilized') ? 'IMMOBILIZED' : 'STUNNED'})`)
    if (t!.braceRestricted) fail('Después de BRACE no podés moverte normalmente (p. 73)')
    if (r.s.pending.length) fail('Hay reacciones pendientes')
    const opps = overwatchOpportunities(r, c)
    if (opps.length) {
      r.s.pending.push({ id: `p${r.s.logSeq + 1}`, kind: 'overwatch', moverId: c.id, action: { to: act.to, kind: 'standard', altitude: act.altitude }, opportunities: opps })
      r.log('pending', `${c.name} empieza a moverse dentro de la THREAT de ${opps.map(o => r.get(o.combatantId).name).join(', ')}: pueden hacer OVERWATCH (p. 73).`, { actorId: c.id })
      return
    }
    doMove(r, c, String(act.to ?? c.cell), 'standard', undefined, act.altitude)
  },
  boost(r, act) {
    const c = actor(r, act)
    if (hasCond(c, 'slowed')) fail('SLOWED: solo el movimiento estándar (p. 78)')
    if (hasCond(c, 'immobilized')) fail('IMMOBILIZED: no puede moverse')
    if (grappling(r, c).length) fail('GRAPPLE: no se puede hacer BOOST mientras dure (p. 69)')
    spend(r, c, 'BOOST', act.free ? 'free' : 'quick', act.force)
    r.s.turn!.boostLeft += c.stats.speed
    delStatus(c, 'hidden')                 // BOOST hace perder HIDDEN (p. 69)
    r.log('action', `${c.name}: BOOST (+${c.stats.speed} de movimiento).`, { actorId: c.id })
    if (act.to) H.move(r, act)
  },
  stand(r, act) {
    const c = actor(r, act), t = r.s.turn
    if (!t || !onTurn(r, c)) fail(`No es el turno de ${c.name}`)
    if (!hasStatus(c, 'prone')) fail(`${c.name} no está PRONE`)
    if (hasCond(c, 'immobilized')) fail('IMMOBILIZED: no puede pararse (p. 77)')
    if (t!.moved || t!.standardLeft < c.stats.speed) fail('Pararse reemplaza el movimiento estándar (p. 77)')
    t!.standardLeft = 0; delStatus(c, 'prone'); r.log('action', `${c.name} se pone de pie.`, { actorId: c.id })
  },
  forced_move(r, act) {
    const c = r.get(act.id), by = act.by ? r.get(act.by) : null
    const allowance = by && r.s.turn?.actorId === by.id ? r.s.turn.knockback[c.id] ?? 0 : 0
    if (!r.gm) { if (!by) forbid('Solo el GM mueve personajes ajenos'); r.control(by!); if (!allowance) fail('No hay KNOCKBACK disponible contra ese objetivo') }
    if (!c.cell || !act.to) fail('Falta la celda')
    const from = cellOf(c)!, to = parse(act.to)!, d = r.t.hasMap ? r.t.dist(from, to) : 0
    if (!r.gm && d > allowance) fail(`KNOCKBACK ${allowance}: no podés empujar ${d} casillas`)
    if (by?.cell && r.t.hasMap && r.t.dist(cellOf(by)!, to) <= r.t.dist(cellOf(by)!, from)) fail('El empujón tiene que alejar al objetivo en línea recta (p. 105)')
    if (!r.t.fits(c, act.to, { flying: !!c.flying })) fail('La celda de destino está obstruida')
    const prev = c.cell
    c.cell = act.to; dragGrappled(r, c, prev!); pruneGrapples(r); if (by && r.s.turn) r.s.turn.knockback[c.id] = Math.max(0, allowance - d)
    r.log('move', `${c.name} es empujado ${d} casillas (movimiento involuntario: no provoca reacciones, p. 62).`, { actorId: c.id })
  },
  disengage(r, act) { const c = actor(r, act); spend(r, c, 'DISENGAGE', 'full', act.force); r.s.turn!.disengaged = true; r.log('action', `${c.name}: DISENGAGE (ignora enganche y reacciones al moverse este turno, p. 71).`, { actorId: c.id }) },

  // ---- ataques
  attack(r, act) { const c = actor(r, act); attackAction(r, c, act) },
  improvised(r, act) {
    const a = actor(r, act), x = r.get(act.target)
    spend(r, a, 'IMPROVISED ATTACK', 'full', act.force)
    if (r.t.hasMap && !r.t.adjacent(a, x)) fail('IMPROVISED ATTACK: objetivo adyacente (p. 71)')
    const npc = a.kind === 'npc', bonus = npc ? a.stats.tierBonus : a.stats.attackBonus
    const acc = attackAccuracy(r, a, x, null, 'melee', 'none', act.options ?? {})
    const ck = rollCheck(r.rng, bonus, acc.net, `${a.name} → ${x.name} (melee)`), hit = ck.total >= evasionOf(x)
    if (acc.lock) delCond(x, 'lock_on')
    r.log('attack', `${a.name} → ${x.name}: IMPROVISED ATTACK ${ck.total} vs EVASION ${evasionOf(x)} → ${hit ? 'impacta' : 'falla'}`, { actorId: a.id, rolls: ck })
    delStatus(a, 'hidden')
    if (!hit) return
    // PJ: 1d6 cinético (p. 71). NPC: 3/4/6 según tier (p. 280).
    const amount = npc ? [3, 4, 6][Math.min(3, a.stats.tierBonus) - 1] : rollDamage(r.rng, '1d6', { crit: ck.total >= 20 }).total
    deliver(r, [{ target: x, packet: { parts: [{ type: 'Kinetic', amount, ap: false }], source: `golpe improvisado de ${a.name}`, attackerId: a.id } }])
  },
  ram(r, act) {
    const a = actor(r, act), x = r.get(act.target)
    spend(r, a, 'RAM', 'quick', act.force)
    if (r.t.hasMap && !r.t.adjacent(a, x)) fail('RAM: objetivo adyacente (p. 70)')
    if (x.stats.size > a.stats.size) fail('RAM: el objetivo tiene que ser de tu SIZE o menor (p. 70)')
    const bonus = a.kind === 'npc' ? a.stats.tierBonus : a.stats.attackBonus
    const acc = attackAccuracy(r, a, x, null, 'melee', 'none', act.options ?? {})
    const ck = rollCheck(r.rng, bonus, acc.net, `${a.name} → ${x.name} (melee)`), hit = ck.total >= evasionOf(x)
    if (acc.lock) delCond(x, 'lock_on')
    r.log('attack', `${a.name} → ${x.name}: RAM ${ck.total} vs EVASION ${evasionOf(x)} → ${hit ? 'impacta: queda PRONE' : 'falla'}`, { actorId: a.id, rolls: ck })
    delStatus(a, 'hidden')
    if (hit && x.flying) r.log('info', `${x.name} vuela: inmune a PRONE (p. 63).`, { actorId: x.id })
    if (hit) { if (!x.flying) addStatus(x, 'prone'); if (r.s.turn) r.s.turn.knockback[x.id] = (r.s.turn.knockback[x.id] ?? 0) + 1 }
  },
  grapple(r, act) {
    const a = actor(r, act), x = r.get(act.target)
    spend(r, a, 'GRAPPLE', 'quick', act.force)
    if (r.t.hasMap && !r.t.adjacent(a, x)) fail('GRAPPLE: objetivo adyacente (p. 69)')
    const bonus = a.kind === 'npc' ? a.stats.tierBonus : a.stats.attackBonus
    const acc = attackAccuracy(r, a, x, null, 'melee', 'none', act.options ?? {})
    const ck = rollCheck(r.rng, bonus, acc.net, `${a.name} → ${x.name} (melee)`), hit = ck.total >= evasionOf(x)
    if (acc.lock) delCond(x, 'lock_on')
    delStatus(a, 'hidden')
    r.log('attack', `${a.name} → ${x.name}: GRAPPLE ${ck.total} vs EVASION ${evasionOf(x)} → ${hit ? 'agarra' : 'falla'}`, { actorId: a.id, rolls: ck })
    if (!hit) return
    ;(r.s.grapples ??= []).push({ id: `g${r.s.logSeq}`, attackerId: a.id, defenderId: x.id, larger: null })
    const lg = largerOf(r, a, x)
    r.log('info', `GRAPPLE: los dos quedan ENGAGED, sin BOOST ni reacciones mientras dure${lg ? `; ${(lg === a ? x : a).name} queda inmovilizado y se mueve con ${lg.name}` : '; mismo SIZE: al inicio de su turno cualquiera puede tirar HULL enfrentado para ver quién cuenta como más grande'} (p. 69).`, { actorId: a.id })
  },
  grapple_end(r, act) {
    const a = actor(r, act); const g = (r.s.grapples ?? []).find(x => x.attackerId === a.id && (!act.target || x.defenderId === act.target))
    if (!g) fail('No está agarrando a nadie')
    spend(r, a, 'terminar GRAPPLE', 'free', act.force)
    r.s.grapples = r.s.grapples!.filter(x => x !== g); r.log('action', `${a.name} suelta a ${r.get(g!.defenderId).name} (acción libre, p. 69).`, { actorId: a.id })
  },
  grapple_break(r, act) {
    const d = actor(r, act); const g = (r.s.grapples ?? []).find(x => x.defenderId === d.id)
    if (!g) fail('No está agarrado')
    spend(r, d, 'soltarse del GRAPPLE', 'quick', act.force)
    const att = r.get(g!.attackerId)
    const x1 = rollCheck(r.rng, d.stats.hull, 0, `${d.name}: HULL para soltarse`), x2 = rollCheck(r.rng, att.stats.hull, 0, `${att.name}: HULL para retener`)
    const ok = x1.total >= x2.total // empate: gana quien inicia el chequeo enfrentado (p. 13)
    if (ok) r.s.grapples = r.s.grapples!.filter(x => x !== g)
    r.log('check', `${d.name} intenta soltarse: HULL ${x1.total} vs ${x2.total} → ${ok ? 'se suelta' : 'sigue agarrado'} (p. 69).`, { actorId: d.id })
  },
  grapple_contest(r, act) {
    const c = actor(r, act); const g = grappling(r, c).find(x => r.get(x.attackerId).stats.size === r.get(x.defenderId).stats.size)
    if (!g) fail('No hay un GRAPPLE entre personajes del mismo SIZE')
    if (!onTurn(r, c) || r.s.turn!.moved || r.s.turn!.actions.length) fail('Se tira al inicio de su turno (p. 69)')
    const o = r.get(g!.attackerId === c.id ? g!.defenderId : g!.attackerId)
    const x1 = rollCheck(r.rng, c.stats.hull, 0, `${c.name}: HULL (GRAPPLE)`), x2 = rollCheck(r.rng, o.stats.hull, 0, `${o.name}: HULL (GRAPPLE)`)
    g!.larger = x1.total >= x2.total ? c.id : o.id
    r.log('check', `GRAPPLE: HULL ${x1.total} vs ${x2.total} → ${r.get(g!.larger).name} cuenta como más grande hasta el próximo chequeo (p. 69).`, { actorId: c.id })
  },

  // ---- tech (p. 69–71, 280)
  tech(r, act) {
    const a = actor(r, act)
    const opts: any[] = Array.isArray(act.options) ? act.options : []
    const full = act.mode === 'full'
    if (!opts.length || opts.length > (full ? 2 : 1)) fail(full ? 'FULL TECH: dos opciones de QUICK TECH o un sistema de FULL TECH' : 'QUICK TECH: una opción')
    if (hasCond(a, 'jammed')) fail(`${a.name} está JAMMED: no puede tomar acciones de tech (p. 78)`)
    // QUICK TECH se puede repetir con otra opción (p. 69): cada opción cuenta como una acción distinta
    spend(r, a, full ? 'FULL TECH' : `QUICK TECH: ${opts[0].option}${opts[0].system ?? ''}`, full ? 'full' : 'quick', act.force)
    for (const o of opts) techOption(r, a, o)
  },

  // ---- otras acciones
  stabilize(r, act) {
    const a = actor(r, act)
    spend(r, a, 'STABILIZE', 'full', act.force)
    if (a.kind === 'npc') {                                       // NPC: calor, EXPOSED y recarga (p. 280)
      a.heat = 0; delStatus(a, 'exposed'); a.weapons.forEach(w => { if (tagOf(w.tags, 'tg_loading')) w.loaded = true })
      return r.log('action', `${a.name}: STABILIZE — limpia el calor y EXPOSED, recarga sus armas LOADING (p. 280).`, { actorId: a.id })
    }
    const done: string[] = []
    if (act.primary === 'repair') {
      if (a.repairs < 1) fail('Sin REPAIRS (p. 82)')
      a.repairs--; a.hp = a.stats.hp; done.push('gasta 1 REPAIR y recupera todo el HP')
    } else { a.heat = 0; delStatus(a, 'exposed'); done.push('enfría: calor a 0 y sin EXPOSED') }
    switch (act.secondary) {
      case 'reload': a.weapons.forEach(w => { if (tagOf(w.tags, 'tg_loading')) w.loaded = true }); done.push('recarga las armas LOADING'); break
      case 'burn': a.burn = 0; done.push('apaga el burn'); break
      case 'condition': { const id = act.condition as ConditionId; if (!hasCond(a, id)) fail('No tiene esa condición'); delCond(a, id); done.push(`se quita ${CONDITION_NAMES[id]}`); break }
      case 'ally_condition': {
        const b = r.get(act.allyId), id = act.condition as ConditionId
        if (b.side !== a.side || b.id === a.id) fail('Tiene que ser un aliado'); if (r.t.hasMap && !r.t.adjacent(a, b)) fail('El aliado tiene que estar adyacente')
        if (!hasCond(b, id)) fail('El aliado no tiene esa condición'); delCond(b, id); done.push(`le quita ${CONDITION_NAMES[id]} a ${b.name}`); break
      }
      default: fail('Elegí la segunda opción de STABILIZE (p. 71)')
    }
    r.log('action', `${a.name}: STABILIZE — ${done.join('; ')}.`, { actorId: a.id })
  },
  overcharge(r, act) {
    const a = actor(r, act), t = r.s.turn
    if (a.kind === 'npc') fail('Los NPC no pueden hacer OVERCHARGE (p. 280)')
    if (!t || t.actorId !== a.id) fail(`No es el turno de ${a.name}`)
    if (t!.overcharged) fail('OVERCHARGE: una vez por turno (p. 73)')
    if (t!.braceRestricted || !canAct(a)) fail('No puede hacer OVERCHARGE ahora')
    // 1, 1d3, 1d6 y luego 1d6+4 de calor (p. 73)
    const n = a.overchargeCount, heat = n === 0 ? 1 : n === 1 ? d3(r.rng, 'calor de OVERCHARGE (1d3: tirá d6)') : n === 2 ? die(r.rng, 6, 'calor de OVERCHARGE (1d6)') : die(r.rng, 6, 'calor de OVERCHARGE (1d6+4)') + 4
    a.overchargeCount++; t!.overcharged = true; t!.overchargeFree++
    r.log('action', `${a.name}: OVERCHARGE #${a.overchargeCount} (una acción rápida extra como acción libre).`, { actorId: a.id })
    addHeat(r, a, heat, 'OVERCHARGE')
  },
  hide(r, act) {
    const a = actor(r, act)
    if (r.t.engagedWith(a).length) fail('HIDE: no podés estar ENGAGED (p. 69)')
    spend(r, a, 'HIDE', 'quick', act.force)
    const seen = r.t.hasMap ? r.s.combatants.filter(o => o.side !== a.side && alive(o) && o.cell && r.t.sightBetween(o, a).cover === 'none' && r.t.sightBetween(o, a).los) : []
    if (seen.length && !hasStatus(a, 'invisible') && !act.force) fail(`HIDE: ${seen.map(o => o.name).join(', ')} te ve sin cobertura suficiente (p. 69)`)
    addStatus(a, 'hidden'); r.log('action', `${a.name} se oculta (HIDDEN).`, { actorId: a.id })
  },
  search(r, act) {
    const a = actor(r, act), x = r.get(act.target)
    spend(r, a, 'SEARCH', 'quick', act.force)
    if (!hasStatus(x, 'hidden')) fail(`${x.name} no está HIDDEN`)
    if (!inSensors(r, a, x)) fail('SEARCH: el objetivo tiene que estar dentro de SENSORS (p. 70)')
    const s1 = rollCheck(r.rng, a.stats.sys, 0, `${a.name}: SEARCH (SYSTEMS)`), s2 = rollCheck(r.rng, x.stats.agi, 0, `${x.name}: AGILITY contra SEARCH`)
    const ok = s1.total >= s2.total  // empate: gana quien inicia (p. 13)
    if (ok) delStatus(x, 'hidden')
    r.log('check', `${a.name} busca a ${x.name}: SYSTEMS ${s1.total} vs AGILITY ${s2.total} → ${ok ? 'lo encuentra' : 'no lo encuentra'}.`, { actorId: a.id })
  },
  shutdown(r, act) {
    const a = actor(r, act); spend(r, a, 'SHUT DOWN', 'quick', act.force)
    a.heat = 0; delStatus(a, 'exposed'); addStatus(a, 'shut_down'); delCond(a, 'lock_on'); delCond(a, 'jammed')
    r.log('action', `${a.name}: SHUT DOWN — limpia calor y EXPOSED, termina LOCK ON; queda STUNNED e inmune a tech hasta BOOT UP (p. 72).`, { actorId: a.id })
  },
  bootup(r, act) {
    const a = actor(r, act), t = r.s.turn
    if (!hasStatus(a, 'shut_down')) fail(`${a.name} no está SHUT DOWN`)
    if (!r.gm || !act.force) { if (!t || t.actorId !== a.id) fail(`No es el turno de ${a.name}`); if (t!.quickUsed || t!.fullUsed) fail('BOOT UP es una acción completa (p. 71)'); t!.fullUsed = true; t!.actions.push('BOOT UP') }
    delStatus(a, 'shut_down'); r.log('action', `${a.name}: BOOT UP.`, { actorId: a.id })
  },
  self_destruct(r, act) {
    const a = actor(r, act); spend(r, a, 'SELF-DESTRUCT', 'quick', act.force)
    a.meltdownAtTurn = a.turnCount + Math.min(3, Math.max(1, Number(act.inTurns) || 1))
    r.log('action', `${a.name} inicia la autodestrucción: explota al final de su ${a.meltdownAtTurn - a.turnCount === 1 ? 'próximo turno' : `turno dentro de ${a.meltdownAtTurn - a.turnCount}`} (p. 72).`, { actorId: a.id })
  },
  core(r, act) {
    const a = actor(r, act)
    if (!a.cp) fail('Sin CORE POWER (p. 33)')
    const cost: Cost = ['quick', 'full', 'free', 'protocol'].includes(act.cost) ? act.cost : 'quick'
    spend(r, a, 'CORE', cost, act.force)
    a.cp = false
    const core = a.systems.find(s => s.kind === 'core')
    r.log('action', `${a.name} usa su CORE SYSTEM${core ? `: ${core.name}` : ''}.${core?.effect ? ` ${core.effect}` : ''}`, { actorId: a.id })
  },
  /** Rasgo que mueve y ataca en una sola acción (p. ej. AVALANCHE CHARGE del Berserker). */
  charge(r, act) {
    const a = actor(r, act), s = a.systems.find(x => x.key === act.system)
    if (!s) fail('Rasgo no encontrado')
    const auto = automationFor(s!.id); if (!auto) fail(`${s!.name} no tiene automatización: activalo y resolvelo a mano`)
    if (s!.destroyed) fail(`${s!.name} está destruido`)
    if (!s!.charged) fail(`${s!.name}: sin recargar (Recharge ${s!.recharge}+)`)
    const destroyed = a.statuses.includes('destroyed')
    if (destroyed && !auto!.onDestroyed) fail(`${a.name} está destruido`)
    if (!destroyed && !auto!.onDestroyed && hasCond(a, 'immobilized')) fail(`${a.name} está IMMOBILIZED`)
    if (r.s.pending.length) fail('Hay reacciones pendientes')
    const cost = auto!.cost ?? (tagOf(s!.tags, 'tg_full_action') ? 'full' : tagOf(s!.tags, 'tg_free_action') ? 'free' : 'quick')
    if (auto!.onDestroyed) { if (!r.gm) fail('Este rasgo lo dispara el GM cuando el NPC es destruido') }
    else spend(r, a, s!.name, cost, act.force)
    // 1) movimiento
    if (r.t.hasMap && a.cell) {
      const to = String(act.to ?? a.cell)
      if (to !== a.cell) {
        const reach = chargeReach(r, a, auto!), node = reach.get(to)
        if (!node) fail(auto!.straight ? 'Tiene que ser en línea recta, sin atravesar obstáculos ni enemigos, y hasta su SPEED' : 'No llega a esa casilla')
        if (!node!.end) fail('No puede terminar en una casilla ocupada (p. 62)')
        const prev = a.cell
        a.cell = to
        r.log('move', `${a.name} usa ${s!.name}: se mueve ${node!.cost}${auto!.straight ? ' en línea recta' : ''}${auto!.ignoreReactions ? ', sin provocar reacciones ni quedar frenado por ENGAGEMENT' : ''}.`, { actorId: a.id })
        if (!a.flying) for (const k of node!.path.slice(1)) if (r.t.marks(k).includes('dangerous')) { dangerousCheck(r, a); break }
        dragGrappled(r, a, prev)
      } else r.log('move', `${a.name} usa ${s!.name} sin moverse.`, { actorId: a.id })
    }
    if (s!.recharge !== null) s!.charged = false
    if (s!.uses !== null) s!.uses = Math.max(0, s!.uses - 1)
    // 2) ataque
    const w = a.weapons.find(x => auto!.weapon.test(x.name))
    if (!w) { r.log('action', `${a.name} no tiene el arma del rasgo: el ataque lo resuelve el GM.`, { actorId: a.id }); return }
    let targetId: string | null = act.target ?? null
    if (auto!.target === 'random_adjacent') {
      const adj = r.s.combatants.filter(o => o.id !== a.id && alive(o) && o.cell && isCharacter(o) && r.t.adjacent(a, o))
      if (!adj.length) { r.log('action', `${a.name} termina la carga sin nadie adyacente: no ataca.`, { actorId: a.id }); return }
      const pick = adj.length === 1 ? adj[0] : adj[die(r.rng, adj.length, `${a.name}: objetivo al azar de ${s!.name} (${adj.map((o, i) => `${i + 1} ${o.name}`).join(', ')})`) - 1]
      targetId = pick.id
      r.log('action', `${s!.name}: el objetivo al azar es ${pick.name}${pick.side === a.side ? ' (¡un aliado!)' : ''}.`, { actorId: a.id })
    }
    if (!targetId) { r.log('action', `${a.name} no eligió objetivo: no ataca.`, { actorId: a.id }); return }
    if (!usable(w)) { r.log('action', `${w.name} no se puede usar ahora: no ataca.`, { actorId: a.id }); return }
    deliver(r, resolveWeaponAttack(r, a, w, { weapon: w.key, targets: [targetId] }, act.options ?? {}, 'free'))
  },
  activate(r, act) {
    const a = actor(r, act), s = a.systems.find(x => x.key === act.system) ?? a.weapons.find(x => x.key === act.system)
    if (!s) fail('Sistema no encontrado')
    if (s!.destroyed) fail(`${s!.name} está destruido`)
    if ((s as any).uses === 0) fail(`${s!.name}: sin usos (LIMITED)`)
    if (!s!.charged) fail(`${s!.name}: sin recargar (Recharge ${s!.recharge}+)`)
    const cost: Cost = ['quick', 'full', 'free', 'protocol', 'reaction', 'none'].includes(act.cost) ? act.cost : 'quick'
    if (cost === 'reaction') { if (!canReact(r, a, s!.name)) fail(`${a.name} no puede reaccionar ahora`); useReaction(r, a, s!.name) }
    else spend(r, a, `ACTIVATE ${s!.name}`, cost, act.force)
    if (s!.uses !== null) s!.uses = Math.max(0, s!.uses - 1)
    if (s!.recharge !== null) s!.charged = false
    // p. ej. Initiative del Everest: "1/scene, puede tomar una acción rápida como acción libre"
    if (act.grantQuick && r.s.turn && onTurn(r, a)) r.s.turn.overchargeFree++
    r.log('action', `${a.name} activa ${s!.name}${act.grantQuick ? ' (+1 acción rápida como acción libre)' : ''}${s!.uses !== null ? ` (quedan ${s!.uses})` : ''}.${s!.effect ? ` ${s!.effect}` : ''}`, { actorId: a.id })
  },
  skill_check(r, act) {
    const a = actor(r, act)
    if (!SKILL_NAMES[act.skill]) fail('Habilidad desconocida')
    spend(r, a, 'SKILL CHECK', act.free ? 'free' : 'full', act.force)
    check(r, a, act.skill, Number(act.target) || 10, { acc: Number(act.acc) || 0, label: act.label ? `${act.label} (${SKILL_NAMES[act.skill]})` : undefined })
  },
  /** Salvación pedida por un efecto: no consume acciones. */
  save(r, act) {
    const a = r.get(act.id); if (!r.gm) r.control(a)
    if (!SKILL_NAMES[act.skill]) fail('Habilidad desconocida')
    check(r, a, act.skill, Number(act.target) || 10, { save: true, acc: Number(act.acc) || 0, label: act.label ? `${act.label} (${SKILL_NAMES[act.skill]} save)` : `${SKILL_NAMES[act.skill]} save` })
  },
  roll(r, act) {
    const a = act.id ? r.get(act.id) : null; if (a && !r.gm) r.control(a)
    const e = parseDice(String(act.expr ?? '')); if (!e || e.count > 50) fail('Expresión de dados inválida (p. ej. 2d6+3)')
    const x = rollDamage(r.rng, String(act.expr))
    r.log('roll', `${a ? a.name + ': ' : ''}${act.label ? act.label + ' — ' : ''}${act.expr} = ${x.total}${x.dice.length ? ` (${x.dice.join(', ')})` : ''}`, { actorId: a?.id, gmOnly: !!act.gmOnly && r.gm })
  },
  resolve_choice(r, act) {
    const a = r.get(act.id); if (!r.gm) r.control(a)
    const ch = a.pendingChoices.find(x => x.id === act.choiceId); if (!ch) fail('No hay esa elección pendiente')
    if (ch!.kind === 'trauma_mount') {
      const ws = a.weapons.filter(w => w.mount === act.mount && !w.destroyed && !w.integrated)
      if (!ws.length) fail('Ese montaje no tiene armas destruibles')
      ws.forEach(w => { w.destroyed = true })
      r.log('structure', `${a.name}: System Trauma destruye ${ws.map(w => w.name).join(', ')}.`, { actorId: a.id })
    } else {
      const s = a.systems.find(x => x.key === act.system && !x.destroyed && !x.integrated && (x.kind === 'system' || x.kind === 'tech'))
      if (!s) fail('Sistema inválido'); s!.destroyed = true
      r.log('structure', `${a.name}: System Trauma destruye ${s!.name}.`, { actorId: a.id })
    }
    a.pendingChoices = a.pendingChoices.filter(x => x !== ch)
  },
  repair_item(r, act) {
    if (!r.gm) forbid('Solo el GM'); const a = r.get(act.id)
    const it = [...a.weapons, ...a.systems].find(x => x.key === act.key); if (!it) fail('No encontrado')
    it!.destroyed = false; if ('loaded' in it!) (it as WeaponState).loaded = true; it!.charged = true; if (act.refill && it!.maxUses !== null) it!.uses = it!.maxUses
    r.log('gm', `GM repara/recarga ${it!.name} de ${a.name}.`, { actorId: a.id })
  },


  // ---- vuelo (p. 63)
  fly(r, act) {
    const c = r.get(act.id); r.control(c)
    if (act.on && (hasCond(c, 'immobilized') || hasCond(c, 'stunned'))) fail('No puede despegar: IMMOBILIZED o STUNNED')
    c.flying = !!act.on; c.hover = !!act.hover
    if (c.flying) { delStatus(c, 'prone'); c.altitude = Math.max(0, Math.round(Number(act.altitude ?? c.altitude ?? 1))) } else c.altitude = 0
    r.log('flight', c.flying ? `${c.name} vuela${c.hover ? ' (estacionario)' : ''} a altura ${c.altitude}: pasa por encima de los obstáculos${c.hover ? '' : ' en línea recta'}, inmune a PRONE; si no se mueve en su turno, cae (p. 63).` : `${c.name} deja de volar.`, { actorId: c.id })
  },
  retry_meltdown(r, act) {
    const c = actor(r, act)
    if (c.meltdownAtTurn === null || c.stress <= 0) fail('No hay una fusión que se pueda evitar')
    spend(r, c, 'evitar la fusión', 'full', act.force)
    // errata del FAQ (p. 81): la fusión se evita repitiendo el chequeo de ENGINEERING como acción completa
    if (check(r, c, 'eng', 10, { label: 'Evitar la fusión: ENGINEERING' }).success) { c.meltdownAtTurn = null; addStatus(c, 'exposed'); r.log('stress', `${c.name} estabiliza el reactor: queda EXPOSED.`, { actorId: c.id }) }
  },

  // ---- pilotos (p. 71, 74–75)
  dismount(r, act) {
    const m = actor(r, act); const p = m.linkId ? r.get(m.linkId) : null
    if (m.kind !== 'pc' || !p || !p.mounted) fail('No hay un piloto adentro')
    if (hasStatus(m, 'destroyed')) { if (!onTurn(r, m) && !r.gm) fail(`No es el turno de ${m.name}`) } else spend(r, m, 'DISMOUNT', 'full', act.force)
    const cell = r.t.hasMap ? freeAdjacent(r, m, p!, act.cell) : null
    p!.mounted = false; p!.deployed = true; p!.cell = cell; p!.revealed = true; m.mounted = false
    r.log('action', `${p!.name} se baja de ${m.name}${hasStatus(m, 'destroyed') ? ' destruido' : ''} (DISMOUNT, p. 71).`, { actorId: m.id })
  },
  mount(r, act) {
    const p = actor(r, act); const m = act.target ? r.get(act.target) : p.linkId ? r.get(p.linkId) : null
    if (p.kind !== 'pilot' || !m) fail('Elegí el mecha')
    if (p.mounted) fail('Ya está montado')
    if (!alive(m!)) fail(`${m!.name} está destruido`)
    if (r.t.hasMap && !r.t.adjacent(p, m!)) fail('Tiene que estar adyacente al mecha (p. 71)')
    spend(r, p, 'MOUNT', 'full', act.force)
    if (m!.id !== p.linkId) fail('Por ahora solo se puede montar el propio mecha (para otros, el GM ajusta)')
    p.mounted = true; p.cell = null; m!.mounted = true
    r.log('action', `${p.name} sube a ${m!.name} (MOUNT, p. 71).`, { actorId: p.id })
  },
  eject(r, act) {
    const m = actor(r, act); const p = m.linkId ? r.get(m.linkId) : null
    if (m.kind !== 'pc' || !p || !p.mounted) fail('No hay un piloto adentro')
    if (m.ejected) fail('EJECT es de un solo uso hasta la próxima FULL REPAIR (p. 71)')
    if (!hasStatus(m, 'destroyed')) spend(r, m, 'EJECT', 'quick', act.force)
    let cell: string | null = null
    if (r.t.hasMap) {
      if (!act.cell) fail('Elegí dónde cae el piloto (hasta 6 casillas)')
      const d = Math.min(...r.t.cells(m).map(k => r.t.dist(parse(k)!, parse(act.cell)!)))
      if (d > 6) fail('EJECT: hasta 6 casillas (p. 71)')
      if (!r.t.fits(p!, act.cell)) fail('Esa casilla no está libre')
      cell = act.cell
    }
    p!.mounted = false; p!.deployed = true; p!.cell = cell; p!.revealed = true; m.mounted = false; m.ejected = true
    addCond(r, m, 'impaired', 'manual', 'eject')
    r.log('action', `${p!.name} se eyecta de ${m.name} (EJECT): el mecha queda IMPAIRED hasta la próxima FULL REPAIR (p. 71).`, { actorId: m.id })
  },
  jockey(r, act) {
    const p = actor(r, act)
    if (p.kind !== 'pilot') fail('JOCKEY es una acción de pilotos a pie')
    const opt = String(act.option ?? 'damage')
    if (!['distract', 'shred', 'damage'].includes(opt)) fail('Opción de JOCKEY: distract, shred o damage')
    spend(r, p, 'JOCKEY', 'full', act.force)
    let m: Combatant
    if (p.jockeyOn) m = r.get(p.jockeyOn)
    else {
      m = r.get(act.target)
      if (r.t.hasMap && !r.t.adjacent(p, m)) fail('JOCKEY: adyacente al mecha (p. 75)')
      const a = rollCheck(r.rng, p.stats.attackBonus, 0, `${p.name}: JOCKEY (GRIT)`), b = rollCheck(r.rng, m.stats.hull, 0, `${m.name}: HULL contra JOCKEY`)
      const ok = a.total >= b.total
      r.log('check', `${p.name} intenta trepar a ${m.name}: GRIT ${a.total} vs HULL ${b.total} → ${ok ? 'sube' : 'no lo logra'} (p. 75).`, { actorId: p.id })
      if (!ok) return
      p.jockeyOn = m.id; m.jockeyOn = p.id; p.cell = null
    }
    if (opt === 'distract') { addCond(r, m, 'impaired'); addCond(r, m, 'slowed'); r.log('status', `JOCKEY (Distract): ${m.name} queda IMPAIRED y SLOWED hasta el fin de su próximo turno.`, { actorId: p.id }) }
    if (opt === 'shred') addHeat(r, m, 2, `JOCKEY (Shred) de ${p.name}`)
    if (opt === 'damage') applyPacket(r, m, { parts: [{ type: 'Kinetic', amount: 4, ap: false }], source: `JOCKEY (Damage) de ${p.name}` })
  },
  shake_off(r, act) {
    const m = actor(r, act); if (!m.jockeyOn) fail('No tiene a nadie encima')
    const p = r.get(m.jockeyOn!)
    spend(r, m, 'sacarse al piloto', 'full', act.force)
    const a = rollCheck(r.rng, m.stats.hull, 0, `${m.name}: HULL para sacárselo`), b = rollCheck(r.rng, p.stats.attackBonus, 0, `${p.name}: GRIT para seguir agarrado`)
    const ok = a.total >= b.total
    r.log('check', `${m.name} intenta sacarse a ${p.name}: HULL ${a.total} vs GRIT ${b.total} → ${ok ? 'lo tira' : 'sigue encima'} (p. 75).`, { actorId: m.id })
    if (ok) { p.jockeyOn = null; m.jockeyOn = null; p.cell = r.t.hasMap ? freeAdjacent(r, m, p) : null }
  },
  jump_off(r, act) {
    const p = actor(r, act); if (!p.jockeyOn) fail('No está encima de un mecha')
    const m = r.get(p.jockeyOn!); p.jockeyOn = null; m.jockeyOn = null; p.cell = r.t.hasMap ? freeAdjacent(r, m, p, act.cell) : null
    r.log('move', `${p.name} se baja de ${m.name} (p. 75).`, { actorId: p.id })
  },
  fight(r, act) {
    const p = actor(r, act); if (p.kind !== 'pilot') fail('FIGHT es la acción de ataque de los pilotos a pie (p. 74)')
    const w = p.weapons.find(x => x.key === act.weapon); if (!w) fail('Arma no encontrada')
    spend(r, p, 'FIGHT', 'full', act.force)
    deliver(r, resolveWeaponAttack(r, p, w!, { weapon: w!.key, targets: act.targets ?? [act.target], center: act.center, aim: act.aim }, act.options ?? {}, 'fight'))
  },
  reload(r, act) {
    const p = actor(r, act); const w = p.weapons.find(x => x.key === act.weapon); if (!w) fail('Arma no encontrada')
    if (p.kind !== 'pilot') fail('RELOAD es para armas de piloto; los mechas recargan con STABILIZE (p. 71, 75)')
    spend(r, p, 'RELOAD', 'quick', act.force); w!.loaded = true
    r.log('action', `${p.name} recarga ${w!.name}.`, { actorId: p.id })
  },

  // ---- drones y desplegables (p. 105)
  deploy_item(r, act) {
    const o = actor(r, act)
    const kind = act.kind === 'drone' ? 'drone' : 'object'
    const cost: Cost = ['quick', 'full', 'free', 'protocol', 'none'].includes(act.cost) ? act.cost : 'quick'
    spend(r, o, `desplegar ${act.name || kind}`, cost, act.force)
    const item = buildDeployed(o, { kind, name: String(act.name || (kind === 'drone' ? 'Dron' : 'Desplegable')), size: act.size, hp: act.hp, evasion: act.evasion, edef: act.edef, armor: act.armor, systemKey: act.system })
    if (r.t.hasMap) {
      if (!act.cell) fail('Elegí dónde se despliega')
      const range = Math.max(1, Number(act.range) || 1)
      const d = Math.min(...r.t.cells(o).map(k => r.t.dist(parse(k)!, parse(act.cell)!)))
      if (d > range) fail(`Fuera de alcance: ${d} > ${range} (por defecto, adyacente)`)
      if (!r.t.fits(item, act.cell)) fail('No entra ahí')
      item.cell = act.cell
    }
    r.s.combatants.push(item)
    if (act.system) { const sy = o.systems.find(x => x.key === act.system); if (sy && sy.uses !== null) sy.uses = Math.max(0, sy.uses - 1) }
    r.log('place', `${o.name} despliega ${item.name} (${kind === 'drone' ? `dron: EVASION ${item.stats.evasion}, ${item.stats.hp} HP` : `objeto: EVASION ${item.stats.evasion}, ${item.stats.hp} HP`}).`, { actorId: o.id })
  },
  // ---- respuestas a lo pendiente (reacciones)
  respond(r, act) {
    const p = r.s.pending.find(x => x.id === act.pendingId); if (!p) fail('Esa reacción ya no está pendiente')
    if (p!.kind === 'brace') {
      const c = r.get(p!.targetId); if (!r.gm) r.control(c)
      r.s.pending = r.s.pending.filter(x => x !== p)
      if (act.choice === 'brace') {
        if (!canReact(r, c, 'brace')) fail(`${c.name} ya no puede reaccionar`)
        useReaction(r, c, 'brace'); c.braceUntilTurn = c.turnCount + 1; addStatus(c, 'braced')
        r.log('reaction', `${c.name}: BRACE — resistencia a todo el daño del ataque; +1 dificultad para atacarlo y turno restringido hasta el fin de su próximo turno (p. 73).`, { actorId: c.id })
        applyPacket(r, c, p!.packet, { brace: true })
      } else applyPacket(r, c, p!.packet)
      return resumeMoves(r)
    }
    // overwatch
    const ow = p as Extract<Pending, { kind: 'overwatch' }>
    const opp = ow.opportunities.find(o => o.combatantId === act.id); if (!opp) fail('Ese combatiente no tiene OVERWATCH disponible acá')
    const o = r.get(opp!.combatantId); if (!r.gm) r.control(o)
    ow.opportunities = ow.opportunities.filter(x => x !== opp)
    if (act.choice === 'overwatch') {
      if (!canReact(r, o, 'overwatch')) fail(`${o.name} ya no puede reaccionar`)
      if (!opp!.weaponKeys.includes(act.weapon)) fail('Esa arma no alcanza (THREAT)')
      useReaction(r, o, 'overwatch')
      r.log('reaction', `${o.name}: OVERWATCH contra ${r.get(ow.moverId).name} (p. 73).`, { actorId: o.id })
      const hits = resolveWeaponAttack(r, o, o.weapons.find(w => w.key === act.weapon)!, { weapon: act.weapon, targets: [ow.moverId] }, act.options ?? {}, 'overwatch')
      deliver(r, hits)
    } else r.log('reaction', `${o.name} no hace OVERWATCH.`, { actorId: o.id, gmOnly: o.kind === 'npc' })
    resumeMoves(r)
  }
}

/** Cuando ya nadie más puede reaccionar, el movimiento retenido sigue (OVERWATCH se resuelve antes de moverse, p. 73). */
function resumeMoves(r: Run) {
  if (r.s.pending.some(x => x.kind === 'brace')) return
  for (const p of r.s.pending.filter(x => x.kind === 'overwatch' && !x.opportunities.length)) finishPendingMove(r, p)
}

function finishPendingMove(r: Run, p: Pending) {
  if (p.kind !== 'overwatch') return
  r.s.pending = r.s.pending.filter(x => x !== p)
  const c = r.get(p.moverId)
  if (!alive(c) || !canAct(c) || hasCond(c, 'immobilized')) return r.log('move', `${c.name} ya no puede completar el movimiento.`, { actorId: c.id })
  if (!r.s.turn || r.s.turn.actorId !== c.id) return
  try { doMove(r, c, p.action.to, p.action.kind, undefined, p.action.altitude) } catch (e: any) { r.log('move', `${c.name} no completa el movimiento: ${e.message}`, { actorId: c.id }) }
}

/** Opciones de QUICK TECH (p. 69–70) y techs de NPC (p. 280). */
function techOption(r: Run, a: Combatant, o: any) {
  const opt = String(o.option)
  if (opt === 'system') {
    const s = a.systems.find(x => x.key === o.system && (x.kind === 'tech' || x.tags.some(t => ['tg_quick_tech', 'tg_full_tech', 'tg_invade'].includes(t.id))))
    if (!s) fail('Sistema de tech no encontrado'); if (s!.destroyed) fail(`${s!.name} está destruido`); if (!s!.charged) fail(`${s!.name}: sin recargar`)
    if (s!.uses === 0) fail(`${s!.name}: sin usos`)
    if (s!.uses !== null) s!.uses--; if (s!.recharge !== null) s!.charged = false
    if (o.target && (s!.attackBonus !== null && s!.attackBonus !== undefined || a.kind === 'pc') && o.attack !== false) {
      const x = r.get(o.target); const hit = techAttack(r, a, x, s!.name, a.kind === 'npc' ? Number(s!.attackBonus ?? a.stats.sys) : a.stats.techAttack, s!.accuracy ?? 0, o)
      r.log('info', `${s!.name}${hit ? ' (impacta)' : ' (falla)'}: ${s!.effect}`, { actorId: a.id })
    } else r.log('action', `${a.name}: ${s!.name}. ${s!.effect}`, { actorId: a.id })
    return
  }
  const x = o.target ? r.get(o.target) : null
  if (!x) fail('Elegí un objetivo')
  if (!inSensors(r, a, x!)) fail(`${x!.name} está fuera de SENSORS (${a.stats.sensors})`)
  if (opt === 'bolster') {
    if (x!.id === a.id) fail('BOLSTER: otro personaje')
    if (techImmune(x!)) fail(`${x!.name} es inmune a las acciones de tech`)
    x!.bolsterUntilTurn = x!.turnCount + 1
    return r.log('action', `${a.name}: BOLSTER a ${x!.name} (+2 accuracy en su próxima tirada de habilidad o salvación).`, { actorId: a.id })
  }
  if (opt === 'lock_on') {
    if (r.t.hasMap && !r.t.sightBetween(a, x!).los) fail('LOCK ON: requiere línea de visión (p. 70)')
    if (hasStatus(x!, 'shut_down')) fail(`${x!.name} está SHUT DOWN: inmune a tech`)
    addCond(r, x!, 'lock_on', 'manual'); delStatus(a, 'hidden')
    return r.log('action', `${a.name}: LOCK ON a ${x!.name}.`, { actorId: a.id })
  }
  if (opt === 'scan') {
    if (r.t.hasMap && !r.t.sightBetween(a, x!).los) fail('SCAN: requiere línea de visión (p. 70)')
    x!.scanned = true
    return r.log('action', `${a.name}: SCAN a ${x!.name} — ${x!.label}. HP ${x!.hp}/${x!.stats.hp}, ARMOR ${x!.stats.armor}, EVASION ${x!.stats.evasion}, E-DEF ${x!.stats.edef}, SPEED ${x!.stats.speed}, HEAT ${x!.heat}/${x!.stats.heatcap}, STRUCTURE ${x!.structure}, STRESS ${x!.stress}. Armas: ${x!.weapons.map(w => w.name).join(', ') || '—'}.`, { actorId: a.id })
  }
  if (opt === 'invade') {
    if (x!.side === a.side && !o.hostile) { // aliado dispuesto: éxito automático, no es ataque, sin calor (p. 70)
      return r.log('action', `${a.name}: INVADE a ${x!.name} (aliado dispuesto, éxito automático).`, { actorId: a.id })
    }
    const hit = techAttack(r, a, x!, 'INVADE', a.kind === 'npc' ? a.stats.sys : a.stats.techAttack, 0, o)
    if (!hit) return
    deliver(r, [{ target: x!, packet: { parts: [{ type: 'Heat', amount: 2, ap: true }], source: `INVADE de ${a.name}`, attackerId: a.id } }])
    if (!o.invasion || o.invasion === 'fragment') { addCond(r, x!, 'impaired'); addCond(r, x!, 'slowed'); r.log('status', `FRAGMENT SIGNAL: ${x!.name} queda IMPAIRED y SLOWED hasta el fin de su próximo turno.`, { actorId: a.id }) }
    else r.log('info', `Opción de INVADE: ${o.invasion}.`, { actorId: a.id })
    return
  }
  fail('Opción de tech desconocida')
}
/** SHUT DOWN (p. 72) y BIOLOGICAL (sin HEAT CAP, p. 282): inmunes a tech salvo SCAN y LOCK ON. */
const techImmune = (x: Combatant) => hasStatus(x, 'shut_down') || x.kind === 'pilot' || x.kind === 'object' || (x.kind === 'npc' && x.stats.heatcap === 0)
function techAttack(r: Run, a: Combatant, x: Combatant, name: string, bonus: number, accuracy: number, o: any) {
  if (techImmune(x)) fail(`${x.name} es inmune a los ataques de tech (SHUT DOWN o BIOLOGICAL)`)
  if (hasStatus(x, 'hidden')) fail(`${x.name} está HIDDEN`)
  if (r.t.hasMap && !r.t.sightBetween(a, x).los) fail('Los ataques de tech requieren línea de visión (p. 64)')
  const acc = attackAccuracy(r, a, x, null, 'tech', 'none', { acc: (o.acc ?? 0) + accuracy, diff: o.diff, consumeLockOn: o.consumeLockOn })
  const ck = rollCheck(r.rng, bonus, acc.net, `${a.name} → ${x.name} (${name})`), hit = ck.total >= x.stats.edef
  if (acc.lock) delCond(x, 'lock_on')
  delStatus(a, 'hidden')
  r.log('attack', `${a.name} → ${x.name}: ${name} ${ck.total} (d20 ${ck.d20} ${fmtSigned(bonus)}${ck.acc.dice.length ? ` ${fmtAcc(ck.acc)}` : ''}) vs E-DEF ${x.stats.edef} → ${hit ? 'impacta' : 'falla'}${acc.why.length ? ` [${acc.why.join(', ')}]` : ''}`, { actorId: a.id, rolls: ck })
  return hit
}

// ============================================================ API del motor
export function applyAction(state: CombatState, action: any, ctx: CombatContext) {
  const s: CombatState = structuredClone(state)
  const r = new Run(s, ctx)
  const type = String(action?.type ?? '')
  const h = H[type]; if (!h) fail(`Acción desconocida: ${type}`)
  if (s.phase === 'ended' && !['reopen', 'note', 'roll'].includes(type)) fail('El combate terminó')
  if (s.phase === 'setup' && !['start', 'place', 'deploy', 'reveal', 'scan_mark', 'remove', 'add_combatant', 'adjust', 'condition', 'status', 'settings', 'note', 'roll', 'end', 'fly', 'dice_mode'].includes(type)) fail('El combate todavía no empezó')
  const reactionTypes = ['respond', 'skip_pending', 'note', 'roll', 'adjust', 'condition', 'status', 'end', 'save', 'damage', 'heal', 'dice_mode']
  if (s.pending.length && !reactionTypes.includes(type)) fail('Primero hay que resolver las reacciones pendientes')
  h(r, action)
  if (s.settings.fog && ctx.map) s.fog = computeFog(s, ctx.map, s.fog)
  else delete s.fog
  return { state: s, events: r.events }
}

/** Consultas sin cambios: alcance de movimiento, línea de visión, objetivos de un arma. */
export function queryCombat(state: CombatState, q: any, ctx: CombatContext) {
  const t = new Tactical(ctx.map, state)
  if (q.type === 'template') {
    const src = q.pattern === 'Burst' ? state.combatants.find(c => c.deployed && c.cell && t.cells(c).includes(String(q.origin))) ?? null : null
    return { cells: [...templateCells(t, String(q.pattern), Math.max(1, Number(q.val) || 1), src?.cell ?? String(q.origin), q.aim ? String(q.aim) : null, src)] }
  }
  if (q.type === 'charge') {
    const c = state.combatants.find(x => x.id === q.id); if (!c) fail('Combatiente no encontrado')
    const s = c!.systems.find(x => x.key === q.system), auto = s && automationFor(s.id); if (!auto) fail('Rasgo sin automatización')
    const run = { t, s: state } as any
    const reach = chargeReach(run, c!, auto!)
    const w = c!.weapons.find(x => auto!.weapon.test(x.name))
    return { straight: auto!.straight, target: auto!.target, weapon: w?.key ?? null, source: auto!.source, cells: [...reach.entries()].filter(([, v]) => v.end).map(([k, v]) => ({ cell: k, cost: v.cost, path: v.path })) }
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
    const melee = w ? isMelee(w) : false, max = w ? (melee ? threatOf(w) : Number(rangeOf(w, 'Range') ?? 0) + (patternOf(w)?.type !== 'Blast' ? patternOf(w)?.val ?? 0 : 0)) : a!.stats.sensors
    const run = new Run(state, ctx)
    return state.combatants.filter(x => x.id !== a!.id && alive(x) && x.cell).map(x => {
      const sgt = t.sightBetween(a!, x), cover = melee || x.section ? 'none' : sgt.cover
      // modificadores que el motor aplica solo (p. 64–66, 77–78): se muestran en la ventana de ataque
      const m = attackAccuracy(run, a!, x, w ?? null, w ? (melee ? 'melee' : 'ranged') : 'tech', cover as Cover, { consumeLockOn: q.consumeLockOn !== false })
      return { id: x.id, distance: sgt.distance, inRange: sgt.distance === null || sgt.distance <= max, los: sgt.los, cover, mods: m.parts, net: m.net }
    })
  }
  fail('Consulta desconocida')
}

export { fail as ruleFail }
export const combatStatus = (s: CombatState) => s.phase

// ============================================================ vista por espectador
export function viewCombat(state: CombatState, viewer: CombatViewer) {
  const gm = viewer.role === 'gm'
  const fogged = !gm && !!state.settings.fog && !!state.fog
  const seen = new Set(state.fog?.seen ?? [])
  const visible = (c: Combatant) => gm || c.kind === 'pc' || c.side === 'player' || (c.revealed && c.deployed && (!fogged || seen.has(c.id)))
  const showNumbers = (c: Combatant) => gm || !!c.section || c.side === 'player' || c.scanned || state.settings.showNpcNumbers
  const mine = (c: Combatant) => c.controller === viewer.userId
  const combatants = state.combatants.filter(visible).map(c => {
    const full = showNumbers(c)
    const hiddenFromMe = !gm && c.side !== 'player' && c.statuses.includes('hidden')
    const base = {
      ...c, systems: c.systems.map(x => { const au = automationFor(x.id); return au ? { ...x, auto: { kind: au.kind, straight: au.straight, target: au.target, onDestroyed: !!au.onDestroyed, source: au.source } } : x }), mine: mine(c), dangerZone: dangerZone(c), remainingTurns: remainingIn(state)(c) ? Math.max(0, c.activations - c.turnsThisRound) : 0,
      cell: hiddenFromMe ? null : c.cell
    }
    if (full) return base
    // Sin SCAN los jugadores ven el estado general, no los números (DECISIÓN del proyecto)
    const pct = c.stats.hp ? c.hp / c.stats.hp : 0
    return {
      ...base, stats: { size: c.stats.size } as any, hp: null, heat: null, structure: null, stress: null, repairs: null, burn: c.burn > 0 ? -1 : 0, overshield: null,
      weapons: [], systems: [], notes: '', ref: { classId: c.ref.classId, tier: c.ref.tier }, resist: [], immune: [],
      health: c.statuses.includes('destroyed') ? 'destroyed' : pct > 0.66 ? 'healthy' : pct > 0.33 ? 'damaged' : 'critical'
    }
  })
  const ids = new Set(combatants.map(c => c.id))
  return {
    ...state,
    combatants,
    fog: state.settings.fog && state.fog ? { visible: state.fog.visible, explored: state.fog.explored } : null,
    pending: state.pending.filter(p => gm || (p.kind === 'brace' ? ids.has(p.targetId) : true)).map(p => p.kind === 'overwatch' && !gm
      ? { ...p, opportunities: p.opportunities.filter(o => state.combatants.find(c => c.id === o.combatantId)?.controller === viewer.userId) }
      : p),
    log: state.log.filter(e => gm || !e.gmOnly).slice(-400),
    turn: state.turn && (gm || ids.has(state.turn.actorId)) ? state.turn : state.turn ? { ...state.turn, actorId: null, hidden: true } : null
  }
}
