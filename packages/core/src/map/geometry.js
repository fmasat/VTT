// Geometría de grilla del Map Engine (VTT Core, sin reglas de ningún sistema).
// JavaScript plano (ESM) para que lo use igual el servidor y el navegador: /lib/map-geometry.js.
//
// Coordenadas: cada celda es (c, r) = (columna, fila), empezando en 0.
// - square: celda de lado cellSize.
// - hex pointy (punta arriba): filas impares corridas media celda a la derecha ("odd-r"); cellSize = ancho entre lados planos.
// - hex flat (lado plano arriba): columnas impares corridas media celda hacia abajo ("odd-q"); cellSize = alto entre lados planos.

const SQRT3 = Math.sqrt(3)

export const cellKey = (c, r) => `${c},${r}`
export function parseKey(key) {
  const m = /^(-?\d+),(-?\d+)$/.exec(String(key))
  return m ? { c: Number(m[1]), r: Number(m[2]) } : null
}

export const inBounds = (grid, c, r) => c >= 0 && r >= 0 && c < grid.cols && r < grid.rows

const hexR = (grid) => grid.cellSize / SQRT3 // centro a vértice
const isPointy = (grid) => grid.orientation !== 'flat'

/** Centro de la celda en píxeles del mapa. */
export function cellCenter(grid, c, r) {
  const s = grid.cellSize, ox = grid.offsetX || 0, oy = grid.offsetY || 0
  if (grid.type !== 'hex') return { x: ox + (c + 0.5) * s, y: oy + (r + 0.5) * s }
  const R = hexR(grid)
  if (isPointy(grid)) return { x: ox + s / 2 + c * s + (r & 1) * s / 2, y: oy + R + r * 1.5 * R }
  return { x: ox + R + c * 1.5 * R, y: oy + s / 2 + r * s + (c & 1) * s / 2 }
}

/** Vértices del contorno de la celda. */
export function cellPolygon(grid, c, r) {
  const { x, y } = cellCenter(grid, c, r)
  if (grid.type !== 'hex') { const h = grid.cellSize / 2; return [{ x: x - h, y: y - h }, { x: x + h, y: y - h }, { x: x + h, y: y + h }, { x: x - h, y: y + h }] }
  const R = hexR(grid), start = isPointy(grid) ? 30 : 0
  return Array.from({ length: 6 }, (_, i) => { const a = (start + 60 * i) * Math.PI / 180; return { x: x + R * Math.cos(a), y: y + R * Math.sin(a) } })
}

function cubeRound(x, z) {
  const y = -x - z
  let rx = Math.round(x), ry = Math.round(y), rz = Math.round(z)
  const dx = Math.abs(rx - x), dy = Math.abs(ry - y), dz = Math.abs(rz - z)
  if (dx > dy && dx > dz) rx = -ry - rz
  else if (dy <= dz) rz = -rx - ry
  return { q: rx + 0 || 0, r: rz + 0 || 0 } // sin -0
}

/** Celda que contiene el punto (puede quedar fuera de la grilla: verificar con inBounds). */
export function cellAt(grid, x, y) {
  const s = grid.cellSize, px = x - (grid.offsetX || 0), py = y - (grid.offsetY || 0)
  if (grid.type !== 'hex') return { c: Math.floor(px / s), r: Math.floor(py / s) }
  const R = hexR(grid)
  if (isPointy(grid)) {
    const ax = px - s / 2, ay = py - R
    const a = cubeRound((SQRT3 / 3 * ax - ay / 3) / R, (2 / 3 * ay) / R)
    return { c: a.q + (a.r - (a.r & 1)) / 2, r: a.r }
  }
  const ax = px - R, ay = py - s / 2
  const a = cubeRound((2 / 3 * ax) / R, (-ax / 3 + SQRT3 / 3 * ay) / R)
  return { c: a.q, r: a.r + (a.q - (a.q & 1)) / 2 }
}

function toCube(grid, c, r) {
  if (isPointy(grid)) { const x = c - (r - (r & 1)) / 2; return { x, z: r, y: -x - r } }
  const z = r - (c - (c & 1)) / 2; return { x: c, z, y: -c - z }
}

/**
 * Distancia en celdas entre dos celdas.
 * Hex: distancia hexagonal exacta. Cuadrada: según grid.metric
 *  - 'chebyshev' (la diagonal cuenta 1), 'manhattan' (sin diagonales),
 *  - 'alternating' (diagonales alternan 1 y 2), 'euclidean' (redondeada hacia arriba).
 */
export function distance(grid, a, b) {
  if (grid.type === 'hex') {
    const p = toCube(grid, a.c, a.r), q = toCube(grid, b.c, b.r)
    return Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y), Math.abs(p.z - q.z))
  }
  const dx = Math.abs(a.c - b.c), dy = Math.abs(a.r - b.r)
  switch (grid.metric) {
    case 'manhattan': return dx + dy
    case 'alternating': return Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2)
    case 'euclidean': return Math.ceil(Math.hypot(dx, dy) - 1e-9)
    default: return Math.max(dx, dy)
  }
}

/** Celdas vecinas (adyacentes) dentro de la grilla. */
export function neighbors(grid, c, r) {
  return rawNeighbors(grid, c, r).filter(p => inBounds(grid, p.c, p.r))
}
function rawNeighbors(grid, c, r) {
  let d
  if (grid.type !== 'hex') d = grid.metric === 'manhattan' ? [[1, 0], [-1, 0], [0, 1], [0, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
  else if (isPointy(grid)) d = (r & 1) ? [[1, 0], [-1, 0], [0, -1], [1, -1], [0, 1], [1, 1]] : [[1, 0], [-1, 0], [-1, -1], [0, -1], [-1, 1], [0, 1]]
  else d = (c & 1) ? [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, 1], [1, 1]] : [[0, -1], [0, 1], [-1, -1], [1, -1], [-1, 0], [1, 0]]
  return d.map(([dc, dr]) => ({ c: c + dc, r: r + dr }))
}

/** Celdas a distancia <= radius de una celda (pincel). */
export function cellsInRadius(grid, c, r, radius) {
  const out = [], span = radius + 1
  for (let rr = r - span; rr <= r + span; rr++)
    for (let cc = c - span; cc <= c + span; cc++)
      if (inBounds(grid, cc, rr) && distance(grid, { c, r }, { c: cc, r: rr }) <= radius) out.push({ c: cc, r: rr })
  return out
}

/** Tamaño en píxeles del área cubierta por la grilla (sin contar el desfase). */
export function gridPixelSize(grid) {
  const s = grid.cellSize, { cols, rows } = grid
  if (grid.type !== 'hex') return { width: cols * s, height: rows * s }
  const R = hexR(grid)
  if (isPointy(grid)) return { width: cols * s + (rows > 1 ? s / 2 : 0), height: 2 * R + (rows - 1) * 1.5 * R }
  return { width: 2 * R + (cols - 1) * 1.5 * R, height: rows * s + (cols > 1 ? s / 2 : 0) }
}

/** Columnas y filas que entran en una imagen de width x height con el tamaño de celda y desfase actuales. */
export function fitGridToImage(grid, width, height) {
  const s = grid.cellSize, w = width - (grid.offsetX || 0), h = height - (grid.offsetY || 0)
  if (grid.type !== 'hex') return { cols: Math.max(1, Math.floor(w / s)), rows: Math.max(1, Math.floor(h / s)) }
  const R = hexR(grid)
  if (isPointy(grid)) return { cols: Math.max(1, Math.floor((w - s / 2) / s)), rows: Math.max(1, Math.floor((h - 2 * R) / (1.5 * R)) + 1) }
  return { cols: Math.max(1, Math.floor((w - 2 * R) / (1.5 * R)) + 1), rows: Math.max(1, Math.floor((h - s / 2) / s)) }
}

/**
 * Tamaño de celda para que entren exactamente `count` celdas a lo largo del ancho (axis 'x') o del alto ('y')
 * de una imagen, y cantidad de filas/columnas para cubrir el otro eje por completo (redondeo hacia arriba).
 * Devuelve { cellSize, cols, rows }; el desfase queda en 0.
 */
export function gridFromCount(grid, width, height, count, axis = 'x') {
  const n = Math.max(1, Math.round(count)), hex = grid.type === 'hex', pointy = grid.orientation !== 'flat'
  // Largo que ocupan k celdas sobre el eje, en unidades de cellSize (s). En hex: R = s / √3.
  const k = SQRT3
  const span = (cells, ax) => {
    if (!hex) return cells
    if ((ax === 'x') === pointy) return cells + 0.5 // eje "de lados planos": s por celda + media celda de corrimiento
    return (2 + 1.5 * (cells - 1)) / k                                               // eje "de vértices": 2R + 1,5R por celda extra
  }
  const along = axis === 'y' ? height : width, other = axis === 'y' ? width : height
  const cellSize = along / span(n, axis)
  const otherAxis = axis === 'y' ? 'x' : 'y'
  let m = 1
  while (span(m, otherAxis) * cellSize < other - 1e-6 && m < 10000) m++
  return axis === 'y' ? { cellSize, cols: m, rows: n } : { cellSize, cols: n, rows: m }
}

function fromCube(grid, x, z) {
  if (isPointy(grid)) return { c: x + (z - (z & 1)) / 2, r: z }
  return { c: x, r: z + (x - (x & 1)) / 2 }
}

/**
 * Celdas que atraviesa la línea entre los centros de a y b (incluye ambas puntas), en orden.
 * `nudge` desplaza levemente los extremos (±1e-6 en hex) para resolver la línea que pasa justo por un borde:
 * se usa para probar las dos variantes y ver si alguna queda libre (flanqueo, línea de visión).
 */
export function lineCells(grid, a, b, nudge = 0) {
  const n = distance(grid, a, b)
  if (n === 0) return [{ c: a.c, r: a.r }]
  const out = []
  if (grid.type === 'hex') {
    const p = toCube(grid, a.c, a.r), q = toCube(grid, b.c, b.r), e = nudge * 1e-6
    const px = p.x + e, pz = p.z + e, qx = q.x + e, qz = q.z + e
    for (let i = 0; i <= n; i++) {
      const t = i / n
      const k = cubeRound(px + (qx - px) * t, pz + (qz - pz) * t)
      out.push(fromCube(grid, k.q, k.r))
    }
  } else {
    const steps = Math.max(Math.abs(b.c - a.c), Math.abs(b.r - a.r)), e = nudge * 1e-6
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      out.push({ c: Math.round(a.c + (b.c - a.c) * t + e), r: Math.round(a.r + (b.r - a.r) * t + e) })
    }
  }
  return out.filter((p, i) => i === 0 || p.c !== out[i - 1].c || p.r !== out[i - 1].r)
}

/**
 * Celdas que ocupa una figura de SIZE `size` anclada en (c, r).
 * Convención de grilla hexagonal (Lancer p. 59, figura S1–S4, y los tokens oficiales):
 *  - SIZE ≤ 1: un hex. SIZE 2: tres hexes en triángulo (el ancla arriba, dos abajo).
 *  - Cada SIZE suma un anillo al de dos menos: SIZE 3 = 7 hexes, SIZE 4 = 12, SIZE 5 = 19…
 * En grilla cuadrada: un bloque de SIZE × SIZE con el ancla arriba a la izquierda.
 */
export function footprint(grid, c, r, size) {
  const s = Math.max(1, Math.ceil(Number(size) || 1))
  if (grid.type !== 'hex') {
    const out = []
    for (let dr = 0; dr < s; dr++) for (let dc = 0; dc < s; dc++) out.push({ c: c + dc, r: r + dr })
    return out
  }
  let cells
  if (s % 2 === 1) cells = [{ c, r }]
  else {
    // triángulo: el ancla y los dos vecinos más bajos que son adyacentes entre sí
    const me = cellCenter(grid, c, r)
    const ns = rawNeighbors(grid, c, r).map(n => ({ ...n, p: cellCenter(grid, n.c, n.r) }))
      .sort((a, b) => (b.p.y - a.p.y) || (a.p.x - b.p.x))
    const low = ns.filter(n => n.p.y > me.y + 1e-6)
    const first = low[0], second = low.find(n => n !== first && distance(grid, n, first) === 1) ?? ns[1]
    cells = [{ c, r }, { c: first.c, r: first.r }, { c: second.c, r: second.r }]
  }
  for (let k = s % 2 === 1 ? 1 : 2; k < s; k += 2) {
    const seen = new Map(cells.map(p => [cellKey(p.c, p.r), p]))
    for (const p of cells) for (const n of rawNeighbors(grid, p.c, p.r)) seen.set(cellKey(n.c, n.r), { c: n.c, r: n.r })
    cells = [...seen.values()]
  }
  return cells
}
