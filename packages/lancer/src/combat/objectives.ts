/**
 * Objetivo del sitrep dentro del combate: límite de rondas, Victory Points por bando y propuesta de victoria o derrota.
 * Las reglas vienen del texto de cada sitrep (data/lancer/encounter_content/sitreps.json); lo que el texto no define
 * queda marcado como INFERENCIA. La app propone y el GM confirma (nunca termina el combate sola).
 */
import type { CombatState, Side } from './types'

export type ObjectiveResult = 'victory' | 'defeat'
export interface SitrepScoring {
  /** control: puntúa sola al final de cada ronda por zonas de control (CZ del mapa) · presence: cuenta presencia en la CZ
   *  (foto, no acumula) · manual: el GM suma a mano. */
  mode: 'control' | 'presence' | 'manual'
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
  // "PC Victory: At the end of round 6 there are more Scoring PCs inside the Control Zone than there are Scoring Hostiles. Hostiles with
  // multiple Structure count as 1 character per Structure remaining." (los PF/EF son la presencia en la CZ, no se acumulan)
  encombat_sitrep_12_king_of_the_hill: { mode: 'presence', sides: ['player', 'hostile'], decide: (vp) => (vp.player > vp.hostile ? 'victory' : 'defeat'), source: 'Enhanced Combat p. 17 (King of the Hill)' },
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
  scoring: 'control' | 'presence' | 'manual' | null
  /** Presencia actual en cada CZ (la recalcula el motor tras cada acción; la vista la resume en PF/EF sin exponer ids). */
  live?: LiveZone[] | null
  /** Quién puntúa y cuánto vale (DECISIÓN DE DISEÑO: editable por el GM; por defecto, 1 por mecha y control exclusivo). */
  rules?: ScoringRules
  /** Aviso al GM: se alcanzó el límite de rondas (o el GM lo pidió); propuesta según el objetivo. */
  endPrompt: { round: number; proposal: ObjectiveResult | null; reason: string } | null
  result: ObjectiveResult | null
}

export interface LiveZone { name: string; who: { id: string; side: Side; w: number }[] }

export interface ScoringRules {
  /** Cuántos puntos de presencia aporta cada hostil: 1, o 1 por STRUCTURE que le queda. PJ y aliados valen siempre 1
   *  (DECISIÓN de Franco, 16/12, alineada con King of the Hill p. 17: el peso por STRUCTURE es solo de hostiles). */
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
    vp: { player: 0, hostile: 0 }, scoring: sc?.mode ?? null,
    rules: { ...DEFAULT_SCORING, ...(sc?.mode === 'presence' ? { weight: 'structure' as const } : {}) }, endPrompt: null, result: null
  }
}

export const SIDE_NAME: Record<Side, string> = { player: 'PJ', hostile: 'hostiles' }

/**
 * Puntaje de una foto de presencia. presence: suma la presencia de cada personaje dentro de alguna CZ (una vez).
 * control: 1 VP por zona controlada; 5 en vez de 4 si un bando controla las 4 (Enhanced Combat p. 10).
 * keep filtra lo que puede ver quien mira (los jugadores no cuentan hostiles ocultos).
 */
export function tallyZones(o: CombatObjective, zones: LiveZone[], keep: (id: string) => boolean = () => true) {
  const got: Record<Side, number> = { player: 0, hostile: 0 }, detail: string[] = []
  if (o.scoring === 'presence') {
    const seen = new Map<string, LiveZone['who'][number]>()
    for (const z of zones) for (const w of z.who) if (keep(w.id)) seen.set(w.id, w)
    for (const w of seen.values()) got[w.side] += w.w
    return { got, detail }
  }
  const contest = (o.rules ?? DEFAULT_SCORING).contest
  for (const z of zones) {
    const pres: Record<Side, number> = { player: 0, hostile: 0 }
    for (const w of z.who) if (keep(w.id)) pres[w.side] += w.w
    const sd: Side | null = contest === 'majority'
      ? (pres.player > pres.hostile ? 'player' : pres.hostile > pres.player ? 'hostile' : null)
      : (pres.player && !pres.hostile ? 'player' : pres.hostile && !pres.player ? 'hostile' : null)
    if (sd) { got[sd]++; detail.push(`${z.name}: ${SIDE_NAME[sd]}${contest === 'majority' ? ` (${pres.player}–${pres.hostile})` : ''}`) }
    else detail.push(`${z.name}: ${pres.player || pres.hostile ? 'disputada' : 'vacía'}`)
  }
  for (const sd of ['player', 'hostile'] as Side[]) if (zones.length === 4 && got[sd] === 4) got[sd] = 5
  return { got, detail }
}

/** Marcador PF/EF para la vista: total (VP acumulados, o la foto de presencia) y lo que suma/cuenta ahora. */
export function scoreboard(o: CombatObjective | undefined | null, keep?: (id: string) => boolean) {
  if (!o || (!o.scoring && !o.vp.player && !o.vp.hostile)) return null
  const now = o.live && o.scoring && o.scoring !== 'manual' ? tallyZones(o, o.live, keep).got : null
  return { mode: o.scoring, vp: o.vp, now }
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
