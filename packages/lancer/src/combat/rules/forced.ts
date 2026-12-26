/**
 * PREDATORY LOGIC (Witch, `npcf_predatory_logic_witch`; Core Rulebook, clase WITCH): "On a success, the target immediately
 * and as a reaction uses a weapon chosen by the Witch to attack a character within Range chosen by the Witch."
 * El tech impacta → queda pendiente hasta que quien controla a la Witch elige arma y objetivo → ataca el afectado.
 */
import { tagOf } from '../build'
import { alive } from '../geo'
import type { Combatant, Pending, WeaponState } from '../types'
import { attackAction, deliver, isCharacter, patternOf, resolveWeaponAttack, usable } from './attacks'
import { Run, canReact, delStatus, fail } from './core'
import { interruptForMimic } from './talents'

type ForcedPending = Extract<Pending, { kind: 'forced_attack' }>
const NAME = 'PREDATORY LOGIC'
export const isPredatoryLogic = (systemId: string) => systemId === 'npcf_predatory_logic_witch'

/**
 * Armas que se pueden elegir. Decisión de Franco (26/12): valen las reglas generales de cada arma, así que quedan afuera SUPERHEAVY
 * ("can only be fired as part of a BARRAGE", p. 70–71) y ORDNANCE (solo al inicio del turno propio, p. 105).
 */
export const forcedWeapons = (x: Combatant): WeaponState[] => x.weapons.filter(w => usable(w) && w.size !== 'Superheavy' && !tagOf(w.tags, 'tg_ordnance'))

/** El tech impactó a `x`: deja pendiente la elección de arma y objetivo, si `x` puede reaccionar y tiene con qué. */
export function offerForcedAttack(r: Run, a: Combatant, x: Combatant) {
  // "as a reaction": gasta la reacción de este turno; quien no puede reaccionar no ataca (p. 61, 73)
  if (!canReact(r, x, NAME)) return r.log('info', `${NAME}: ${x.name} no puede usar reacciones ahora, así que no ataca.`, { actorId: a.id })
  if (!forcedWeapons(x).length) return r.log('info', `${NAME}: ${x.name} no tiene un arma que se pueda usar.`, { actorId: a.id })
  r.s.pending.push({ id: `p${r.s.logSeq + 1}_pl`, kind: 'forced_attack', actorId: a.id, targetId: x.id })
  r.log('pending', `${NAME}: ${a.name} elige con qué arma ataca ${x.name} y a quién.`, { actorId: a.id })
}

export function respondForced(r: Run, p: ForcedPending, act: any) {
  r.control(r.get(p.actorId))
  const x = r.get(p.targetId)
  r.s.pending = r.s.pending.filter(y => y !== p)
  if (act.choice !== 'attack') return r.log('reaction', `${NAME}: ${x.name} no ataca.`, { actorId: p.actorId })
  if (!alive(x)) fail(`${x.name} ya está destruido`)
  const w = forcedWeapons(x).find(y => y.key === act.weapon); if (!w) fail('Esa arma no se puede usar')
  const targets: string[] = (Array.isArray(act.targets) ? act.targets : []).map(String)
  if (!patternOf(w!) && targets.some(id => !isCharacter(r.get(id)))) fail(`${NAME}: el objetivo tiene que ser un personaje`)
  x.lastReactionTurn = r.s.turnSeq; delStatus(x, 'hidden')
  r.log('reaction', `${NAME}: ${x.name} ataca con ${w!.name} como reacción.`, { actorId: x.id })
  const aim = act.aim ? String(act.aim) : undefined
  const attack = { type: 'forced_attack', id: x.id, attacks: [{ weapon: w!.key, targets, ...(aim ? { center: aim, aim } : {}), ...(act.damageType ? { damageType: String(act.damageType) } : {}) }] }
  if (!interruptForMimic(r, x, targets, attack)) resumeAttack(r, x, attack)
}

/** Resuelve un ataque retenido por una interrupción: el forzado no gasta acciones; el resto sigue como un ataque común. */
export function resumeAttack(r: Run, a: Combatant, action: any) {
  if (action.type !== 'forced_attack') return attackAction(r, a, action)
  const spec = action.attacks[0]
  deliver(r, resolveWeaponAttack(r, a, a.weapons.find(w => w.key === spec.weapon)!, spec, {}, 'forced'))
}
