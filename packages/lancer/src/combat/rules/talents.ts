/**
 * Motor de combate de Lancer — movimientos de talentos, armas y cores (ver MOVE_OPTIONS en automations.ts).
 * La app solo ofrece: el jugador decide si se mueve. Criterios del usuario (2026-12-15) y Core Rulebook pp. 89–99, 168, 180, 182, 204.
 */
import { die, rollDamage } from '../dice'
import { automationFor, moveOptionsFor, type MoveOption } from '../automations'
import { alive, parse } from '../geo'
import type { Combatant, Pending } from '../types'
import { Handler, Run, actor, canReact, fail, hasCond, onTurn, spend, useReaction } from './core'
import { addHeat } from './damage'
import { dangerousCheck } from './turns'
import { chargeDistance, chargeReach, offerMoves } from './attacks'
import { resumeAttack } from './forced'
import { dragGrappled } from './grapple'

type Auto = NonNullable<ReturnType<typeof automationFor>>
type Reach = Map<string, { cost: number; end: boolean; path: string[] }>

/** Mueve a un personaje con la distancia y el modo de un rasgo (aliados, movimientos ofrecidos). Devuelve el camino. */
export function moveBy(r: Run, x: Combatant, auto: Auto, name: string, to?: string, reach?: Reach): string[] {
  if (!r.t.hasMap || !x.cell) return []
  const dest = String(to ?? x.cell)
  if (dest === x.cell) { r.log('move', `${x.name} no se mueve (${name}).`, { actorId: x.id }); return [] }
  const node = (reach ?? chargeReach(r, x, auto)).get(dest)
  if (!node) fail(`${x.name} no llega a esa casilla (${name}: ${auto.reposition ? 'reposicionar' : chargeDistance(x, auto)})`)
  if (!node!.end) fail('No puede terminar en una casilla ocupada (p. 62)')
  const prev = x.cell
  x.cell = dest
  r.log('move', `${x.name} ${auto.reposition ? 'se reposiciona' : auto.teleport ? 'se teletransporta' : auto.fly ? 'vuela' : 'se mueve'} ${node!.cost} por ${name} (no gasta su movimiento estándar).`, { actorId: x.id })
  if (!x.flying && !auto.fly && !auto.teleport && !auto.reposition) for (const k of node!.path.slice(1)) if (r.t.marks(k).includes('dangerous')) { dangerousCheck(r, x); break }
  if (!auto.teleport && !auto.reposition) dragGrappled(r, x, prev)
  return node!.path
}

/** Un movimiento ofrecido como automatización de movimiento (distancia null = reposicionar libre). */
export function bonusAuto(o: MoveOption, range?: number): Auto {
  return { kind: 'move', distance: range ?? o.distance ?? 99, straight: !!o.straight, ignoreReactions: !!o.ignoreReactions, teleport: !!o.teleport, fly: !!o.fly, reposition: range === undefined && o.distance === null, passThrough: !!o.passThrough, source: o.source } as Auto
}

/** Casillas a las que puede ir con un movimiento ofrecido (con sus restricciones: adyacente al nominado, hacia el objetivo, alcance tirado). */
export function bonusReach(r: Run, a: Combatant, o: MoveOption): Reach {
  const range = o.action === 'blinkspace' ? r.s.turn?.blink : undefined
  const base = chargeReach(r, a, bonusAuto(o, range)) as Reach
  const markId = o.needsMark ? a.marks?.[o.needsMark] : undefined
  const tgt = markId ? r.s.combatants.find(x => x.id === markId) : undefined
  if (o.adjacentTo && tgt?.cell) {
    // Supersonic: cualquier casilla libre adyacente al nominado (hace falta un camino, pero no importa el alcance ni la línea de visión)
    const out: Reach = new Map()
    const all = r.t.teleportTargets({ ...a, flying: true } as Combatant, 999)
    for (const [k, v] of all) if (k !== a.cell && near(r, k, tgt)) out.set(k, { ...v, cost: v.cost })
    if (a.cell) out.set(a.cell, { cost: 0, end: true, path: [a.cell] })
    return out
  }
  if ((o.needsMark === 'mimic' || o.needsMark === 'kraul') && tgt?.cell && a.cell) {
    // "by the most direct route possible": cada casilla movida acerca al objetivo
    const d0 = dTo(r, a.cell, tgt)
    return new Map([...base].filter(([k, v]) => k === a.cell || dTo(r, k, tgt) <= Math.max(1, d0 - v.cost)))
  }
  return base
}
const dTo = (r: Run, k: string, t: Combatant) => Math.min(...r.t.cells(t).map(y => r.t.dist(parse(k)!, parse(y)!)))
const near = (r: Run, k: string, t: Combatant) => dTo(r, k, t) === 1

/** Lunge (p. 96): la casilla, a 3 o menos volando, que más acerca al objetivo ("directly toward a character"). */
export function lungeDest(r: Run, a: Combatant, target: Combatant): string | null {
  if (!r.t.hasMap || !a.cell || !target.cell) return null
  const o = moveOptionsFor(a).find(x => x.key === 'lunge'); if (!o) return null
  let best: [string, number, number] | null = null
  for (const [k, v] of chargeReach(r, a, bonusAuto(o))) {
    if (!v.end) continue
    const d = dTo(r, k, target)
    if (!best || d < best[1] || (d === best[1] && v.cost < best[2])) best = [k, d, v.cost]
  }
  return best && best[0] !== a.cell ? best[0] : null
}

function heatOf(r: Run, a: Combatant, o: MoveOption) {
  if (!o.heat) return
  const n = o.heat === 'size+1' ? Math.ceil(a.stats.size) + 1 : rollDamage(r.rng, o.heat, {}).total
  addHeat(r, a, n, `${o.name} (${o.heat === 'size+1' ? 'SIZE + 1' : o.heat})`)
}

/** Paga el costo de un movimiento ofrecido. */
function payFor(r: Run, a: Combatant, o: MoveOption, force?: boolean) {
  if (o.cost === 'reaction') { if (!canReact(r, a, o.name) && !(force && r.gm)) fail(`${a.name} no puede reaccionar ahora`); useReaction(r, a, o.name) }
  else if (o.cost !== 'free' || (r.s.turn && onTurn(r, a))) spend(r, a, o.name, o.cost, force)
}
const usedThisRound = (r: Run, a: Combatant, key: string) => a.usedRound?.[key] === r.s.round
const markUsed = (r: Run, a: Combatant, key: string) => { (a.usedRound ??= {})[key] = r.s.round }

export const H_TALENTS: Record<string, Handler> = {
  /** Movimiento de un talento, arma o core: el jugador decide si lo usa y a dónde. */
  bonus_move(r, act) {
    const a = actor(r, act), o = moveOptionsFor(a).find(x => x.key === act.key)
    if (!o) fail('Ese movimiento no le corresponde')
    if (o!.action) fail(`${o!.name} se usa con su propio botón`)
    if (hasCond(a, 'immobilized') || hasCond(a, 'stunned')) fail(`${a.name} no puede moverse`)
    if (r.s.pending.length) fail('Hay reacciones pendientes')
    if (o!.perRound && usedThisRound(r, a, o!.key)) fail(`${o!.name}: 1/round`)
    if (o!.needsMark && !a.marks?.[o!.needsMark]) fail(`${o!.name}: no hay a quién (${o!.needsMark === 'kraul' ? 'nadie arponeado' : 'nadie nominado'})`)
    const reach = bonusReach(r, a, o!)
    if (act.to && act.to !== a.cell && !reach.get(String(act.to))?.end) fail(`${a.name} no llega a esa casilla (${o!.name})`)
    payFor(r, a, o!, act.force)
    if (o!.perRound) markUsed(r, a, o!.key)
    heatOf(r, a, o!)
    const path = moveBy(r, a, bonusAuto(o!), o!.name, act.to, reach)
    if (o!.passThrough && path.length) {
      const passed = r.s.combatants.filter(x => x.id !== a.id && alive(x) && x.cell && path.slice(1, -1).some(k => r.t.cells(x).includes(k)))
      if (passed.length) r.log('info', `${o!.name}: ${passed.map(x => x.name).join(', ')} ${passed.length > 1 ? 'deben' : 'debe'} pasar una salvación de HULL o quedar PRONE (p. 97).`, { actorId: a.id })
    }
    if (o!.needsMark === 'kraul') {
      const t = r.s.combatants.find(x => x.id === a.marks!.kraul)
      if (t) r.log('info', `Kraul Rifle: ${t.name} debe pasar una salvación de HULL o quedar PRONE; el efecto termina.`, { actorId: a.id })
      delete a.marks!.kraul; delete a.marks!.kraulUntil; delete a.marks!.kraulOffered
    }
    if (o!.needsMark === 'supersonic') delete a.marks!.supersonic
    if (o!.note && !o!.passThrough && !o!.needsMark) r.log('info', `${o!.name}: ${o!.note}`, { actorId: a.id })
  },
  /** Afterburners (p. 89): después de un BOOST volando, +1d6 de movimiento y calor igual a la mitad (hacia arriba). */
  afterburners(r, act) {
    const a = actor(r, act), t = r.s.turn
    if (!moveOptionsFor(a).some(o => o.key === 'afterburners')) fail('No tiene Afterburners')
    if (!t || !onTurn(r, a) || !t.afterburner) return fail('Afterburners: justo después de un BOOST volando')
    if (!a.flying) fail('Afterburners: solo volando (p. 89)')
    const n = die(r.rng, 6, 'Afterburners: d6 de movimiento extra')
    t.afterburner = false
    t.boostLeft += n
    r.log('action', `${a.name}: Afterburners → +${n} de movimiento.`, { actorId: a.id })
    addHeat(r, a, Math.ceil(n / 2), `Afterburners (mitad de ${n}, hacia arriba)`)
  },
  /** Blinkspace Jump (p. 180): acción completa; primero se tira 3d6 (alcance) y después se elige la casilla. */
  blinkspace(r, act) {
    const a = actor(r, act), t = r.s.turn
    if (!moveOptionsFor(a).some(o => o.key === 'blinkspace_jump')) fail('No tiene Blinkspace Jump')
    if (!t || !onTurn(r, a)) return fail(`No es el turno de ${a.name}`)
    if (t.blink === undefined) {
      if (hasCond(a, 'immobilized') || hasCond(a, 'stunned')) fail(`${a.name} no puede moverse`)
      spend(r, a, 'Blinkspace Jump', 'full', act.force)
      const ds = [1, 2, 3].map(i => die(r.rng, 6, `Blinkspace Jump: d6 ${i}/3`))
      const sum = ds[0] + ds[1] + ds[2]
      if (ds[0] === ds[1] && ds[1] === ds[2]) {
        r.log('action', `${a.name}: Blinkspace Jump (${ds.join(', ')}) → ¡triple! Desaparece hasta que el grupo descanse y reaparece cerca (p. 180). El GM lo saca del mapa.`, { actorId: a.id })
        return
      }
      t.blink = sum
      r.log('action', `${a.name}: Blinkspace Jump (${ds.join(', ')}) → alcance ${sum}. Elegí la casilla (sin línea de visión).`, { actorId: a.id })
      return
    }
    const range = t.blink, to = String(act.to ?? a.cell)
    delete t.blink
    if (!r.t.hasMap || !a.cell || to === a.cell) { r.log('move', `${a.name} no se teletransporta.`, { actorId: a.id }); return }
    const d = r.t.dist(parse(a.cell)!, parse(to)!)
    if (d > range) { t.blink = range; fail(`Fuera del alcance tirado (${d} > ${range})`) }
    if (!r.t.fits(a, to, { flying: !!a.flying })) { r.log('move', `${a.name} intenta teletransportarse a una casilla ocupada: se queda donde está y pierde la acción (p. 180).`, { actorId: a.id }); return }
    a.cell = to
    r.log('move', `${a.name} se teletransporta ${d} (Blinkspace Jump).`, { actorId: a.id })
  },
  /** Nominar: Supersonic (p. 89, acción rápida) o Mimic Mesh (p. 204, acción rápida, aliado dentro de SENSORS). */
  nominate(r, act) {
    const a = actor(r, act), x = r.get(String(act.target))
    if (act.key === 'supersonic') {
      if (!moveOptionsFor(a).some(o => o.key === 'supersonic')) fail('No tiene Supersonic')
      if (!r.s.turn || !onTurn(r, a)) fail(`No es el turno de ${a.name}`)
      if (r.t.hasMap) {
        const d = r.t.between(a, x); if (d !== null && d > a.stats.speed) fail(`${x.name} está fuera de RANGE ${a.stats.speed} (SPEED)`)
        if (!r.t.sightBetween(a, x).los) fail(`Sin línea de visión a ${x.name}`)
      }
      spend(r, a, 'Supersonic', 'quick', act.force)
      ;(a.marks ??= {}).supersonic = x.id
      r.log('action', `${a.name}: Supersonic, nomina a ${x.name}. Si termina el turno volando, al terminar el turno de ${x.name} puede volar a su lado como reacción (p. 89).`, { actorId: a.id })
      return
    }
    if (act.key === 'mimic') {
      const sy = a.systems.find(s => s.id === 'ms_mimic_mesh'); if (!sy || sy.destroyed) fail('No tiene Mimic Mesh')
      if (x.side !== a.side || x.id === a.id || !alive(x)) fail('Mimic Mesh: un aliado')
      if (r.t.hasMap) { const d = r.t.between(a, x); if (d !== null && d > a.stats.sensors) fail(`${x.name} está fuera de SENSORS`) }
      spend(r, a, 'Mimic Mesh', 'quick', act.force)
      a.marks = { ...(a.marks ?? {}), mimic: x.id, mimicUntil: a.turnCount + (r.s.turn && onTurn(r, a) ? 1 : 0) }
      r.log('action', `${a.name}: Mimic Mesh sobre ${x.name}. Hasta el fin de su próximo turno tiene la reacción Battlefield Awareness (p. 204).`, { actorId: a.id })
      return
    }
    fail('Nominación desconocida')
  }
}

/** Battlefield Awareness: antes de que se resuelva un ataque contra el aliado protegido. Devuelve true si quedó pendiente. */
export function interruptForMimic(r: Run, attacker: Combatant, targetIds: string[], act: any): boolean {
  if (act.interrupted) return false
  for (const tid of targetIds) {
    const p = r.s.combatants.find(x => x.marks?.mimic === tid && x.side !== attacker.side && alive(x) && x.id !== tid)
    if (!p || !canReact(r, p, 'Battlefield Awareness') || hasCond(p, 'immobilized') || hasCond(p, 'stunned')) continue
    r.s.pending.push({ id: `p${r.s.logSeq + 1}_mm`, kind: 'interrupt', protectorId: p.id, targetId: tid, attackerId: attacker.id, action: { ...act, interrupted: true } })
    r.log('pending', `${attacker.name} ataca a ${r.get(tid).name}: ${p.name} puede usar Battlefield Awareness (moverse 3 hacia ${r.get(tid).name}) antes de que se resuelva.`, { actorId: p.id })
    return true
  }
  return false
}
export function respondInterrupt(r: Run, p: Extract<Pending, { kind: 'interrupt' }>, act: any) {
  const pr = r.get(p.protectorId); if (!r.gm) r.control(pr)
  r.s.pending = r.s.pending.filter(x => x !== p)
  if (act.choice === 'move') {
    const o = moveOptionsFor(pr).find(x => x.key === 'mimic_mesh')!
    const reach = bonusReach(r, pr, o)
    if (act.to && act.to !== pr.cell && !reach.get(String(act.to))?.end) fail(`${pr.name} no llega a esa casilla (3, hacia ${r.get(p.targetId).name})`)
    useReaction(r, pr, 'Battlefield Awareness')
    moveBy(r, pr, bonusAuto(o), 'Battlefield Awareness', act.to, reach)
  } else r.log('reaction', `${pr.name} no usa Battlefield Awareness.`, { actorId: pr.id })
  resumeInterrupted(r, p)
}
export function resumeInterrupted(r: Run, p: Extract<Pending, { kind: 'interrupt' }>) {
  const a = r.get(p.attackerId)
  if (!alive(a)) return
  resumeAttack(r, a, p.action)
}

/** Inicio de turno: la nominación de Supersonic dura hasta tu próximo turno. */
export function talentsTurnStart(_r: Run, c: Combatant) {
  if (c.marks?.supersonic) delete c.marks.supersonic
}
/** Fin de turno: Supersonic (nominar requiere terminar volando; reacción al terminar el turno del nominado), vencimientos. */
export function talentsTurnEnd(r: Run, c: Combatant) {
  if (c.marks?.supersonic && !c.flying) { r.log('info', `${c.name} no termina el turno volando: Supersonic no se activa.`, { actorId: c.id }); delete c.marks.supersonic }
  if (c.marks?.mimic && c.marks.mimicUntil !== undefined && c.turnCount >= c.marks.mimicUntil) { delete c.marks.mimic; delete c.marks.mimicUntil }
  for (const p of r.s.combatants) {
    if (p.id === c.id || !alive(p)) continue
    if (p.marks?.supersonic === c.id && p.flying && canReact(r, p, 'Supersonic')) offerMoves(r, p, moveOptionsFor(p).filter(o => o.key === 'supersonic'))
    if (p.marks?.kraul === c.id && p.marks.kraulUntil !== undefined && c.turnCount >= p.marks.kraulUntil) { delete p.marks.kraul; delete p.marks.kraulUntil; delete p.marks.kraulOffered }
  }
}
/** Después de cualquier acción: Mastermind (al perder HIDDEN) y Kraul Rifle (el arponeado actuó en su turno). */
export function talentsAfterAction(r: Run, hiddenBefore: Set<string>, type: string) {
  for (const c of r.s.combatants) {
    if (hiddenBefore.has(c.id) && !c.statuses.includes('hidden') && alive(c)) offerMoves(r, c, moveOptionsFor(c).filter(o => o.trigger === 'hidden_lost'))
  }
  const t = r.s.turn
  if (!t || ['respond', 'skip_pending', 'note', 'roll', 'start_turn', 'end_turn', 'bonus_move'].includes(type)) return
  for (const p of r.s.combatants) {
    if (p.marks?.kraul !== t.actorId || p.marks.kraulOffered === t.seq || !alive(p) || !canReact(r, p, 'Kraul Rifle')) continue
    if (p.marks.kraulUntil !== undefined && r.get(t.actorId).turnCount < p.marks.kraulUntil) continue
    p.marks.kraulOffered = t.seq
    offerMoves(r, p, moveOptionsFor(p).filter(o => o.key === 'kraul'))
  }
}
