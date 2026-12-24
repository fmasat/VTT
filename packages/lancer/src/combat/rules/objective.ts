/** Motor de combate de Lancer — objetivo del sitrep: Victory Points, límite de rondas y fin del combate con confirmación del GM. */
import { alive } from '../geo'
import { DEFAULT_SCORING, SIDE_NAME, newObjective, proposeResult, SITREP_SCORING, tallyZones, type CombatObjective, type LiveZone, type ScoringRules } from '../objectives'
import type { Combatant, Side } from '../types'
import { Handler, Run, clearShared, fail, forbid, efficientRegain } from './core'

/**
 * INFERENCIA (Scoring Character no está definido en los datos cargados): por defecto puntúan los mechas de PJ y los NPC
 * vivos y desplegados en el mapa; no puntúan pilotos a pie, drones, desplegables ni secciones de estructura.
 * El GM lo cambia en el panel del objetivo (reglas de puntaje) y corrige los VP a mano.
 */
const scoring = (rules: ScoringRules) => (c: Combatant) => alive(c) && c.deployed && !!c.cell && !c.section &&
  (c.kind === 'pc' || c.kind === 'npc' || (rules.pilots && c.kind === 'pilot') || (rules.drones && c.kind === 'drone'))
const weightOf = (rules: ScoringRules, c: Combatant) => rules.weight === 'structure' && c.side === 'hostile' ? Math.max(1, c.structure ?? 1) : 1

/** Quién está dentro de cada CZ del mapa ahora, con su peso; null si el mapa no tiene CZ. */
function presence(r: Run, o: CombatObjective): LiveZone[] | null {
  const zones = ((r.t.map?.zones ?? []) as { type: string; label?: string; cells: string[] }[]).filter(z => z.type === 'cz')
  if (!zones.length) return null
  const rules = o.rules ?? DEFAULT_SCORING
  const who = r.s.combatants.filter(scoring(rules))
  return zones.map((z, i) => {
    const cells = new Set(z.cells)
    return { name: z.label || `CZ ${i + 1}`, who: who.filter(c => r.t.cells(c).some(k => cells.has(k))).map(c => ({ id: c.id, side: c.side, w: weightOf(rules, c) })) }
  })
}

/** Recalcula la presencia en vivo (para el marcador PF/EF). Se llama después de cada acción. */
export function refreshLive(r: Run) {
  const o = r.s.objective
  if (!o) return
  o.live = o.scoring === 'control' || o.scoring === 'presence' ? presence(r, o) : null
}

/** Control (p. 10) suma VP al final de cada ronda; King of the Hill (p. 17) guarda la foto de presencia en la CZ. */
function scoreRound(r: Run, o: CombatObjective, round: number) {
  const zones = presence(r, o)
  if (!zones) { r.log('info', `Fin de la ronda ${round}: no hay zonas de control (CZ) en el mapa; el GM suma los Victory Points a mano.`); return }
  const { got, detail } = tallyZones(o, zones)
  if (o.scoring === 'presence') {
    o.vp = { ...got }
    r.log('round', `Fin de la ronda ${round} · Presencia en la zona de control: PF ${got.player} · EF ${got.hostile}. El GM puede corregirlo.`)
    return
  }
  o.vp.player += got.player; o.vp.hostile += got.hostile
  r.log('round', `Fin de la ronda ${round} · Victory Points: PJ +${got.player}, hostiles +${got.hostile} (${detail.join('; ')}). Total: PJ ${o.vp.player} · hostiles ${o.vp.hostile}. El GM puede corregirlo.`)
}

/** Se llama al terminar una ronda (antes de pasar a la siguiente). */
export function roundEnded(r: Run, round: number) {
  const o = r.s.objective
  if (!o || o.result) return
  if (o.scoring === 'control' || o.scoring === 'presence') scoreRound(r, o, round)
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
    if (act.scoring !== undefined) {
      if (![null, 'control', 'presence', 'manual'].includes(act.scoring)) fail('Modo de puntaje inválido')
      o.scoring = act.scoring; r.log('gm', `El GM fija el puntaje: ${act.scoring === 'control' ? 'zonas de control al final de cada ronda' : act.scoring === 'presence' ? 'presencia en la zona de control (foto al final de la ronda)' : act.scoring === 'manual' ? 'manual' : 'sin Victory Points'}.`)
    }
    if (act.rules) {
      const cur = o.rules ?? { ...DEFAULT_SCORING }, x = act.rules
      const next: ScoringRules = {
        weight: x.weight === undefined ? cur.weight : x.weight, contest: x.contest === undefined ? cur.contest : x.contest,
        pilots: x.pilots === undefined ? cur.pilots : !!x.pilots, drones: x.drones === undefined ? cur.drones : !!x.drones
      }
      if (!['one', 'structure'].includes(next.weight) || !['exclusive', 'majority'].includes(next.contest)) fail('Reglas de puntaje inválidas')
      o.rules = next
      r.log('gm', `Reglas de puntaje: ${next.weight === 'structure' ? 'hostiles: 1 por STRUCTURE restante' : '1 por personaje'}, ${next.contest === 'majority' ? 'controla quien tiene más presencia' : 'controla quien está solo'}${next.pilots ? ', puntúan pilotos' : ''}${next.drones ? ', puntúan drones/desplegables' : ''}.`)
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
    r.s.phase = 'ended'; r.s.turn = null; r.s.pending = []; clearShared(r.s)
    efficientRegain(r)
    r.log('round', `Fin del combate: ${act.result === 'victory' ? 'VICTORIA' : 'DERROTA'} de los PJ${o.name ? ` (${o.name})` : ''}, confirmado por el GM. Victory Points: PJ ${o.vp.player} · hostiles ${o.vp.hostile}.`)
  }
}
export { SITREP_SCORING }
