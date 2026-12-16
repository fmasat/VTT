/**
 * Geometría táctica sobre el mapa del Map Engine: huella por SIZE, distancia, adyacencia, línea de visión,
 * cobertura y alcance de movimiento (a pie y en vuelo).
 * Reglas: Lancer Core Rulebook p. 59 (SIZE y huella), 62–63 (movimiento, obstrucción, terreno, vuelo),
 * 64–66 (alcance, línea de visión, cobertura). FAQ oficial: el vuelo pasa por encima de las cosas pero no curva.
 * Lo que el manual no define en una grilla con alturas está marcado como INFERENCIA.
 */
import { mapGeometry as G } from '@vtt/core'
import type { Combatant, CombatState } from './types'

export interface Cell { c: number; r: number }
export type Cover = 'none' | 'soft' | 'hard'

export const alive = (c: Combatant) => c.deployed && !c.statuses.includes('destroyed')
export const onMap = (c: Combatant) => c.deployed && !!c.cell
export const wreck = (c: Combatant) => c.statuses.includes('destroyed') && !!c.cell && c.kind !== 'pilot' && c.kind !== 'drone'
/** Objetos sólidos que dan cobertura dura: restos de mechas y desplegables (p. 82, 105). */
export const solidObject = (c: Combatant) => !!c.cell && c.deployed && (wreck(c) || (c.kind === 'object' && !c.statuses.includes('destroyed')))
/** Personajes que generan ENGAGED: no los pilotos a pie frente a mechas (p. 74) ni los objetos. */
const engages = (a: Combatant, b: Combatant) => !a.overlay && !b.overlay && a.kind !== 'object' && b.kind !== 'object' && !((a.kind === 'pilot') !== (b.kind === 'pilot'))
export const cellOf = (c: Combatant): Cell | null => (c.cell ? G.parseKey(c.cell) : null)
export const flying = (c: Combatant) => !!c.flying

export class Tactical {
  readonly grid: any
  private fpCache = new Map<string, string[]>()
  constructor(readonly map: any | null, readonly state: CombatState) { this.grid = map?.grid ?? null }
  get hasMap() { return !!this.grid }
  terrain(k: string) { return this.map?.terrain?.[k] ?? null }
  marks(k: string): string[] { return this.terrain(k)?.marks ?? [] }
  elev(k: string) { return Number(this.terrain(k)?.elevation ?? 0) }
  /** Altura de la estructura sólida; 0 si una sección destruida la borró entera. */
  structure(k: string) { const b = this.breachAt(k); return b && b.height === null ? 0 : Number(this.terrain(k)?.structure ?? 0) }
  breachAt(k: string) { return (this.state.breaches ?? []).find(b => b.cells.includes(k)) ?? null }
  /** Hueco desde el suelo que dejó una brecha (0 si no hay). */
  gap(k: string) { const b = this.breachAt(k); return b?.height ?? 0 }
  /** Estructura que frena a una figura de ese SIZE a pie: por un hueco de altura ≥ SIZE se pasa (INFERENCIA). */
  structFor(k: string, size: number) { const st = this.structure(k); return st > 0 && this.gap(k) >= Math.max(1, size) ? 0 : st }
  inBounds(p: Cell) { return !this.grid || G.inBounds(this.grid, p.c, p.r) }
  dist(a: Cell, b: Cell) { return G.distance(this.grid, a, b) }

  /** Celdas que ocupa una figura de ese SIZE anclada en `k` (p. 59). */
  footprintAt(k: string, size: number): string[] {
    const id = `${k}|${Math.max(1, Math.ceil(size))}`
    let fp = this.fpCache.get(id)
    if (!fp) { const p = G.parseKey(k)!; fp = G.footprint(this.grid, p.c, p.r, size).map((x: Cell) => G.cellKey(x.c, x.r)); this.fpCache.set(id, fp!) }
    return fp!
  }
  cells(c: Combatant): string[] { if (c.section) return c.cell ? c.section.cells : []; return c.cell && this.grid ? this.footprintAt(c.cell, c.stats.size) : c.cell ? [c.cell] : [] }
  /** Altura de los pies: suelo más alto bajo la huella + altura de vuelo. */
  base(c: Combatant) { return Math.max(0, ...this.cells(c).map(k => this.elev(k))) + (c.flying ? c.altitude ?? 0 : 0) }

  /**
   * Distancia entre dos personajes: de borde a borde (p. 64), la menor entre las celdas de sus huellas.
   * Si están a distinta altura (vuelo, elevación), cuenta el mayor entre la distancia horizontal y el hueco vertical
   * entre sus alturas (INFERENCIA: el manual mide el vuelo "hasta X casillas de alto", p. 63).
   */
  between(a: Combatant, b: Combatant) {
    if (!a.cell || !b.cell || !this.grid) return null
    let dh = Infinity
    const cb = this.cells(b).map(k => G.parseKey(k)!)
    for (const ka of this.cells(a)) { const pa = G.parseKey(ka)!; for (const pb of cb) dh = Math.min(dh, this.dist(pa, pb)) }
    const ba = this.base(a), bb = this.base(b)
    const gap = Math.max(0, bb - (ba + Math.max(1, a.stats.size)), ba - (bb + Math.max(1, b.stats.size)))
    return Math.max(dh, gap)
  }
  adjacent(a: Combatant, b: Combatant) { const d = this.between(a, b); return d !== null && d <= 1 }

  occupants(k: string, except?: string) { return this.state.combatants.filter(c => c.deployed && c.cell && c.id !== except && !c.overlay && this.cells(c).includes(k)) }
  hostileTo(a: Combatant, b: Combatant) { return a.side !== b.side }

  /** ENGAGED (p. 62, 77): adyacente a un hostil vivo y no oculto. */
  engagedWith(c: Combatant): Combatant[] {
    if (!this.grid || !c.cell || !alive(c)) return []
    return this.state.combatants.filter(o => alive(o) && o.cell && this.hostileTo(c, o) && engages(c, o) && !o.statuses.includes('hidden') && !c.statuses.includes('hidden') && this.adjacent(c, o))
  }

  /** ¿Cabe la huella acá? Para terminar un movimiento o colocar un token. */
  fits(c: Combatant, k: string, opts: { flying?: boolean } = {}) {
    if (!this.grid) return true
    const fp = this.footprintAt(k, c.stats.size)
    if (c.overlay) return fp.every(x => this.inBounds(G.parseKey(x)!)) // se superpone a unidades, estructuras y obstrucciones
    // SPREAD OUT (SQUAD, p. 323): otros pueden terminar en sus casillas; el SQUAD puede superponerse a obstrucciones,
    // cobertura u otros personajes mientras ocupe al menos 2 casillas libres
    if (c.squad) {
      if (!fp.every(x => this.inBounds(G.parseKey(x)!))) return false
      const free = fp.filter(x => !this.occupants(x, c.id).length && !this.structFor(x, c.stats.size) && !this.marks(x).includes('obstruction'))
      return free.length >= Math.min(2, fp.length)
    }
    for (const x of fp) {
      const p = G.parseKey(x)!; if (!this.inBounds(p)) return false
      if (this.occupants(x, c.id).some(o => !o.squad)) return false
      if (!opts.flying && (this.structFor(x, c.stats.size) > 0 || this.marks(x).includes('obstruction'))) return false
    }
    return true
  }

  /**
   * Línea de visión y cobertura (p. 65–66). Se prueban todas las combinaciones de celdas de ambas huellas
   * (el manual habla de "uno de los espacios" de cada uno para el flanqueo) con dos líneas levemente corridas.
   * Cada celda intermedia aporta una "altura" = suelo + estructura sólida (+ SIZE de restos de mechas).
   *  - Más alta que el objetivo (en su SIZE) y que lo que el atacante puede pasar por encima (su SIZE): corta la línea.
   *  - Adyacente al objetivo y de altura ≥ SIZE del objetivo, siendo estructura, cobertura dura o restos: cobertura dura.
   *  - Cualquier otra que tape parte del objetivo, o cobertura blanda en el camino o en la celda del objetivo: cobertura blanda.
   * Los personajes nunca tapan la línea de visión (FAQ, p. 66). Comparar alturas con SIZE es INFERENCIA.
   */
  sight(from: { cells: string[]; base: number; size: number }, to: { cells: string[]; base: number; size: number }) {
    if (!this.grid) return { los: true, cover: 'none' as Cover }
    /** Altura de lo que hay en la celda que da cobertura dura: estructura, restos de mechas o cobertura dura suelta. */
    // Por una brecha con hueco se ve si los dos quedan por debajo del borde del hueco (INFERENCIA)
    const topOf = Math.max(from.base + from.size, to.base + to.size)
    const hardTop = (k: string) => {
      const marks = this.marks(k)
      const gap = this.gap(k), structure = gap && topOf - this.elev(k) <= gap ? 0 : this.structure(k)
      const wrecks = this.state.combatants.filter(o => solidObject(o) && this.cells(o).includes(k))
      const struct = Math.max(structure, ...wrecks.map(w => Math.max(1, Math.ceil(w.stats.size))), marks.includes('hard_cover') ? 1 : 0) // INFERENCIA: cobertura dura suelta = objeto de SIZE 1
      return struct > 0 ? this.elev(k) + struct : null
    }
    // p. 66: tiene cobertura dura quien está ADYACENTE a algo que la da y es de su SIZE o más chico (altura ≥ SIZE)
    const touching: string[] = []
    for (const t of to.cells) { const pt = G.parseKey(t)!
      for (const n of G.neighbors(this.grid, pt.c, pt.r) as Cell[]) { const k = G.cellKey(n.c, n.r); if (to.cells.includes(k) || touching.includes(k)) continue; const top = hardTop(k); if (top !== null && top - to.base >= to.size) touching.push(k) } }
    const adjacentHard = touching.length > 0
    // La pieza entera de cobertura (muro o edificio contiguo) que toca al objetivo no le corta la línea: se cubre con ella
    // y recibe cobertura dura (figura de p. 66: el Pegasus pegado a los edificios). INFERENCIA para grilla hex.
    const grow = (seed: string[]) => {
      const piece = new Set(seed), stack = [...seed]
      while (stack.length && piece.size < 400) { const pk = G.parseKey(stack.pop()!)!
        for (const n of G.neighbors(this.grid, pk.c, pk.r) as Cell[]) { const k = G.cellKey(n.c, n.r); if (!piece.has(k) && hardTop(k) !== null) { piece.add(k); stack.push(k) } } }
      return piece
    }
    const piece = grow(touching)
    // p. 66: quien está en cobertura dura puede disparar "por encima, a través o alrededor" de ella: no le corta la línea al atacante
    const fromTouch: string[] = []
    for (const f of from.cells) { const pf = G.parseKey(f)!
      for (const n of G.neighbors(this.grid, pf.c, pf.r) as Cell[]) { const k = G.cellKey(n.c, n.r); if (!from.cells.includes(k) && hardTop(k) !== null && !fromTouch.includes(k)) fromTouch.push(k) } }
    const fromPiece = grow(fromTouch)
    const lines: { blocked: boolean; touchHard: boolean; soft: boolean }[] = []
    for (const ka of from.cells) for (const kb of to.cells) {
      const pa = G.parseKey(ka)!, pb = G.parseKey(kb)!
      for (const nudge of [1, -1]) {
        const cells = G.lineCells(this.grid, pa, pb, nudge)
        let blocked = false, touchHard = false, soft = false
        for (const p of cells.slice(1, -1)) {
          const k = G.cellKey(p.c, p.r)
          if (from.cells.includes(k) || to.cells.includes(k)) continue
          if (fromPiece.has(k) && !piece.has(k)) continue
          if (this.marks(k).includes('soft_cover')) soft = true
          const top = hardTop(k) ?? this.elev(k)
          const hT = top - to.base, hA = top - from.base
          if (hT <= 0) continue
          if (hardTop(k) !== null) {
            touchHard = true
            if (piece.has(k)) continue
          }
          // tapa al objetivo entero y el atacante no puede disparar por encima (p. 66: "shoot over … the same SIZE as themselves")
          if (hT >= to.size && hA > from.size) { blocked = true; break }
          soft = true
        }
        lines.push({ blocked, touchHard, soft })
      }
    }
    const open = lines.filter(r => !r.blocked)
    const targetInSoft = to.cells.some(k => this.marks(k).includes('soft_cover'))
    // La cobertura se evalúa con TODAS las líneas (bloqueadas o no): un ARCING dispara sin línea de visión y la cobertura igual cuenta,
    // y con línea de visión parcial la cobertura dura sigue valiendo (p. 65–66).
    let cover: Cover
    if (adjacentHard && lines.every(r => r.touchHard || r.blocked)) cover = 'hard'               // FLANQUEO: haría falta una línea libre de cobertura dura
    else if (lines.some(r => !r.blocked && !r.touchHard && !r.soft)) cover = targetInSoft ? 'soft' : 'none'
    else cover = 'soft'                                                                          // tapado por cobertura no adyacente, humo, bosque…
    return { los: open.length > 0, cover }
  }
  profile(c: Combatant) { return { cells: this.cells(c), base: this.base(c), size: Math.max(0.5, c.stats.size) } }
  /** Línea de visión entre personajes (los personajes no dan cobertura, p. 66). */
  sightBetween(a: Combatant, b: Combatant) {
    if (!a.cell || !b.cell || !this.grid) return { los: true, cover: 'none' as Cover, distance: null as number | null }
    const s = this.sight(this.profile(a), this.profile(b))
    return { los: s.los, cover: s.cover, distance: this.between(a, b) }
  }

  /**
   * Celdas alcanzables y su costo.
   * A pie (p. 62–63): terreno difícil, restos y PRONE cuestan 2; subir más que el propio SIZE en un paso es trepar
   * (2 por casilla de altura, INFERENCIA); obstrucción, estructura de altura ≥ SIZE y hostiles de SIZE ≥ al propio bloquean
   * el paso (lo más chico se atraviesa pero no se puede terminar ahí); al quedar ENGAGED con un hostil nuevo de SIZE ≥ al
   * propio, el movimiento se detiene (salvo DISENGAGE). La huella entera tiene que pasar.
   * En vuelo (p. 63, FAQ): se pasa por encima de todo, en línea recta (salvo vuelo estacionario), costo = casillas recorridas.
   */
  reachable(mover: Combatant, budget: number, opts: { disengage?: boolean } = {}) {
    const out = new Map<string, { cost: number; prev: string | null; end: boolean; stop: boolean }>()
    if (!this.grid || !mover.cell) return out
    const size = mover.stats.size, prone = mover.statuses.includes('prone')
    const hostiles = this.state.combatants.filter(o => alive(o) && o.cell && o.id !== mover.id && this.hostileTo(mover, o) && engages(mover, o) && !o.statuses.includes('hidden'))
    const hostileCells = hostiles.map(h => ({ h, cells: this.cells(h).map(k => G.parseKey(k)!) }))
    const adjHostiles = (k: string) => {
      const mine = this.footprintAt(k, size).map(x => G.parseKey(x)!)
      return new Set(hostileCells.filter(({ cells }) => cells.some(hc => mine.some(m => this.dist(m, hc) <= 1))).map(x => x.h.id))
    }
    const stopping = (from: string, to: string) => {
      if (opts.disengage) return false
      const before = adjHostiles(from), after = adjHostiles(to)
      return [...after].some(id => !before.has(id) && hostiles.find(h => h.id === id)!.stats.size >= size)
    }
    const start = mover.cell
    out.set(start, { cost: 0, prev: null, end: true, stop: false })
    if (mover.flying && !mover.hover) {
      // vuelo: línea recta hacia cada destino; se frena al quedar ENGAGED con un hostil nuevo
      const s = G.parseKey(start)!
      for (const k of G.cellsInRadius(this.grid, s.c, s.r, budget).map((p: Cell) => G.cellKey(p.c, p.r))) {
        if (k === start) continue
        const line = G.lineCells(this.grid, s, G.parseKey(k)!).map((p: Cell) => G.cellKey(p.c, p.r))
        let ok = true, stop = false
        for (let i = 1; i < line.length; i++) {
          if (!this.footprintAt(line[i], size).every(x => this.inBounds(G.parseKey(x)!))) { ok = false; break }
          if (stopping(line[i - 1], line[i])) { stop = true; if (i < line.length - 1) ok = false; break }
        }
        if (!ok) continue
        out.set(k, { cost: line.length - 1, prev: line[line.length - 2], end: this.fits(mover, k, { flying: true }), stop })
      }
      return out
    }
    const queue: [string, number][] = [[start, 0]]
    while (queue.length) {
      queue.sort((a, b) => a[1] - b[1])
      const [k, cost] = queue.shift()!
      const node = out.get(k)!; if (cost > node.cost || node.stop) continue
      const p = G.parseKey(k)!
      for (const n of G.neighbors(this.grid, p.c, p.r)) {
        const nk = G.cellKey(n.c, n.r)
        const fp = this.footprintAt(nk, size)
        let blocked = false, step = prone ? 2 : 1, end = true
        for (const x of fp) {
          const px = G.parseKey(x)!
          if (!this.inBounds(px)) { blocked = true; break }
          if (mover.flying) continue // vuelo estacionario: pasa por encima de todo
          const marks = this.marks(x), st = this.structFor(x, size)
          if (marks.includes('obstruction') || (st > 0 && st >= size)) { blocked = true; break }
          const occ = this.occupants(x, mover.id).filter(o => !o.squad || mover.squad) // SPREAD OUT: se atraviesa un SQUAD
          // obstruyen: hostiles y objetos de SIZE ≥ al propio; los mechas atraviesan pilotos a pie (p. 62, 74)
          if (occ.some(o => o.stats.size >= size && ((alive(o) && o.kind === 'object') || (alive(o) && this.hostileTo(mover, o) && !(o.kind === 'pilot' && mover.kind !== 'pilot'))))) { blocked = true; break }
          if (marks.includes('difficult') || occ.some(wreck)) step = 2
          if (st > 0) end = false
        }
        if (blocked) continue
        if (!mover.flying) {
          const up = Math.max(...fp.map(x => this.elev(x))) - Math.max(...this.footprintAt(k, size).map(x => this.elev(x)))
          if (up > size) step = Math.max(step, 2 * up)
        } else step = 1
        const nc = cost + step; if (nc > budget) continue
        const prev = out.get(nk); if (prev && prev.cost <= nc) continue
        out.set(nk, { cost: nc, prev: k, end: end && this.fits(mover, nk, { flying: !!mover.flying }), stop: stopping(k, nk) })
        queue.push([nk, nc])
      }
    }
    return out
  }

  /**
   * Movimiento en línea recta (las 6 direcciones del hex) hasta `budget`, como en las cargas de NPC.
   * Se detiene antes de obstrucciones, estructuras de altura ≥ SIZE, objetos y hostiles; el terreno difícil cuesta 2.
   * Con `ignoreEngagement` no se frena al quedar ENGAGED.
   */
  straightLines(mover: Combatant, budget: number, opts: { ignoreEngagement?: boolean; passThrough?: boolean } = {}) {
    const out = new Map<string, { cost: number; prev: string | null; end: boolean; stop: boolean; path: string[] }>()
    if (!this.grid || !mover.cell) return out
    const g = this.grid, size = mover.stats.size, start = mover.cell, s = G.parseKey(start)!
    const c0 = G.cellCenter(g, s.c, s.r)
    out.set(start, { cost: 0, prev: null, end: true, stop: false, path: [start] })
    for (const n of G.neighbors(g, s.c, s.r)) {
      const c1 = G.cellCenter(g, n.c, n.r), dx = c1.x - c0.x, dy = c1.y - c0.y
      let cost = 0, prev = start; const path = [start]
      for (let i = 1; ; i++) {
        const p = G.cellAt(g, c0.x + dx * i, c0.y + dy * i); if (!G.inBounds(g, p.c, p.r)) break
        const k = G.cellKey(p.c, p.r)
        let blocked = false, step = 1
        for (const x of this.footprintAt(k, size)) {
          const px = G.parseKey(x)!; if (!this.inBounds(px)) { blocked = true; break }
          if (mover.flying) continue
          const marks = this.marks(x), st = this.structFor(x, size)
          if (marks.includes('obstruction') || (st > 0 && st >= size)) { blocked = true; break }
          const occ = this.occupants(x, mover.id)
          // passThrough (Unstoppable Force, p. 97): atraviesa personajes de su SIZE o menor e ignora el terreno difícil
          if (occ.some(o => alive(o) && o.stats.size >= size && (o.kind === 'object' || this.hostileTo(mover, o)) && !(opts.passThrough && o.kind !== 'object' && o.stats.size <= size))) { blocked = true; break }
          if (!opts.passThrough && (marks.includes('difficult') || occ.some(wreck))) step = 2
        }
        if (blocked || cost + step > budget) break
        cost += step; path.push(k)
        const stop = !opts.ignoreEngagement && this.state.combatants.some(o => alive(o) && o.cell && o.id !== mover.id && this.hostileTo(mover, o) && this.footprintAt(k, size).some(x => this.cells(o).some(y => this.dist(G.parseKey(x)!, G.parseKey(y)!) <= 1)))
        out.set(k, { cost, prev, end: this.fits(mover, k, { flying: !!mover.flying }), stop, path: [...path] })
        prev = k
        if (stop) break
      }
    }
    return out
  }

  /**
   * Teletransporte (p. 63–64, "teleport"): cualquier casilla dentro de `budget` donde entre, sin camino ni terreno de por medio.
   * Con `los`, solo casillas en línea de visión desde el personaje.
   */
  teleportTargets(mover: Combatant, budget: number, opts: { los?: boolean } = {}) {
    const out = new Map<string, { cost: number; prev: string | null; end: boolean; stop: boolean; path: string[] }>()
    if (!this.grid || !mover.cell) return out
    const s = G.parseKey(mover.cell)!
    out.set(mover.cell, { cost: 0, prev: null, end: true, stop: false, path: [mover.cell] })
    for (const k of this.cellsInRadius(s, budget)) {
      if (k === mover.cell || !this.fits(mover, k, { flying: !!mover.flying })) continue
      if (opts.los && !this.sight(this.profile(mover), { cells: [k], base: this.elev(k), size: Math.max(0.5, mover.stats.size) }).los) continue
      out.set(k, { cost: this.dist(s, G.parseKey(k)!), prev: mover.cell, end: true, stop: false, path: [mover.cell, k] })
    }
    return out
  }

  path(reach: Map<string, { prev: string | null }>, to: string) {
    const path: string[] = []
    for (let k: string | null = to; k; k = reach.get(k)?.prev ?? null) path.unshift(k)
    return path
  }

  /**
   * Área de un patrón (p. 64), como celdas:
   * - LINE X: línea recta de X casillas desde el borde del atacante hacia el punto elegido.
   * - CONE X: X casillas de largo, empieza con 1 de ancho y llega a X de ancho al final (ancho = distancia recorrida).
   * - BURST X: radio X alrededor del que lo usa (sin incluirlo si es un ataque).
   * - BLAST X: radio X alrededor de un punto elegido (dentro de RANGE y con línea de visión, se valida aparte).
   */
  area(user: Combatant, type: string, val: number, aim: string | null): Set<string> {
    const out = new Set<string>()
    if (!this.grid || !user.cell) return out
    const own = new Set(this.cells(user))
    if (type === 'Blast') { if (aim) for (const k of this.cellsInRadius(G.parseKey(aim)!, val)) out.add(k); return out }
    if (type === 'Burst') { for (const k of own) for (const x of this.cellsInRadius(G.parseKey(k)!, val)) if (!own.has(x)) out.add(x); return out }
    if (!aim) return out
    const a = G.parseKey(aim)!
    // origen: la celda propia más cercana al punto elegido
    const o = [...own].map(k => G.parseKey(k)!).sort((p, q) => this.dist(p, a) - this.dist(q, a))[0]
    const po = G.cellCenter(this.grid, o.c, o.r), pa = G.cellCenter(this.grid, a.c, a.r)
    const n0 = G.neighbors(this.grid, o.c, o.r)[0] ?? o, pn = G.cellCenter(this.grid, n0.c, n0.r)
    const step = Math.hypot(pn.x - po.x, pn.y - po.y) || 1
    let ux = pa.x - po.x, uy = pa.y - po.y; const len = Math.hypot(ux, uy) || 1; ux /= len; uy /= len
    if (type === 'Line') {
      const far = { x: po.x + ux * step * (val + 0.5), y: po.y + uy * step * (val + 0.5) }
      const end = G.cellAt(this.grid, far.x, far.y)
      for (const p of G.lineCells(this.grid, o, end)) { const k = G.cellKey(p.c, p.r); if (!own.has(k) && out.size < val && this.inBounds(p)) out.add(k) }
      return out
    }
    if (type === 'Cone') {
      for (const k of this.cellsInRadius(o, val + 1)) {
        if (own.has(k)) continue
        const p = G.parseKey(k)!, pc = G.cellCenter(this.grid, p.c, p.r)
        const dx = (pc.x - po.x) / step, dy = (pc.y - po.y) / step
        const proj = dx * ux + dy * uy, perp = Math.abs(-dx * uy + dy * ux)
        if (proj > 0.5 && proj <= val + 0.5 && perp <= proj / 2 + 0.01) out.add(k)
      }
    }
    return out
  }
  inArea(c: Combatant, area: Set<string>) { return this.cells(c).some(k => area.has(k)) }

  cellsInRadius(center: Cell, radius: number) { return G.cellsInRadius(this.grid, center.c, center.r, radius).map((p: Cell) => G.cellKey(p.c, p.r)) }
}

export const parse = (k: string): Cell | null => G.parseKey(k)
export const key = (p: Cell) => G.cellKey(p.c, p.r)
