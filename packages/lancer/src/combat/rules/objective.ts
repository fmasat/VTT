/** Motor de combate de Lancer — objetivo del sitrep: Victory Points, límite de rondas y fin del combate con confirmación del GM. */
import { alive } from '../geo'
import { newObjective, proposeResult, SITREP_SCORING, type CombatObjective } from '../objectives'
import type { Combatant, Side } from '../types'
import { Handler, Run, fail, forbid } from './core'

const SIDE_NAME: Record<Side, string> = { player: 'PJ', hostile: 'hostiles' }

/**
 * INFERENCIA (Scoring Character no está definido en los datos cargados): puntúan los mechas de PJ y los NPC vivos y
 * desplegados en el mapa; no puntúan pilotos a pie, drones, desplegables ni secciones de estructura. El GM corrige a mano.
 */
const scoring = (c: Combatant) => (c.kind === 'pc' || c.kind === 'npc') && alive(c) && c.deployed && !!c.cell && !c.section

/** Control (Enhanced Combat p. 10): al final de cada ronda, 1 VP por zona controlada; 5 en vez de 4 si un bando controla las 4. */
function scoreControl(r: Run, o: CombatObjective, round: number) {
  const zones = ((r.t.map?.zones ?? []) as { type: string; label?: string; cells: string[] }[]).filter(z => z.type === 'cz')
  if (!zones.length) { r.log('info', `Fin de la ronda ${round}: no hay zonas de control (CZ) en el mapa; el GM suma los Victory Points a mano.`); return }
  const got: Record<Side, number> = { player: 0, hostile: 0 }, detail: string[] = []
  zones.forEach((z, i) => {
    const cells = new Set(z.cells)
    const sides = new Set(r.s.combatants.filter(scoring).filter(c => r.t.cells(c).some(k => cells.has(k))).map(c => c.side))
    const name = z.label || `CZ ${i + 1}`
    if (sides.size === 1) { const sd = [...sides][0]; got[sd]++; detail.push(`${name}: ${SIDE_NAME[sd]}`) }
    else detail.push(`${name}: ${sides.size ? 'disputada' : 'vacía'}`)
  })
  for (const sd of ['player', 'hostile'] as Side[]) if (zones.length === 4 && got[sd] === 4) got[sd] = 5
  o.vp.player += got.player; o.vp.hostile += got.hostile
  r.log('round', `Fin de la ronda ${round} · Victory Points: PJ +${got.player}, hostiles +${got.hostile} (${detail.join('; ')}). Total: PJ ${o.vp.player} · hostiles ${o.vp.hostile}. El GM puede corregirlo.`)
}

/** Se llama al terminar una ronda (antes de pasar a la siguiente). */
export function roundEnded(r: Run, round: number) {
  const o = r.s.objective
  if (!o || o.result) return
  if (o.scoring === 'control') scoreControl(r, o, round)
  if (o.roundLimit && round >= o.roundLimit && !o.endPrompt) {
    const p = proposeResult(r.s)
    o.endPrompt = { round, ...p }
    r.log('round', `Se alcanzó el límite de ${o.roundLimit} rondas: termina el combate. ${p.proposal ? `Resultado según el objetivo: ${p.proposal === 'victory' ? 'VICTORIA' : 'DERROTA'} de los PJ. ` : ''}${p.reason} El GM confirma.`)
  }
}

export const H_OBJECTIVE: Record<string, Handler> = {
  /** GM: límite de rondas y Victory Points (corrección a mano), o descartar el aviso de fin para seguir jugando. */
  objective_set(r, act) {
    if (!r.gm) forbid('Solo el GM')
    const o = r.s.objective ??= newObjective(null)
    if (act.roundLimit !== undefined) {
      const n = act.roundLimit === null || act.roundLimit === '' ? null : Math.round(Number(act.roundLimit))
      if (n !== null && !(n >= 1 && n <= 99)) fail('Límite de rondas: entre 1 y 99 (vacío = sin límite)')
      o.roundLimit = n; o.endPrompt = null
      r.log('gm', n ? `El GM fija el límite en ${n} rondas.` : 'El GM quita el límite de rondas.')
    }
    if (act.vp) for (const sd of ['player', 'hostile'] as Side[]) {
      if (act.vp[sd] === undefined) continue
      const v = Math.round(Number(act.vp[sd])); if (!Number.isFinite(v) || v < 0 || v > 999) fail('Victory Points inválidos')
      if (v !== o.vp[sd]) { r.log('gm', `El GM corrige los Victory Points de ${SIDE_NAME[sd]}: ${o.vp[sd]} → ${v}.`); o.vp[sd] = v }
    }
    if (act.dismiss) { o.endPrompt = null; r.log('gm', 'El GM sigue jugando después del aviso de fin.') }
    if (act.propose) { const p = proposeResult(r.s); o.endPrompt = { round: r.s.round, ...p } }
  },
  /** GM: confirma el resultado (victoria o derrota de los PJ) y termina el combate. */
  objective_resolve(r, act) {
    if (!r.gm) forbid('Solo el GM')
    if (!['victory', 'defeat'].includes(act.result)) fail('Resultado inválido')
    const o = r.s.objective ??= newObjective(null)
    o.result = act.result; o.endPrompt = null
    r.s.phase = 'ended'; r.s.turn = null; r.s.pending = []
    r.log('round', `Fin del combate: ${act.result === 'victory' ? 'VICTORIA' : 'DERROTA'} de los PJ${o.name ? ` (${o.name})` : ''}, confirmado por el GM. Victory Points: PJ ${o.vp.player} · hostiles ${o.vp.hostile}.`)
  }
}
export { SITREP_SCORING }
