/**
 * Objetivo del sitrep dentro del combate: límite de rondas, Victory Points por bando y propuesta de victoria o derrota.
 * Las reglas vienen del texto de cada sitrep (data/lancer/encounter_content/sitreps.json); lo que el texto no define
 * queda marcado como INFERENCIA. La app propone y el GM confirma (nunca termina el combate sola).
 */
import type { CombatState, Side } from './types'

export type ObjectiveResult = 'victory' | 'defeat'
export interface SitrepScoring {
  /** control: puntúa sola al final de cada ronda por zonas de control (CZ del mapa) · manual: el GM suma a mano. */
  mode: 'control' | 'manual'
  /** Bandos que suman Victory Points en este sitrep. */
  sides: Side[]
  /** Victoria o derrota de los PJ según los puntos al llegar al límite; null si depende de otra cosa (lo decide el GM). */
  decide: ((vp: Record<Side, number>, players: number) => ObjectiveResult | null) | null
  source: string
}

export const SITREP_SCORING: Record<string, SitrepScoring> = {
  // "At the end of each round … If only one side has Scoring Characters inside a Control Zone they 'control' that Zone and score a
  // Victory Point. … contested … neither side … If one side Controls all 4 Control Zones, that side receives 5 Victory Points instead of 4."
  // "PC Victory: At the end of round 6 the PCs have a higher Victory Point total than the enemy."
  encombat_sitrep_05_control: { mode: 'control', sides: ['player', 'hostile'], decide: (vp) => (vp.player > vp.hostile ? 'victory' : 'defeat'), source: 'Enhanced Combat p. 10 (Control)' },
  // "PC Victory: At the end of round 6 the enemy scores less than 4 Victory Points." (los puntos se cuentan al final de la ronda 6)
  encombat_sitrep_10_holdout: { mode: 'manual', sides: ['hostile'], decide: (vp) => (vp.hostile < 4 ? 'victory' : 'defeat'), source: 'Enhanced Combat p. 15 (Holdout)' },
  // "PC Victory: … all PCs are inside the enemy deployment Zone and the hostiles have scored fewer Victory Points than the number of PCs."
  encombat_sitrep_11_infiltration: { mode: 'manual', sides: ['hostile'], decide: null, source: 'Enhanced Combat p. 16 (Infiltration)' },
  // "PC Victory: The PCs accumulate 4 or more Victory Points by the end of round 6."
  encombat_sitrep_14_search_and_rescue: { mode: 'manual', sides: ['player'], decide: (vp) => (vp.player >= 4 ? 'victory' : 'defeat'), source: 'Enhanced Combat p. 20 (Search and Rescue)' },
  // "PC Victory: At the end of round 6 the PCs have accumulated 4 or more Victory Points."
  encombat_sitrep_16_signal_chase: { mode: 'manual', sides: ['player'], decide: (vp) => (vp.player >= 4 ? 'victory' : 'defeat'), source: 'Enhanced Combat p. 22 (Signal Chase)' }
}

const WORDS: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10 }
/** Límite de rondas que fija el texto del sitrep ("at the end of round 6", "the sixth round"); null si no tiene. */
export function sitrepRoundLimit(victoryText: string): number | null {
  const t = String(victoryText ?? '')
  const ns = [...t.matchAll(/round (\d+)/gi)].map(m => Number(m[1]))
  for (const m of t.matchAll(/(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth) round/gi)) ns.push(WORDS[m[1].toLowerCase()])
  return ns.length ? Math.max(...ns) : null
}

export interface CombatObjective {
  sitrepId: string | null
  name: string | null
  victoryText: string | null
  source: string | null
  roundLimit: number | null
  vp: Record<Side, number>
  scoring: 'control' | 'manual' | null
  /** Quién puntúa y cuánto vale (DECISIÓN DE DISEÑO: editable por el GM; por defecto, 1 por mecha y control exclusivo). */
  rules?: ScoringRules
  /** Aviso al GM: se alcanzó el límite de rondas (o el GM lo pidió); propuesta según el objetivo. */
  endPrompt: { round: number; proposal: ObjectiveResult | null; reason: string } | null
  result: ObjectiveResult | null
}

export interface ScoringRules {
  /** Cuántos puntos de presencia aporta cada personaje: 1, o 1 por STRUCTURE que le queda (NPC con varias estructuras pesan más). */
  weight: 'one' | 'structure'
  /** exclusive: controla quien está solo en la zona (Enhanced Combat p. 10); majority: el bando con más presencia. */
  contest: 'exclusive' | 'majority'
  pilots: boolean
  drones: boolean
}
export const DEFAULT_SCORING: ScoringRules = { weight: 'one', contest: 'exclusive', pilots: false, drones: false }

export function newObjective(sitrep: { id: string; name?: string; victory_conditions?: string; source?: any } | null): CombatObjective {
  const sc = sitrep ? SITREP_SCORING[sitrep.id] : undefined
  return {
    sitrepId: sitrep?.id ?? null, name: sitrep?.name ?? null, victoryText: sitrep?.victory_conditions ?? null,
    source: sitrep?.source ? [sitrep.source.book, sitrep.source.printed_pages && 'p. ' + sitrep.source.printed_pages].filter(Boolean).join(', ') : null,
    roundLimit: sitrep ? sitrepRoundLimit(sitrep.victory_conditions ?? '') : null,
    vp: { player: 0, hostile: 0 }, scoring: sc?.mode ?? null, rules: { ...DEFAULT_SCORING }, endPrompt: null, result: null
  }
}

/** Propuesta de resultado al llegar al límite (null: lo decide el GM leyendo el objetivo). */
export function proposeResult(s: CombatState): { proposal: ObjectiveResult | null; reason: string } {
  const o = s.objective!
  const sc = o.sitrepId ? SITREP_SCORING[o.sitrepId] : undefined
  const players = s.combatants.filter(c => c.kind === 'pc').length
  if (sc?.decide) {
    const p = sc.decide(o.vp, players)
    return { proposal: p, reason: `Victory Points: PJ ${o.vp.player} · hostiles ${o.vp.hostile} (${sc.source}).` }
  }
  return { proposal: null, reason: o.victoryText ? `Revisá el objetivo: ${o.victoryText}` : 'Sin sitrep: el GM decide el resultado.' }
}
