/**
 * SUPPRESS y MOVING TARGET (Archer; Core Rulebook p. 288, textos `npcf_suppress_archer` y `npcf_moving_target_archer`):
 * "The Archer chooses a target within line of sight and Range 10: they become Impaired and the Archer gains the Moving Target
 * reaction. This effect lasts until the Archer uses Moving Target; the target damages the Archer or leaves the Archer's line of
 * sight; the Archer is Stunned, Jammed, or destroyed; the Archer chooses a new target for this action; or, the Archer ends it as
 * a free action." / "Trigger: The Archer's Suppress target starts to move. Effect: Interrupt with a single weapon's attack."
 *
 * MOVING TARGET se ofrece junto con OVERWATCH, antes de que el objetivo se mueva. INFERENCIA: como OVERWATCH, no se dispara si
 * el objetivo usó DISENGAGE ("your movement does not provoke reactions", p. 71) ni si está HIDDEN (no se lo puede atacar, p. 69).
 */
import { tagOf } from '../build'
import { alive } from '../geo'
import type { Combatant } from '../types'
import { isMelee, rangeOf, threatOf, usable } from './attacks'
import { Handler, Run, actor, addCond, canAct, canReact, fail, hasCond, hasStatus, spend } from './core'

const SUPPRESS = 'npcf_suppress_archer', SRC = 'Suppress'
export const MOVING_TARGET = 'MOVING TARGET'

export function endSuppress(r: Run, archerId: string, why: string) {
  const s = (r.s.suppress ?? []).find(x => x.archerId === archerId); if (!s) return
  r.s.suppress = r.s.suppress!.filter(x => x !== s)
  const name = (id: string) => r.s.combatants.find(c => c.id === id)?.name ?? '?'
  const x = r.s.combatants.find(c => c.id === s.targetId)
  // otro Archer puede tener suprimido al mismo objetivo: el IMPAIRED sigue mientras quede alguno
  if (x && !r.s.suppress.some(y => y.targetId === x.id)) x.conditions = x.conditions.filter(c => c.source !== SRC)
  r.log('status', `Termina SUPPRESS de ${name(archerId)} sobre ${name(s.targetId)}: ${why}.`, { actorId: archerId })
}
/** El objetivo le hizo daño al Archer. */
export const suppressDamaged = (r: Run, archer: Combatant, attackerId?: string) => {
  if (attackerId && (r.s.suppress ?? []).some(s => s.archerId === archer.id && s.targetId === attackerId)) endSuppress(r, archer.id, 'el objetivo le hizo daño')
}
/** Después de cada acción: termina si el Archer quedó STUNNED, JAMMED o destruido, o si perdió de vista al objetivo. */
export function pruneSuppress(r: Run) {
  for (const s of [...(r.s.suppress ?? [])]) {
    const a = r.s.combatants.find(c => c.id === s.archerId), x = r.s.combatants.find(c => c.id === s.targetId)
    if (!a || !x || !alive(a) || !alive(x)) endSuppress(r, s.archerId, 'uno de los dos ya no está en juego')
    else if (!canAct(a) || hasCond(a, 'jammed')) endSuppress(r, a.id, `${a.name} está STUNNED o JAMMED`)
    else if (r.t.hasMap && a.cell && x.cell && !r.t.sightBetween(a, x).los) endSuppress(r, a.id, 'salió de su línea de visión')
  }
}

/** Armas con las que `o` puede usar MOVING TARGET contra `mover` (vacío si no le corresponde). Sin SUPERHEAVY ni ORDNANCE. */
export function movingTargetWeapons(r: Run, o: Combatant, mover: Combatant): string[] {
  if (!(r.s.suppress ?? []).some(s => s.archerId === o.id && s.targetId === mover.id)) return []
  if (hasStatus(mover, 'hidden') || r.s.turn?.disengaged || !canReact(r, o, MOVING_TARGET)) return []
  const d = r.t.between(o, mover)
  if (r.t.hasMap && (d === null || !r.t.sightBetween(o, mover).los)) return []
  return o.weapons.filter(w => usable(w) && w.size !== 'Superheavy' && !tagOf(w.tags, 'tg_ordnance')
    && (!r.t.hasMap || d! <= (isMelee(w) ? threatOf(w) : Number(rangeOf(w, 'Range') ?? 0)))).map(w => w.key)
}

export const H_SUPPRESS: Record<string, Handler> = {
  suppress(r, act) {
    const a = actor(r, act), s = a.systems.find(x => x.id === SUPPRESS), x = r.get(String(act.target ?? ''))
    if (!s || s.destroyed) fail(`${a.name} no tiene SUPPRESS`)
    if (x.id === a.id || !alive(x) || x.kind === 'object') fail('SUPPRESS: elegí a otro personaje en pie')
    if (r.t.hasMap) {
      const d = r.t.between(a, x)
      if (d === null) fail(`${x.name} no está en el mapa`)
      if (d! > 10) fail(`${x.name} está a ${d}; SUPPRESS llega a RANGE 10`)
      if (!r.t.sightBetween(a, x).los) fail(`Sin línea de visión a ${x.name} (p. 65)`)
    }
    spend(r, a, `ACTIVATE ${s!.name}`, 'quick', act.force)
    endSuppress(r, a.id, 'elige un objetivo nuevo')
    ;(r.s.suppress ??= []).push({ archerId: a.id, targetId: x.id })
    // si ya estaba IMPAIRED por otra causa, se agrega aparte para que cada una termine cuando le toca
    if (!hasCond(x, 'impaired')) addCond(r, x, 'impaired', 'manual', SRC)
    else if (!x.conditions.some(c => c.source === SRC)) x.conditions.push({ id: 'impaired', untilEndOfTurn: null, source: SRC })
    r.log('action', `${a.name}: SUPPRESS sobre ${x.name}, que queda IMPAIRED. Si empieza a moverse, ${a.name} puede atacarlo con MOVING TARGET.`, { actorId: a.id })
  },
  suppress_end(r, act) {
    const a = actor(r, act)
    if (!(r.s.suppress ?? []).some(s => s.archerId === a.id)) fail(`${a.name} no tiene a nadie en SUPPRESS`)
    spend(r, a, 'terminar SUPPRESS', 'free', act.force)
    endSuppress(r, a.id, 'lo termina como acción libre')
  }
}
