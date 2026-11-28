/**
 * Geometría táctica sobre el mapa del Map Engine: distancia, adyacencia, línea de visión, cobertura y alcance de movimiento.
 * Reglas: Lancer Core Rulebook p. 59 (SIZE), 62–63 (movimiento, obstrucción, terreno), 64–66 (alcance, línea de visión, cobertura).
 * Lo que el manual no define en una grilla con alturas está marcado como INFERENCIA.
 */
import { mapGeometry as G } from '@vtt/core'
import type { Combatant, CombatState } from './types'

export interface Cell { c: number; r: number }
export type Cover = 'none' | 'soft' | 'hard'

const sz = (c: Combatant) => Math.max(1, Math.ceil(c.stats.size))
export const alive = (c: Combatant) => c.deployed && !c.statuses.includes('destroyed')
export const onMap = (c: Combatant) => c.deployed && !!c.cell
export const wreck = (c: Combatant) => c.statuses.includes('destroyed') && !!c.cell
export const cellOf = (c: Combatant): Cell | null => (c.cell ? G.parseKey(c.cell) : null)

export class Tactical {
  readonly grid: any
  constructor(readonly map: any | null, readonly state: CombatState) { this.grid = map?.grid ?? null }
  get hasMap() { return !!this.grid }
  terrain(k: string) { return this.map?.terrain?.[k] ?? null }
  marks(k: string): string[] { return this.terrain(k)?.marks ?? [] }
  elev(k: string) { return Number(this.terrain(k)?.elevation ?? 0) }
  structure(k: string) { return Number(this.terrain(k)?.structure ?? 0) }
  inBounds(p: Cell) { return !this.grid || G.inBounds(this.grid, p.c, p.r) }
  dist(a: Cell, b: Cell) { return G.distance(this.grid, a, b) }

  /**
   * Distancia para alcance y amenaza entre dos personajes. El manual mide desde el borde del personaje (p. 64);
   * los tokens ocupan un solo hex en el mapa, así que se descuenta (SIZE − 1) por cada uno. INFERENCIA.
   */
  between(a: Combatant, b: Combatant) {
    const pa = cellOf(a), pb = cellOf(b); if (!pa || !pb || !this.grid) return null
    const d = this.dist(pa, pb); if (d === 0) return 0
    return Math.max(1, d - (sz(a) - 1) - (sz(b) - 1))
  }
  adjacent(a: Combatant, b: Combatant) { const d = this.between(a, b); return d !== null && d <= 1 }

  occupants(k: string, except?: string) { return this.state.combatants.filter(c => c.deployed && c.cell === k && c.id !== except) }

  hostileTo(a: Combatant, b: Combatant) { return a.side !== b.side }

  /** ENGAGED (p. 62, 77): adyacente a un hostil vivo y no oculto. */
  engagedWith(c: Combatant): Combatant[] {
    if (!this.grid || !c.cell || !alive(c)) return []
    return this.state.combatants.filter(o => alive(o) && o.cell && this.hostileTo(c, o) && !o.statuses.includes('hidden') && !c.statuses.includes('hidden') && this.adjacent(c, o))
  }

  /**
   * Línea de visión y cobertura de `from` hacia `to` (p. 65–66).
   * Se trazan dos líneas centro a centro levemente corridas; con una libre alcanza (así se resuelve el flanqueo).
   * Cada celda intermedia aporta una "altura" = altura del suelo + estructura sólida (+ SIZE de un mecha destruido).
   *  - Más alta que el objetivo (en su SIZE) y que lo que el atacante puede pasar por encima (su SIZE): corta la línea.
   *  - Adyacente al objetivo y de altura ≥ SIZE del objetivo, siendo estructura, cobertura dura o restos: cobertura dura.
   *  - Cualquier otra que tape parte del objetivo, o cobertura blanda en el camino o en la celda del objetivo: cobertura blanda.
   * Comparar alturas con SIZE es INFERENCIA (el manual solo dice que se puede disparar por encima de lo que es de tu SIZE o menor).
   */
  sight(from: { cell: Cell; base: number; size: number }, to: { cell: Cell; base: number; size: number }) {
    if (!this.grid) return { los: true, cover: 'none' as Cover, distance: null as number | null, lines: [] as string[][] }
    const kT = G.cellKey(to.cell.c, to.cell.r)
    const results = [1, -1].map(nudge => {
      const cells = G.lineCells(this.grid, from.cell, to.cell, nudge)
      let blocked = false, hard = false, soft = false
      for (const p of cells.slice(1, -1)) {
        const k = G.cellKey(p.c, p.r), marks = this.marks(k)
        const wrecks = this.state.combatants.filter(o => o.cell === k && wreck(o))
        const struct = Math.max(this.structure(k), ...wrecks.map(w => sz(w)), marks.includes('hard_cover') ? 1 : 0) // INFERENCIA: cobertura dura suelta = objeto de SIZE 1
        const top = this.elev(k) + struct
        const hT = top - to.base, hA = top - from.base
        const adjT = this.dist(p, to.cell) <= 1
        if (marks.includes('soft_cover')) soft = true
        if (hT <= 0) continue
        if (adjT && struct > 0 && hT >= to.size) { hard = true; continue }
        if (hT >= to.size && hA > from.size) { blocked = true; break }
        soft = true
      }
      return { blocked, hard, soft, cells: cells.map(p => G.cellKey(p.c, p.r)) }
    })
    const open = results.filter(r => !r.blocked)
    const targetInSoft = this.marks(kT).includes('soft_cover')
    let cover: Cover = 'none'
    if (open.length) {
      if (open.every(r => r.hard)) cover = 'hard'
      else if (open.some(r => !r.hard && !r.soft)) cover = 'none'
      else cover = 'soft'
      if (cover === 'none' && targetInSoft) cover = 'soft'
    }
    return { los: open.length > 0, cover, distance: this.dist(from.cell, to.cell), lines: results.map(r => r.cells) }
  }

  /** Línea de visión entre personajes (los personajes no dan cobertura, p. 66). */
  sightBetween(a: Combatant, b: Combatant) {
    const pa = cellOf(a), pb = cellOf(b)
    if (!pa || !pb || !this.grid) return { los: true, cover: 'none' as Cover, distance: null as number | null }
    const s = this.sight({ cell: pa, base: this.elev(a.cell!), size: a.stats.size }, { cell: pb, base: this.elev(b.cell!), size: b.stats.size })
    return { los: s.los, cover: s.cover, distance: this.between(a, b) }
  }

  /**
   * Celdas alcanzables y su costo (p. 62–63):
   * - Terreno difícil, restos de mechas y estar PRONE: cada casilla cuesta 2.
   * - Subir más que el propio SIZE en un paso es trepar: 2 por casilla de altura (INFERENCIA sobre "climb at half speed").
   * - Obstrucción, estructura de altura ≥ SIZE y hostiles de SIZE ≥ al propio bloquean el paso; lo más chico se atraviesa pero no se puede terminar ahí.
   * - Al quedar ENGAGED con un hostil nuevo de SIZE ≥ al propio, el movimiento se detiene (salvo DISENGAGE).
   */
  reachable(mover: Combatant, budget: number, opts: { disengage?: boolean } = {}) {
    const out = new Map<string, { cost: number; prev: string | null; end: boolean; stop: boolean }>()
    if (!this.grid || !mover.cell) return out
    const size = mover.stats.size, prone = mover.statuses.includes('prone')
    const hostiles = this.state.combatants.filter(o => alive(o) && o.cell && o.id !== mover.id && this.hostileTo(mover, o) && !o.statuses.includes('hidden'))
    const adjHostiles = (k: string) => { const p = G.parseKey(k)!; return new Set(hostiles.filter(h => this.dist(p, cellOf(h)!) <= 1 + (sz(h) - 1)).map(h => h.id)) }
    const stopping = (from: string, to: string) => {
      if (opts.disengage) return false
      const before = adjHostiles(from), after = adjHostiles(to)
      return [...after].some(id => !before.has(id) && hostiles.find(h => h.id === id)!.stats.size >= size)
    }
    const start = mover.cell
    out.set(start, { cost: 0, prev: null, end: true, stop: false })
    const queue: [string, number][] = [[start, 0]]
    while (queue.length) {
      queue.sort((a, b) => a[1] - b[1])
      const [k, cost] = queue.shift()!
      const node = out.get(k)!; if (cost > node.cost) continue
      if (node.stop) continue
      const p = G.parseKey(k)!
      for (const n of G.neighbors(this.grid, p.c, p.r)) {
        const nk = G.cellKey(n.c, n.r), marks = this.marks(nk)
        if (marks.includes('obstruction')) continue
        const st = this.structure(nk); if (st > 0 && st >= size) continue
        const occ = this.occupants(nk, mover.id)
        if (occ.some(o => alive(o) && this.hostileTo(mover, o) && o.stats.size >= size)) continue
        const wrk = occ.some(wreck)
        let step = marks.includes('difficult') || wrk || prone ? 2 : 1
        const up = this.elev(nk) - this.elev(k)
        if (up > size) step = Math.max(step, 2 * up)
        const nc = cost + step; if (nc > budget) continue
        const prev = out.get(nk); if (prev && prev.cost <= nc) continue
        const end = occ.length === 0 && st === 0
        out.set(nk, { cost: nc, prev: k, end, stop: stopping(k, nk) })
        queue.push([nk, nc])
      }
    }
    return out
  }

  path(reach: Map<string, { prev: string | null }>, to: string) {
    const path: string[] = []
    for (let k: string | null = to; k; k = reach.get(k)?.prev ?? null) path.unshift(k)
    return path
  }

  cellsInRadius(center: Cell, radius: number) { return G.cellsInRadius(this.grid, center.c, center.r, radius).map((p: Cell) => G.cellKey(p.c, p.r)) }
}

export const parse = (k: string): Cell | null => G.parseKey(k)
export const key = (p: Cell) => G.cellKey(p.c, p.r)
