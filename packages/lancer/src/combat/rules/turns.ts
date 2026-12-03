/** Motor de combate de Lancer — parte `turns` (separado de engine.ts; ver engine.ts para la API). */
import type { CombatContext, CombatViewer } from '@vtt/core'
import { d3, die, parseDice, rollAccuracy, rollCheck, rollDamage, type Rng } from '../dice'
import { buildDeployed, buildSection, tagOf } from '../build'
import { automationFor } from '../automations'
import { Tactical, alive, cellOf, parse, type Cover } from '../geo'
import { CONDITIONS, STATUSES, type Combatant, type CombatState, type ConditionId, type DamagePacket, type DamagePart, type DamageType, type Pending, type Side, type StatusId, type TurnState, type WeaponState } from '../types'
import { CONDITION_NAMES, Run, canAct, check, delStatus, fail, forbid, hasCond, remainingIn } from './core'
import { applyPacket, meltdown } from './damage'
import { grappleHeld } from './grapple'

// ============================================================ turnos (p. 60)
export function sideHasTurns(s: CombatState, side: Side) { return s.combatants.some(c => c.side === side && remainingIn(s)(c)) }
export function nextSideAfter(s: CombatState, last: Side): Side {
  const other: Side = last === 'player' ? 'hostile' : 'player'
  return sideHasTurns(s, other) ? other : last
}

export function startTurn(r: Run, c: Combatant, force: boolean) {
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

export function endTurn(r: Run) {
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
export function dangerousCheck(r: Run, c: Combatant) {
  if (c.dangerousCheckedRound === r.s.round) return
  c.dangerousCheckedRound = r.s.round
  if (!check(r, c, 'eng', 10, { label: 'Terreno peligroso: ENGINEERING' }).success) {
    const type = r.s.settings.dangerousDamageType
    applyPacket(r, c, { parts: [{ type, amount: 5, ap: type === 'Burn' }], source: 'terreno peligroso' })
  }
}
