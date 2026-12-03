/**
 * Niebla de guerra (herramienta del GM, DECISIÓN DE DISEÑO del proyecto: el Core Rulebook de Lancer no tiene reglas
 * de visión ni de oscuridad; solo línea de visión, p. 65–66).
 *
 * Lo que ven los jugadores = las celdas a las que algún personaje del bando de los jugadores (PJ, aliados, pilotos,
 * drones y desplegables vivos y en el mapa) tiene una línea sin tapar. Criterio (INFERENCIA, más simple que `sight`
 * porque es por celda y no por figura): una celda intermedia tapa si su estructura sólida (o restos, o cobertura dura)
 * queda por encima de la cabeza del que mira (base + SIZE) y de la altura del suelo de la celda mirada.
 * Los personajes nunca tapan la vista (FAQ, p. 66). Lo explorado queda recordado (más oscuro) durante el combate.
 */
import { mapGeometry as G } from '@vtt/core'
import { alive, solidObject, Tactical, type Cell } from './geo'
import type { Combatant, CombatState } from './types'

export interface FogState { visible: string[]; explored: string[]; seen: string[] }

/** Personajes que dan vista a los jugadores. */
export const fogViewers = (s: CombatState) => s.combatants.filter(c => c.side === 'player' && alive(c) && !!c.cell)

export function computeFog(s: CombatState, map: any, prev?: FogState | null): FogState {
  const t = new Tactical(map, s)
  const g = map?.grid
  if (!g) return { visible: [], explored: prev?.explored ?? [], seen: [] }
  const tops = new Map<string, number>()
  const topOf = (k: string) => {
    let v = tops.get(k)
    if (v === undefined) {
      const wrecks = s.combatants.filter(o => solidObject(o) && t.cells(o).includes(k))
      const h = Math.max(t.structure(k), ...wrecks.map(w => Math.max(1, Math.ceil(w.stats.size))), t.marks(k).includes('hard_cover') ? 1 : 0)
      v = h > 0 ? t.elev(k) + h : -1
      tops.set(k, v)
    }
    return v
  }
  const visible = new Set<string>()
  const all: string[] = []
  for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) { if (G.inBounds(g, c, r)) all.push(G.cellKey(c, r)) }
  for (const v of fogViewers(s)) {
    const from = t.cells(v), eye = t.base(v) + Math.max(0.5, v.stats.size)
    for (const k of from) visible.add(k)
    for (const k of all) {
      if (visible.has(k)) continue
      const pb = G.parseKey(k)!, ground = t.elev(k)
      let seen = false
      for (const ka of from) {
        const pa = G.parseKey(ka)! as Cell
        for (const nudge of [1, -1]) {
          const line = G.lineCells(g, pa, pb, nudge) as Cell[]
          let blocked = false
          for (const p of line.slice(1, -1)) {
            const kk = G.cellKey(p.c, p.r), top = topOf(kk)
            if (top >= 0 && top > eye && top > ground) { blocked = true; break }
          }
          if (!blocked) { seen = true; break }
        }
        if (seen) break
      }
      if (seen) visible.add(k)
    }
  }
  const explored = new Set(prev?.explored ?? [])
  for (const k of visible) explored.add(k)
  const seen = s.combatants.filter((c: Combatant) => c.cell && t.cells(c).some(k => visible.has(k))).map(c => c.id)
  return { visible: [...visible], explored: [...explored], seen }
}
