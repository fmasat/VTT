/** Motor de combate de Lancer — parte `grapple` (separado de engine.ts; ver engine.ts para la API). */
import type { CombatContext, CombatViewer } from '@vtt/core'
import { d3, die, parseDice, rollAccuracy, rollCheck, rollDamage, type Rng } from '../dice'
import { buildDeployed, buildSection, tagOf } from '../build'
import { automationFor } from '../automations'
import { Tactical, alive, cellOf, parse, type Cover } from '../geo'
import { CONDITIONS, STATUSES, type Combatant, type CombatState, type ConditionId, type DamagePacket, type DamagePart, type DamageType, type Pending, type Side, type StatusId, type TurnState, type WeaponState } from '../types'
import { Run, check, fail } from './core'

// ============================================================ vuelo y GRAPPLE
/** Vuelo (p. 63, FAQ): con daño de STRUCTURE o STRESS en vuelo, AGILITY check o empieza a caer. La caída la resuelve el GM. */
export function flyingNotice(r: Run, c: Combatant, what: string) {
  if (c.flying) r.log('flight', `${c.name} vuela y recibió daño de ${what}: AGILITY check o empieza a caer (errata del FAQ: check, no save). La caída la resuelve el GM.`, { actorId: c.id })
}
/**
 * GRAPPLE (p. 69): se suman los SIZE de cada lado. El más grande arrastra al más chico (que queda inmovilizado);
 * con el mismo SIZE manda quien ganó el último HULL enfrentado.
 */
export function largerOf(r: Run, a: Combatant, d: Combatant): Combatant | null {
  const gs = (r.s.grapples ?? []).filter(g => g.defenderId === d.id)
  const sa = gs.reduce((t, g) => t + r.get(g.attackerId).stats.size, 0) || a.stats.size
  const g0 = gs.find(g => g.attackerId === a.id)
  if (sa === d.stats.size) return g0?.larger ? r.get(g0.larger) : null
  return sa > d.stats.size ? a : d
}
/** ¿Está retenido por un GRAPPLE (no es el más grande)? */
export function grappleHeld(r: Run, c: Combatant) {
  return (r.s.grapples ?? []).some(g => {
    if (g.attackerId !== c.id && g.defenderId !== c.id) return false
    const lg = largerOf(r, r.get(g.attackerId), r.get(g.defenderId))
    return lg ? lg.id !== c.id : true
  })
}
/** El más grande se mueve y arrastra al agarrado a la casilla libre adyacente más cercana a donde estaba. */
export function dragGrappled(r: Run, mover: Combatant, _from: string) {
  if (!r.t.hasMap) return
  for (const g of r.s.grapples ?? []) {
    if (g.attackerId !== mover.id && g.defenderId !== mover.id) continue
    const other = r.get(g.attackerId === mover.id ? g.defenderId : g.attackerId)
    if (largerOf(r, r.get(g.attackerId), r.get(g.defenderId))?.id !== mover.id || !other.cell) continue
    if ((r.s.pins ?? []).some(p => p.witchId === other.id || p.targetId === other.id)) continue   // PINNING SPIRE: no se lo puede mover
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
export function pruneGrapples(r: Run) {
  if (!r.t.hasMap) return
  const before = r.s.grapples ?? []
  r.s.grapples = before.filter(g => { const a = r.get(g.attackerId), d = r.get(g.defenderId); return alive(a) && alive(d) && r.t.adjacent(a, d) })
  for (const g of before) if (!r.s.grapples.includes(g)) r.log('info', `Termina el GRAPPLE entre ${r.get(g.attackerId).name} y ${r.get(g.defenderId).name}.`)
}
/** Celda libre adyacente para un piloto que baja (o queda) junto a su mecha. */
export function freeAdjacent(r: Run, of: Combatant, who: Combatant, prefer?: string) {
  if (prefer) {
    if (!r.t.fits(who, prefer)) fail('Esa casilla no está libre')
    const save = who.cell; who.cell = prefer; const ok = r.t.adjacent(of, who); who.cell = save
    if (!ok) fail('Tiene que ser una casilla adyacente')
    return prefer
  }
  for (const k of r.t.cells(of)) for (const n of r.t.cellsInRadius(parse(k)!, 1)) if (r.t.fits(who, n)) return n
  return fail('No hay casillas libres alrededor')
}
