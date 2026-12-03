/** Motor de combate de Lancer — parte `tech` (separado de engine.ts; ver engine.ts para la API). */
import type { CombatContext, CombatViewer } from '@vtt/core'
import { d3, die, parseDice, rollAccuracy, rollCheck, rollDamage, type Rng } from '../dice'
import { buildDeployed, buildSection, tagOf } from '../build'
import { automationFor } from '../automations'
import { Tactical, alive, cellOf, parse, type Cover } from '../geo'
import { CONDITIONS, STATUSES, type Combatant, type CombatState, type ConditionId, type DamagePacket, type DamagePart, type DamageType, type Pending, type Side, type StatusId, type TurnState, type WeaponState } from '../types'
import { Run, addCond, canAct, delCond, delStatus, fail, fmtAcc, fmtSigned, hasCond, hasStatus, inSensors } from './core'
import { doMove } from './movement'
import { attackAccuracy, deliver } from './attacks'

/** Cuando ya nadie más puede reaccionar, el movimiento retenido sigue (OVERWATCH se resuelve antes de moverse, p. 73). */
export function resumeMoves(r: Run) {
  if (r.s.pending.some(x => x.kind === 'brace')) return
  for (const p of r.s.pending.filter(x => x.kind === 'overwatch' && !x.opportunities.length)) finishPendingMove(r, p)
}

export function finishPendingMove(r: Run, p: Pending) {
  if (p.kind !== 'overwatch') return
  r.s.pending = r.s.pending.filter(x => x !== p)
  const c = r.get(p.moverId)
  if (!alive(c) || !canAct(c) || hasCond(c, 'immobilized')) return r.log('move', `${c.name} ya no puede completar el movimiento.`, { actorId: c.id })
  if (!r.s.turn || r.s.turn.actorId !== c.id) return
  try { doMove(r, c, p.action.to, p.action.kind, undefined, p.action.altitude) } catch (e: any) { r.log('move', `${c.name} no completa el movimiento: ${e.message}`, { actorId: c.id }) }
}

/** Opciones de QUICK TECH (p. 69–70) y techs de NPC (p. 280). */
export function techOption(r: Run, a: Combatant, o: any) {
  const opt = String(o.option)
  if (opt === 'system') {
    const s = a.systems.find(x => x.key === o.system && (x.kind === 'tech' || x.tags.some(t => ['tg_quick_tech', 'tg_full_tech', 'tg_invade'].includes(t.id))))
    if (!s) fail('Sistema de tech no encontrado'); if (s!.destroyed) fail(`${s!.name} está destruido`); if (!s!.charged) fail(`${s!.name}: sin recargar`)
    if (s!.uses === 0) fail(`${s!.name}: sin usos`)
    if (s!.uses !== null) s!.uses--; if (s!.recharge !== null) s!.charged = false
    if (o.target && (s!.attackBonus !== null && s!.attackBonus !== undefined || a.kind === 'pc') && o.attack !== false) {
      const x = r.get(o.target); const hit = techAttack(r, a, x, s!.name, a.kind === 'npc' ? Number(s!.attackBonus ?? a.stats.sys) : a.stats.techAttack, s!.accuracy ?? 0, o)
      r.log('info', `${s!.name}${hit ? ' (impacta)' : ' (falla)'}: ${s!.effect}`, { actorId: a.id, ...(hit && s!.effect ? { ref: { effects: { actorId: a.id, key: s!.key, part: 'effect', targetIds: [x.id] } } } : {}) })
    } else r.log('action', `${a.name}: ${s!.name}. ${s!.effect}`, { actorId: a.id, ...(s!.effect ? { ref: { effects: { actorId: a.id, key: s!.key, part: 'effect', targetIds: o.target ? [String(o.target)] : [] } } } : {}) })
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
export const techImmune = (x: Combatant) => hasStatus(x, 'shut_down') || x.kind === 'pilot' || x.kind === 'object' || (x.kind === 'npc' && x.stats.heatcap === 0)
export function techAttack(r: Run, a: Combatant, x: Combatant, name: string, bonus: number, accuracy: number, o: any) {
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
