/**
 * Motor de combate de Lancer — WHITE WITCH (SSC; texto del LCP `mf_white_witch`, no está en el Core Rulebook).
 * FERROREACTIVE ARMOR (core passive): "Each time you take damage from yourself or a hostile source (even if that damage is
 * reduced or ignored), gain +1 ARMOR for the rest of this scene after taking damage, up to a maximum of +6."
 * HYPERACTIVE MODE (core active, protocol): "+2 Armor each time instead of +1, to a max of +12. Each time your armor increases
 * in this way, your mech deals 1 AP kinetic damage to all characters in a Burst 1 area […] If your benefit […] would increase
 * past +12, it explodes instead, dealing 1 AP kinetic damage in a Burst 2 area around you. All characters within the affected
 * area must succeed on a HULL save or be knocked PRONE, then IMMOBILIZED and SHREDDED until the end of their next turns. The
 * benefit from Ferroreactive Armor resets to 0 […] this effect can occur multiple times in a scene."
 * ROOTED (rasgo): ver `rooted` en core.ts; el protocolo para inmovilizarse es la acción `rooted`.
 * INFERENCIAS: daño sin origen registrado (GM, entorno, burn) cuenta como hostil; los BURST no incluyen a la propia witch;
 * la salvación de HULL es contra el SAVE de la witch.
 */
import { alive } from '../geo'
import type { Combatant, DamagePacket } from '../types'
import { Handler, Run, actor, addCond, addStatus, check, fail, spend } from './core'
import { applyPacket } from './damage'

export const WHITE_WITCH = 'mf_white_witch'
const isWitch = (c: Combatant) => c.ref?.frameId === WHITE_WITCH && c.kind === 'pc'

/** Personajes (no la witch) dentro de un BURST alrededor de ella; sin mapa, null (lo resuelve la mesa). */
function burst(r: Run, c: Combatant, n: number) {
  if (!r.t.hasMap || !c.cell) return null
  const area = r.t.area(c, 'Burst', n, null)
  return r.s.combatants.filter(x => x.id !== c.id && alive(x) && x.cell && ['pc', 'npc', 'pilot'].includes(x.kind) && r.t.inArea(x, area))
}

export function ferroreactive(r: Run, c: Combatant, packet: DamagePacket) {
  if (!isWitch(c) || !alive(c)) return
  if (!packet.parts.some(p => p.amount > 0)) return
  const src = packet.attackerId ? r.s.combatants.find(x => x.id === packet.attackerId) : undefined
  if (src && src.id !== c.id && src.side === c.side) return   // daño de un aliado: no cuenta
  const have = c.marks?.ferro ?? 0, hyper = !!c.marks?.hyper
  const step = hyper ? 2 : 1, max = hyper ? 12 : 6
  if (hyper && have + step > max) return explode(r, c, have)
  if (have >= max) return
  const gain = Math.min(step, max - have)
  c.marks = { ...(c.marks ?? {}), ferro: have + gain }; c.stats.armor += gain
  r.log('status', `${c.name}: FERROREACTIVE ARMOR +${gain} (ARMOR ${c.stats.armor}, +${have + gain}/${max} en la escena).`, { actorId: c.id })
  if (!hyper) return
  const xs = burst(r, c, 1)
  if (!xs) return r.log('info', `HYPERACTIVE MODE: 1 AP kinetic a todos los personajes en BURST 1 de ${c.name} (sin mapa: aplicalo con "Efectos…").`, { actorId: c.id })
  r.log('info', `HYPERACTIVE MODE: ${c.name} toma material del entorno — 1 AP kinetic en BURST 1.`, { actorId: c.id })
  for (const x of xs) applyPacket(r, x, { parts: [{ type: 'Kinetic', amount: 1, ap: true }], source: `HYPERACTIVE MODE de ${c.name}`, attackerId: c.id, area: true })
}

function explode(r: Run, c: Combatant, have: number) {
  c.stats.armor -= have; c.marks = { ...(c.marks ?? {}), ferro: 0 }
  r.log('status', `${c.name}: FERROREACTIVE ARMOR pasaría de +12 — explota y vuelve a +0 (ARMOR ${c.stats.armor}).`, { actorId: c.id })
  const xs = burst(r, c, 2)
  if (!xs) return r.log('info', `HYPERACTIVE MODE: 1 AP kinetic en BURST 2 y HULL save (SAVE ${c.stats.save}) o PRONE, IMMOBILIZED y SHREDDED hasta el fin de su próximo turno (sin mapa: aplicalo con "Efectos…").`, { actorId: c.id })
  for (const x of xs) {
    applyPacket(r, x, { parts: [{ type: 'Kinetic', amount: 1, ap: true }], source: `explosión de HYPERACTIVE MODE de ${c.name}`, attackerId: c.id, area: true })
    if (!alive(x)) continue
    if (check(r, x, 'hull', c.stats.save, { save: true, label: 'HULL save (HYPERACTIVE MODE)' }).success) continue
    addStatus(x, 'prone'); addCond(r, x, 'immobilized', 'next', 'Hyperactive Mode'); addCond(r, x, 'shredded', 'next', 'Hyperactive Mode')
    r.log('status', `${x.name}: ${x.statuses.includes('prone') ? 'PRONE, ' : ''}IMMOBILIZED y SHREDDED hasta el fin de su próximo turno.`, { actorId: x.id })
  }
}

/** Al usar el CORE SYSTEM de la White Witch. */
export function hyperactive(r: Run, c: Combatant) {
  if (!isWitch(c)) return
  c.marks = { ...(c.marks ?? {}), hyper: true }
  r.log('status', `${c.name}: HYPERACTIVE MODE por el resto de la escena (FERROREACTIVE ARMOR +2 por vez, hasta +12).`, { actorId: c.id })
}

export const H_WHITE_WITCH: Record<string, Handler> = {
  /** ROOTED: "It can choose to become immobilized until the end of its next turn as a protocol." */
  rooted(r, act) {
    const a = actor(r, act)
    if (!isWitch(a)) fail(`${a.name} no tiene ROOTED (White Witch)`)
    spend(r, a, 'ROOTED', 'protocol', act.force)
    addCond(r, a, 'immobilized', 'next', 'Rooted')
    r.log('action', `${a.name}: ROOTED (protocolo) — queda IMMOBILIZED hasta el fin de su próximo turno; resiste KINETIC y no puede ser empujado ni quedar PRONE.`, { actorId: a.id })
  },
}
