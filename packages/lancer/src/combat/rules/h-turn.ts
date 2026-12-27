/** Motor de combate de Lancer — parte `h-turn` (separado de engine.ts; ver engine.ts para la API). */
import { roundEnded } from './objective'
import { offerMoves } from './attacks'
import { moveOptionsFor } from '../automations'
import type { CombatContext, CombatViewer } from '@vtt/core'
import { d3, die, parseDice, rollAccuracy, rollCheck, rollDamage, type Rng } from '../dice'
import { buildDeployed, buildSection, tagOf } from '../build'
import { automationFor } from '../automations'
import { Tactical, alive, cellOf, parse, type Cover } from '../geo'
import { CONDITIONS, STATUSES, type Combatant, type CombatState, type ConditionId, type DamagePacket, type DamagePart, type DamageType, type Pending, type Side, type StatusId, type TurnState, type WeaponState } from '../types'
import { H } from '../engine'
import { Handler, remainingIn, actor, canAct, delStatus, fail, forbid, grappling, hasCond, hasStatus, onTurn, spend } from './core'
import { endTurn, nextSideAfter, startTurn } from './turns'
import { doMove, moveReactions } from './movement'
import { dragGrappled, grappleHeld, pruneGrapples } from './grapple'
import { pinned } from './pins'

/** Acciones: turnos y movimiento. */
export const H_TURN: Record<string, Handler> = {
  start_turn(r, act) { const c = r.get(act.id); if (!r.gm) r.control(c); startTurn(r, c, !!act.force && r.gm) },
  end_turn(r, act) { const t = r.s.turn; if (!t) fail('No hay un turno en curso'); const c = r.get(t!.actorId); if (!r.gm) r.control(c); endTurn(r, act.next ? String(act.next) : undefined) },
  /** El GM descarta el turno extra de SPEC OPS de esta ronda (COORDINATED CARNAGE es opcional). */
  skip_extra_turn(r) { if (!r.gm) forbid('Solo el GM'); r.s.specOpsExtraRound = r.s.round; r.log('turn', 'El GM descarta el turno extra de SPEC OPS esta ronda.')
    if (!r.s.turn && !r.s.combatants.some(remainingIn(r.s))) { roundEnded(r, r.s.round); r.s.round++; for (const x of r.s.combatants) x.turnsThisRound = 0; r.s.nextSide = nextSideAfter(r.s, r.s.lastSide ?? 'hostile'); r.log('round', `Ronda ${r.s.round}.`) } },

  // ---- movimiento
  move(r, act) {
    const c = actor(r, act), t = r.s.turn
    if (!t || !onTurn(r, c)) fail(`No es el turno de ${c.name}`)
    if (grappleHeld(r, c)) fail(`${c.name} está agarrado (GRAPPLE): se mueve con quien lo agarra (p. 69)`)
    if (!canAct(c) || hasCond(c, 'immobilized')) fail(`${c.name} no puede moverse (${hasCond(c, 'immobilized') ? 'IMMOBILIZED' : 'STUNNED'})`)
    // BRACE (p. 73) prohíbe el movimiento normal (estándar), no el de un BOOST, que es la acción rápida permitida
    if (t!.braceRestricted && t!.boostLeft <= 0) fail('Después de BRACE no podés moverte normalmente; usá tu acción rápida para BOOST (p. 73)')
    if (r.s.pending.length) fail('Hay reacciones pendientes')
    const opps = moveReactions(r, c)
    if (opps.length) {
      r.s.pending.push({ id: `p${r.s.logSeq + 1}`, kind: 'overwatch', moverId: c.id, action: { to: act.to, kind: 'standard', altitude: act.altitude }, opportunities: opps })
      const names = (xs: typeof opps) => xs.map(o => r.get(o.combatantId).name).join(', ')
      const ow = opps.filter(o => o.weaponKeys.length), mt = opps.filter(o => o.movingTarget)
      if (ow.length) r.log('pending', `${c.name} empieza a moverse dentro de la THREAT de ${names(ow)}: pueden hacer OVERWATCH (p. 73).`, { actorId: c.id })
      if (mt.length) r.log('pending', `${c.name} empieza a moverse suprimido por ${names(mt)}: puede usar MOVING TARGET.`, { actorId: c.id })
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
    // Afterburners solo volando (p. 89); Unstoppable Force 1/round (p. 97)
    r.s.turn!.afterburner = !!c.flying && moveOptionsFor(c).some(o => o.key === 'afterburners')
    offerMoves(r, c, moveOptionsFor(c).filter(o => o.trigger === 'boost' && (o.key !== 'afterburners' || !!c.flying) && !(o.perRound && c.usedRound?.[o.key] === r.s.round)))
    if (act.to) H.move(r, act)
  },
  stand(r, act) {
    const c = actor(r, act), t = r.s.turn
    if (!t || !onTurn(r, c)) fail(`No es el turno de ${c.name}`)
    if (!hasStatus(c, 'prone')) fail(`${c.name} no está PRONE`)
    if (hasCond(c, 'immobilized')) fail('IMMOBILIZED: no puede pararse (p. 77)')
    if (t!.moved || t!.standardLeft < c.stats.speed) fail('Pararse reemplaza el movimiento estándar (p. 77)')
    t!.standardLeft = 0; delStatus(c, 'prone'); r.log('action', `${c.name} se pone de pie.`, { actorId: c.id })
    offerMoves(r, c, moveOptionsFor(c).filter(o => o.trigger === 'stand'))
  },
  forced_move(r, act) {
    const c = r.get(act.id), by = act.by ? r.get(act.by) : null
    const allowance = by && r.s.turn?.actorId === by.id ? r.s.turn.knockback[c.id] ?? 0 : 0
    if (!r.gm) { if (!by) forbid('Solo el GM mueve personajes ajenos'); r.control(by!); if (!allowance) fail('No hay KNOCKBACK disponible contra ese objetivo') }
    if (pinned(r, c) && !(r.gm && act.force)) fail(`${c.name} no se puede mover de ninguna manera (PINNING SPIRE)`)
    if (!c.cell || !act.to) fail('Falta la celda')
    const from = cellOf(c)!, to = parse(act.to)!, d = r.t.hasMap ? r.t.dist(from, to) : 0
    if (!r.gm && d > allowance) fail(`KNOCKBACK ${allowance}: no podés empujar ${d} casillas`)
    if (by?.cell && r.t.hasMap && r.t.dist(cellOf(by)!, to) <= r.t.dist(cellOf(by)!, from)) fail('El empujón tiene que alejar al objetivo en línea recta (p. 105)')
    if (!r.t.fits(c, act.to, { flying: !!c.flying })) fail('La celda de destino está obstruida')
    const prev = c.cell
    c.cell = act.to; dragGrappled(r, c, prev!); pruneGrapples(r); if (by && r.s.turn) r.s.turn.knockback[c.id] = Math.max(0, allowance - d)
    r.log('move', `${c.name} es empujado ${d} casillas (movimiento involuntario: no provoca reacciones, p. 62).`, { actorId: c.id })
  },
  disengage(r, act) { const c = actor(r, act); spend(r, c, 'DISENGAGE', 'full', act.force); r.s.turn!.disengaged = true; r.log('action', `${c.name}: DISENGAGE (ignora el enfrentamiento y las reacciones al moverse este turno, p. 71).`, { actorId: c.id }) },

  // ---- ataques
}
