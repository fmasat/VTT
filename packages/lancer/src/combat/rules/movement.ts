/** Motor de combate de Lancer — parte `movement` (separado de engine.ts; ver engine.ts para la API). */
import type { CombatContext, CombatViewer } from '@vtt/core'
import { d3, die, parseDice, rollAccuracy, rollCheck, rollDamage, type Rng } from '../dice'
import { buildDeployed, buildSection, tagOf } from '../build'
import { automationFor } from '../automations'
import { Tactical, alive, cellOf, parse, type Cover } from '../geo'
import { CONDITIONS, STATUSES, type Combatant, type CombatState, type ConditionId, type DamagePacket, type DamagePart, type DamageType, type OverwatchOpportunity, type Pending, type Side, type StatusId, type TurnState, type WeaponState } from '../types'
import { Run, canReact, fail, hasStatus } from './core'
import { dangerousCheck } from './turns'
import { threatOf, usable } from './attacks'
import { dragGrappled } from './grapple'
import { movingTargetWeapons } from './suppress'

// ============================================================ movimiento (p. 62–63, 69)
export function doMove(r: Run, c: Combatant, to: string, kind: 'standard' | 'boost', path?: string[], altitude?: number) {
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

/** Reacciones a que alguien empiece a moverse: OVERWATCH y MOVING TARGET, una entrada por personaje. */
export function moveReactions(r: Run, mover: Combatant): OverwatchOpportunity[] {
  const out: OverwatchOpportunity[] = overwatchOpportunities(r, mover)
  for (const o of r.s.combatants) {
    const movingTarget = movingTargetWeapons(r, o, mover); if (!movingTarget.length) continue
    const cur = out.find(x => x.combatantId === o.id)
    if (cur) cur.movingTarget = movingTarget; else out.push({ combatantId: o.id, weaponKeys: [], movingTarget })
  }
  return out
}

/** Oportunidades de OVERWATCH al empezar a moverse dentro de la THREAT de un hostil (p. 73). */
export function overwatchOpportunities(r: Run, mover: Combatant) {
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
