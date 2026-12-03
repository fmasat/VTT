import { describe, expect, it } from 'vitest'
import { GENERIC_MAP_PROFILE, defaultMapData, normalizeMapData, playerView, mapGeometry as G } from '../src/index'

const sq = (metric: any = 'chebyshev') => ({ type: 'square' as const, metric, cellSize: 50, offsetX: 0, offsetY: 0, cols: 20, rows: 20 })
const hex = (orientation: 'pointy' | 'flat') => ({ type: 'hex' as const, orientation, cellSize: 50, offsetX: 7, offsetY: -3, cols: 20, rows: 20 })

describe('geometría de grilla', () => {
  it('distancias en grilla cuadrada según la métrica', () => {
    const a = { c: 0, r: 0 }, b = { c: 4, r: 3 }
    expect(G.distance(sq('chebyshev'), a, b)).toBe(4)
    expect(G.distance(sq('manhattan'), a, b)).toBe(7)
    expect(G.distance(sq('alternating'), a, b)).toBe(5) // 3 diagonales: 1+2+1 = 4, + 1 recta
    expect(G.distance(sq('euclidean'), a, b)).toBe(5)
  })

  it('hex: pixel → celda → centro es estable en ambas orientaciones', () => {
    for (const o of ['pointy', 'flat'] as const) {
      const g = hex(o)
      for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
        const p = G.cellCenter(g, c, r)
        expect(G.cellAt(g, p.x, p.y)).toEqual({ c, r })
        expect(G.cellAt(g, p.x + 10, p.y - 8)).toEqual({ c, r }) // dentro del hexágono
      }
    }
  })

  it('hex: los 6 vecinos están a distancia 1 y son 6 en el interior', () => {
    for (const o of ['pointy', 'flat'] as const) {
      const g = hex(o)
      for (const [c, r] of [[5, 5], [6, 5], [5, 6], [6, 6]]) {
        const n = G.neighbors(g, c, r)
        expect(n).toHaveLength(6)
        for (const x of n) expect(G.distance(g, { c, r }, x)).toBe(1)
        // y los vecinos geométricos (centros a ~cellSize) coinciden
        const ctr = G.cellCenter(g, c, r)
        for (const x of n) { const p = G.cellCenter(g, x.c, x.r); expect(Math.hypot(p.x - ctr.x, p.y - ctr.y)).toBeCloseTo(50, 5) }
      }
    }
  })

  it('pincel por radio y ajuste de la grilla a la imagen', () => {
    expect(G.cellsInRadius(hex('pointy'), 5, 5, 1)).toHaveLength(7)
    expect(G.cellsInRadius(sq(), 5, 5, 1)).toHaveLength(9)
    expect(G.cellsInRadius(sq(), 0, 0, 1)).toHaveLength(4) // recorta en el borde
    expect(G.fitGridToImage(sq(), 1000, 760)).toEqual({ cols: 20, rows: 15 })
    const g = { ...hex('pointy'), offsetX: 0, offsetY: 0 }, fit = G.fitGridToImage(g, 1000, 800)
    const size = G.gridPixelSize({ ...g, ...fit })
    expect(size.width).toBeLessThanOrEqual(1000); expect(size.height).toBeLessThanOrEqual(800)
    expect(G.gridPixelSize({ ...g, cols: fit.cols + 1, rows: fit.rows }).width).toBeGreaterThan(1000)
  })
})

describe('ajuste por cantidad de celdas', () => {
  const W = 1500, H = 1000
  for (const [name, base] of [['hex punta arriba', hex('pointy')], ['hex lado plano', hex('flat')], ['cuadrada', sq()]] as const) {
    for (const axis of ['x', 'y'] as const) {
      it(`${name}: 40 celdas a lo ${axis === 'x' ? 'ancho' : 'alto'} cubren la imagen y completan el otro eje`, () => {
        const r = G.gridFromCount(base, W, H, 40, axis)
        const g = { ...base, offsetX: 0, offsetY: 0, ...r }
        expect(axis === 'x' ? r.cols : r.rows).toBe(40)
        const size = G.gridPixelSize(g)
        expect(axis === 'x' ? size.width : size.height).toBeCloseTo(axis === 'x' ? W : H, 6) // calza justo en el eje pedido
        expect(size.width).toBeGreaterThanOrEqual(W - 1e-6); expect(size.height).toBeGreaterThanOrEqual(H - 1e-6) // cubre todo
        const less = axis === 'x' ? { ...g, rows: g.rows - 1 } : { ...g, cols: g.cols - 1 }
        const s2 = G.gridPixelSize(less)
        expect(axis === 'x' ? s2.height : s2.width).toBeLessThan(axis === 'x' ? H : W) // y no sobra una fila/columna entera
      })
    }
  }
})

describe('modelo de mapa', () => {
  it('valores por defecto y límites', () => {
    const d = defaultMapData()
    expect(d.grid).toMatchObject({ type: 'square', cols: 20, rows: 15, cellSize: 50 })
    expect(d.layers.terrain).toEqual({ visible: true, gmOnly: false })
    const n = normalizeMapData({ grid: { cols: 9999, cellSize: 2, color: 'red', opacity: 4 } })
    expect(n.grid).toMatchObject({ cols: 200, cellSize: 4, color: '#000000', opacity: 1 })
  })

  it('rechaza marcas, zonas o grillas que el perfil no define y descarta celdas fuera de la grilla', () => {
    expect(() => normalizeMapData({ terrain: { '1,1': { marks: ['lava'] } } })).toThrow(/desconocida/)
    expect(() => normalizeMapData({ zones: [{ type: 'adz', cells: ['1,1'] }] })).toThrow(/desconocido/)
    expect(() => normalizeMapData({ grid: { type: 'hex' } }, { ...GENERIC_MAP_PROFILE, grid: { ...GENERIC_MAP_PROFILE.grid, allowed: ['square'] } })).toThrow(/no permitido/)
    const n = normalizeMapData({ grid: { cols: 5, rows: 5 }, terrain: { '1,1': { marks: ['cover', 'cover'], elevation: 2 }, '9,9': { marks: ['cover'] }, '2,2': { marks: [] } }, zones: [{ type: 'zone', cells: ['0,0', '7,7'] }, { type: 'zone', cells: ['8,8'] }] })
    expect(n.terrain).toEqual({ '1,1': { marks: ['cover'], elevation: 2 } })
    expect(n.zones).toHaveLength(1); expect(n.zones[0].cells).toEqual(['0,0'])
  })

  it('estructura sólida: altura entera 1..max; 0 la quita; sin soporte del perfil → error', () => {
    const n = normalizeMapData({ terrain: { '1,1': { marks: [], structure: 2.6 }, '2,2': { marks: [], structure: 99 }, '3,3': { marks: [], structure: 0 } } })
    expect(n.terrain).toEqual({ '1,1': { marks: [], structure: 3 }, '2,2': { marks: [], structure: 20 } })
    expect(() => normalizeMapData({ terrain: { '1,1': { marks: [], structure: 2 } } }, { ...GENERIC_MAP_PROFILE, structure: undefined })).toThrow(/estructuras/)
  })

  it('sin escala en el perfil, la escala queda fija', () => {
    const prof = { ...GENERIC_MAP_PROFILE, grid: { ...GENERIC_MAP_PROFILE.grid, showScale: false, defaults: { ...GENERIC_MAP_PROFILE.grid.defaults, scale: { value: 1, unit: 'hex' } } } }
    expect(normalizeMapData({ grid: { scale: { value: 10, unit: 'ft' } } }, prof).grid.scale).toEqual({ value: 1, unit: 'hex' })
  })

  it('la vista de jugador oculta lo marcado solo GM', () => {
    const d = normalizeMapData({
      layers: { terrain: { gmOnly: true } }, terrain: { '1,1': { marks: ['cover'] } }, encounterId: 'e1',
      zones: [{ type: 'zone', cells: ['0,0'] }, { type: 'zone', cells: ['1,0'], gmOnly: true }],
      notes: [{ cell: '0,0', text: 'trampa' }, { cell: '0,0', text: 'cartel', gmOnly: false }]
    })
    const p = playerView(d)
    expect(p.terrain).toEqual({}); expect(p.zones).toHaveLength(1); expect(p.notes.map(n => n.text)).toEqual(['cartel']); expect(p.encounterId).toBeNull()
  })
})

import { rollExpression } from '../src/table'
describe('Tiradas genéricas del chat', () => {
  const seq = (...v: number[]) => { let i = 0; return () => v[i++ % v.length] }
  it('suma dados y modificadores', () => {
    const r = rollExpression('2d6+3', seq(0, 0.99))   // 1 y 6
    expect(r.total).toBe(10); expect(r.terms[0]).toMatchObject({ rolls: [1, 6] })
    expect(rollExpression('d20-1', seq(0.5)).total).toBe(10)
    expect(rollExpression('1d4 + 1d6 - 2', seq(0.99)).total).toBe(8)
  })
  it('conserva los más altos o los más bajos', () => {
    const r = rollExpression('4d6kh3', seq(0, 0.5, 0.99, 0.2))   // 1, 4, 6, 2 → 4+6+2
    expect(r.total).toBe(12)
    expect(rollExpression('2d20kl1', seq(0.9, 0.1)).total).toBe(3)
  })
  it('rechaza expresiones inválidas o enormes', () => {
    for (const bad of ['', 'hola', '2d', '2d6 3', '101d6', '1d1', 'd20;drop']) expect(() => rollExpression(bad, Math.random), bad).toThrow()
  })
})

import { jsonPatch } from '../src/index'
describe('Parches de la vista (tiempo real incremental)', () => {
  const { diff, applyPatch, equal } = jsonPatch
  it('diff + applyPatch reconstruyen el documento nuevo', () => {
    const a = { round: 1, combatants: [{ id: 'a', hp: 10, cell: '1,1' }, { id: 'b', hp: 8 }], log: [{ seq: 1 }], turn: null, x: 1 }
    const b = { round: 2, combatants: [{ id: 'a', hp: 7, cell: '1,2' }, { id: 'b', hp: 8 }], log: [{ seq: 1 }, { seq: 2 }, { seq: 3 }], turn: { actorId: 'a' } }
    const ops = diff(a, b)
    expect(equal(applyPatch(a, ops), b)).toBe(true)
    expect(ops).toContainEqual({ p: ['log'], a: [{ seq: 2 }, { seq: 3 }] })   // el registro solo agrega
    expect(ops).toContainEqual({ p: ['x'], d: 1 })
    expect(ops.find(o => o.p.join('.') === 'combatants.1')).toBeUndefined()   // lo que no cambió no viaja
    expect(applyPatch(a, []).combatants).not.toBe(a.combatants)               // no muta el original
  })
  it('arreglos que se acortan o cambian el principio se reemplazan', () => {
    const a = { l: [1, 2, 3] }, b = { l: [2, 3, 4] }, c = { l: [1] }
    expect(applyPatch(a, diff(a, b))).toEqual(b); expect(applyPatch(a, diff(a, c))).toEqual(c)
    expect(diff(a, a)).toEqual([])
  })
})
