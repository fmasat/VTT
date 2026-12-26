/**
 * Motor de combate de Lancer — PINNING SPIRE (White Witch, licencia 1; texto del LCP `ms_pinning_spire`, fuente SSC):
 * "You and one character within Range 3 and line of sight become Immobilized and cannot be moved in any way. For the
 * duration, the target always considers you within range for melee attacks. On any subsequent turn, you can end this
 * effect as a protocol, or your target can end it by successfully hitting you with a ranged or melee attack. This
 * condition can't be removed any other way."
 *
 * Decisiones de diseño de Franco (16/12): el objetivo puede atacar en melee a la witch sin importar THREAT, pero sigue
 * haciendo falta línea de visión; RAM, GRAPPLE e IMPROVISED ATTACK cuentan como ataques melee.
 * INFERENCIA: si uno de los dos queda destruido, el vínculo termina.
 */
import { alive } from '../geo'
import type { Combatant, Pin } from '../types'
import { CONDITION_NAMES, Handler, Run, actor, addCond, delCond, fail, hasCond, onTurn, spend } from './core'

export const PINNING_SPIRE = 'ms_pinning_spire'
const SRC = 'Pinning Spire'

const pinsOf = (r: Run, c: Combatant) => (r.s.pins ?? []).filter(p => p.witchId === c.id || p.targetId === c.id)
/** ¿Está sujeto por un PINNING SPIRE (como witch o como objetivo)? No se lo puede mover de ninguna manera. */
export const pinned = (r: Run, c: Combatant) => pinsOf(r, c).length > 0
/** El atacante es el objetivo de un PINNING SPIRE de `x`: considera a `x` dentro del alcance melee. */
export const pinReach = (r: Run, a: Combatant, x: Combatant) => (r.s.pins ?? []).some(p => p.targetId === a.id && p.witchId === x.id)

/** Quita el vínculo y, si ya no queda otro, el IMMOBILIZED que daba. */
function endPin(r: Run, p: Pin, why: string) {
  r.s.pins = (r.s.pins ?? []).filter(x => x !== p)
  for (const id of [p.witchId, p.targetId]) {
    const c = r.s.combatants.find(x => x.id === id)
    if (c && !pinned(r, c) && c.conditions.some(k => k.id === 'immobilized' && k.source === SRC)) delCond(c, 'immobilized')
  }
  r.log('status', `Termina PINNING SPIRE entre ${r.get(p.witchId).name} y ${r.get(p.targetId).name}: ${why}.`, { actorId: p.witchId })
}

/** Un impacto de un ataque melee o ranged (no tech) del objetivo contra la witch termina el efecto. */
export function pinHit(r: Run, a: Combatant, x: Combatant) {
  for (const p of (r.s.pins ?? []).filter(p => p.targetId === a.id && p.witchId === x.id)) endPin(r, p, `${a.name} le acierta un ataque a ${x.name}`)
}

/** INFERENCIA: el vínculo termina si uno de los dos queda destruido. */
export function prunePins(r: Run) {
  for (const p of [...(r.s.pins ?? [])]) {
    const w = r.get(p.witchId), t = r.get(p.targetId)
    if (!alive(w) || !alive(t)) endPin(r, p, `${!alive(w) ? w.name : t.name} quedó destruido`)
  }
}

/** RAM, GRAPPLE e IMPROVISED ATTACK: adyacente, o el objetivo del PINNING SPIRE contra su witch (con línea de visión). */
export function meleeReach(r: Run, a: Combatant, x: Combatant, what: string) {
  if (!r.t.hasMap || r.t.adjacent(a, x)) return
  if (!pinReach(r, a, x)) fail(`${what}: objetivo adyacente`)
  if (!r.t.sightBetween(a, x).los) fail(`Sin línea de visión a ${x.name} (p. 65)`)
}

/** Falla si quieren quitarle el IMMOBILIZED a alguien sujeto por PINNING SPIRE. */
export function guardPinnedCondition(r: Run, c: Combatant, id: string) {
  if (id === 'immobilized' && pinned(r, c)) fail(`${c.name}: el IMMOBILIZED de PINNING SPIRE solo termina por el protocolo de la White Witch o si el objetivo le acierta un ataque`)
}

export const H_PINS: Record<string, Handler> = {
  pinning_spire(r, act) {
    const a = actor(r, act), s = a.systems.find(x => x.id === PINNING_SPIRE && (!act.system || x.key === act.system))
    if (!s) fail(`${a.name} no tiene PINNING SPIRE`)
    if (s!.destroyed) fail(`${s!.name} está destruido`)
    if ((s as any).uses === 0) fail(`${s!.name}: sin usos (LIMITED)`)
    if (!s!.charged) fail(`${s!.name}: sin recargar (Recharge ${s!.recharge}+)`)
    const x = r.get(String(act.target ?? ''))
    if (x.id === a.id) fail('Elegí a otro personaje')
    if (!alive(x) || !['pc', 'npc', 'pilot'].includes(x.kind)) fail(`${x.name} no es un personaje en pie`)
    if (r.t.hasMap) {
      const d = r.t.between(a, x)
      if (d === null) fail(`${x.name} no está en el mapa`)
      if (d! > 3) fail(`${x.name} está a ${d}; PINNING SPIRE llega a RANGE 3`)
      if (!r.t.sightBetween(a, x).los) fail(`Sin línea de visión a ${x.name}`)
    }
    spend(r, a, `ACTIVATE ${s!.name}`, 'quick', act.force)
    if (s!.uses !== null) s!.uses = Math.max(0, s!.uses - 1)
    if (s!.recharge !== null) s!.charged = false
    addCond(r, a, 'immobilized', 'manual', SRC); addCond(r, x, 'immobilized', 'manual', SRC)
    ;(r.s.pins ??= []).push({ id: `pin${r.s.logSeq}`, witchId: a.id, targetId: x.id, sinceTurn: a.turnCount })
    r.log('action', `${a.name} activa PINNING SPIRE sobre ${x.name}: los dos quedan ${CONDITION_NAMES.immobilized} y no se los puede mover de ninguna manera. ${x.name} considera a ${a.name} dentro del alcance para ataques melee (con línea de visión). Termina con el protocolo de ${a.name} en un turno posterior o si ${x.name} le acierta un ataque melee o ranged.`, { actorId: a.id })
    if (!hasCond(x, 'immobilized')) r.log('info', `${x.name} es inmune a IMMOBILIZED, pero el vínculo sigue (no se lo puede mover ni empujar).`, { actorId: x.id })
  },
  pin_end(r, act) {
    const a = actor(r, act)
    const p = (r.s.pins ?? []).find(x => x.witchId === a.id && (!act.target || x.targetId === act.target))
    if (!p) fail(`${a.name} no tiene un PINNING SPIRE activo`)
    if (!(act.force && r.gm)) {
      if (!onTurn(r, a) && !r.retro) fail(`No es el turno de ${a.name}`)
      if (a.turnCount <= p!.sinceTurn) fail('PINNING SPIRE se termina como protocolo en un turno posterior')
    }
    spend(r, a, 'terminar PINNING SPIRE', 'protocol', act.force)
    endPin(r, p!, `${a.name} lo termina (protocolo)`)
  },
}
