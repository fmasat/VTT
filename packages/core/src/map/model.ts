/**
 * Map Engine — modelo de datos (VTT Core). No conoce reglas de ningún sistema:
 * las marcas de terreno y los tipos de zona los aporta cada Ruleset con un MapProfile.
 */
import { cellKey, inBounds, parseKey, type GridGeometry } from './geometry.js'

export type GridType = 'square' | 'hex'
export type HexOrientation = 'pointy' | 'flat'
export type SquareMetric = 'chebyshev' | 'manhattan' | 'alternating' | 'euclidean'

export interface MapGrid extends GridGeometry {
  type: GridType
  orientation: HexOrientation
  metric: SquareMetric
  cellSize: number
  offsetX: number
  offsetY: number
  cols: number
  rows: number
  color: string
  opacity: number
  /** Cuánto representa una celda (p. ej. 10 ft). Solo para mostrar. */
  scale: { value: number; unit: string }
}

export type LayerId = 'background' | 'terrain' | 'zones' | 'notes'
export const LAYER_IDS: LayerId[] = ['background', 'terrain', 'zones', 'notes']
export interface MapLayer { visible: boolean; gmOnly: boolean }

/**
 * Marcas, altura del suelo (se camina) y estructura sólida (muro/edificio: no se pisa, tiene altura propia).
 * Si una estructura se destruye en juego, se borra del hex.
 */
export interface TerrainCell { marks: string[]; elevation?: number; structure?: number }
export interface MapZone { id: string; type: string; label: string; color: string; gmOnly: boolean; cells: string[] }
export interface MapNote { id: string; cell: string; text: string; gmOnly: boolean }
export interface MapBackground { width: number; height: number; mime: string; updatedAt: string }

export interface MapData {
  grid: MapGrid
  layers: Record<LayerId, MapLayer>
  background: MapBackground | null
  /** Marcas por celda: clave "c,r". */
  terrain: Record<string, TerrainCell>
  zones: MapZone[]
  notes: MapNote[]
  /** Encuentro de la misma campaña asociado al mapa. */
  encounterId: string | null
}

/** Marca de terreno o tipo de zona definida por un Ruleset. `source` conserva la referencia documental. */
export interface MapMarkDef { id: string; name: string; short: string; color: string; description: string; source?: string }
export interface MapProfile {
  rulesetId: string
  marks: MapMarkDef[]
  zoneTypes: MapMarkDef[]
  elevation: { enabled: boolean; min: number; max: number; unit: string; source?: string }
  /** Estructura sólida con altura (1..max). De su altura el Rules Engine deriva bloqueo, cobertura y línea de visión. */
  structure?: { enabled: boolean; max: number; name: string; short: string; color: string; description: string; source?: string; stats?: string; statsSource?: string }
  grid: {
    allowed: GridType[]
    defaults: Partial<Pick<MapGrid, 'type' | 'orientation' | 'metric' | 'cellSize' | 'cols' | 'rows' | 'scale'>>
    /** Medida de diagonales en grilla cuadrada: si el sistema no la define, queda como decisión de diseño. */
    metricNote?: string
    recommendedMaxSide?: { cells: number; source?: string }
    /** false: el ruleset mide solo en casillas (sin equivalencia en pies/metros); la escala queda fija en la de `defaults`. */
    showScale?: boolean
    source?: string
  }
  notes?: string[]
}

/** Perfil genérico (sin ruleset): etiquetas mínimas, sin significado de reglas. */
export const GENERIC_MAP_PROFILE: MapProfile = {
  rulesetId: 'generic',
  marks: [
    { id: 'blocked', name: 'Bloqueado', short: 'B', color: '#1f2933', description: 'No se puede atravesar.' },
    { id: 'difficult', name: 'Terreno difícil', short: 'D', color: '#b7791f', description: 'Terreno que entorpece el movimiento.' },
    { id: 'cover', name: 'Cobertura', short: 'C', color: '#2f855a', description: 'Ofrece protección.' }
  ],
  zoneTypes: [{ id: 'zone', name: 'Zona', short: 'Z', color: '#3182ce', description: 'Zona genérica.' }],
  elevation: { enabled: true, min: -10, max: 10, unit: 'nivel' },
  structure: { enabled: true, max: 20, name: 'Estructura sólida', short: 'E', color: '#4a5568', description: 'Muro, edificio u objeto sólido con altura propia.' },
  grid: { allowed: ['square', 'hex'], defaults: { type: 'square', cellSize: 50, cols: 20, rows: 15, scale: { value: 1, unit: 'casilla' } } }
}

export class MapValidationError extends Error { statusCode = 400 }
const fail = (msg: string): never => { throw new MapValidationError(msg) }

export const MAP_LIMITS = { maxSide: 200, minCellSize: 4, maxCellSize: 300, maxZones: 200, maxNotes: 500, maxNoteLength: 2000, maxLabel: 60 }

const COLOR = /^#[0-9a-fA-F]{6}$/
const color = (v: unknown, def: string) => (typeof v === 'string' && COLOR.test(v) ? v.toLowerCase() : def)
const num = (v: unknown, def: number, min: number, max: number, int = false) => {
  const n = Number(v); if (v === undefined || v === null || v === '' || !Number.isFinite(n)) return def
  const x = int ? Math.round(n) : n
  return Math.min(max, Math.max(min, x))
}
const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
const id = (v: unknown, i: number, prefix: string) => (typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : `${prefix}${i + 1}`)

export function defaultMapData(profile: MapProfile = GENERIC_MAP_PROFILE, grid: Partial<MapGrid> = {}): MapData {
  return normalizeMapData({ grid: { ...profile.grid.defaults, ...grid } }, profile)
}

/**
 * Normaliza y valida un MapData contra un perfil. Reglas:
 * - Tipos o marcas desconocidas para el perfil → error 400 (no se guardan datos que el ruleset no define).
 * - Celdas fuera de la grilla (p. ej. al achicarla) se descartan.
 */
export function normalizeMapData(input: any, profile: MapProfile = GENERIC_MAP_PROFILE): MapData {
  const g = input?.grid ?? {}, d = profile.grid.defaults
  const type: GridType = g.type ?? d.type ?? profile.grid.allowed[0]
  if (!profile.grid.allowed.includes(type)) fail(`Tipo de grilla no permitido por el ruleset: ${type}`)
  const grid: MapGrid = {
    type,
    orientation: (g.orientation ?? d.orientation) === 'flat' ? 'flat' : 'pointy',
    metric: (['chebyshev', 'manhattan', 'alternating', 'euclidean'] as const).includes(g.metric) ? g.metric : (d.metric ?? 'chebyshev'),
    cellSize: num(g.cellSize, d.cellSize ?? 50, MAP_LIMITS.minCellSize, MAP_LIMITS.maxCellSize),
    offsetX: num(g.offsetX, 0, -MAP_LIMITS.maxCellSize, MAP_LIMITS.maxCellSize),
    offsetY: num(g.offsetY, 0, -MAP_LIMITS.maxCellSize, MAP_LIMITS.maxCellSize),
    cols: num(g.cols, d.cols ?? 20, 1, MAP_LIMITS.maxSide, true),
    rows: num(g.rows, d.rows ?? 15, 1, MAP_LIMITS.maxSide, true),
    color: color(g.color, '#000000'),
    opacity: num(g.opacity, 0.35, 0, 1),
    scale: profile.grid.showScale === false
      ? { value: d.scale?.value ?? 1, unit: d.scale?.unit ?? 'casilla' }
      : { value: num(g.scale?.value, d.scale?.value ?? 1, 0.01, 100000), unit: str(g.scale?.unit ?? d.scale?.unit ?? 'casilla', 20) || 'casilla' }
  }

  const layers = {} as Record<LayerId, MapLayer>
  for (const l of LAYER_IDS) layers[l] = { visible: input?.layers?.[l]?.visible !== false, gmOnly: !!input?.layers?.[l]?.gmOnly }

  const b = input?.background
  const background: MapBackground | null = b && Number(b.width) > 0 && Number(b.height) > 0
    ? { width: Math.round(Number(b.width)), height: Math.round(Number(b.height)), mime: str(b.mime, 40), updatedAt: str(b.updatedAt, 40) } : null

  const markIds = new Set(profile.marks.map(m => m.id)), zoneIds = new Set(profile.zoneTypes.map(z => z.id))
  const cellOk = (key: string) => { const p = parseKey(key); return p && inBounds(grid, p.c, p.r) ? cellKey(p.c, p.r) : null }

  const terrain: Record<string, TerrainCell> = {}
  for (const [k, v] of Object.entries(input?.terrain ?? {})) {
    const key = cellOk(k); if (!key) continue
    const t: any = v ?? {}
    const marks = [...new Set<string>((Array.isArray(t.marks) ? t.marks : []).map(String))]
    for (const m of marks) if (!markIds.has(m)) fail(`Marca de terreno desconocida para el ruleset: ${m}`)
    const cell: TerrainCell = { marks }
    if (t.elevation !== undefined && t.elevation !== null && t.elevation !== '') {
      if (!profile.elevation.enabled) fail('El ruleset no usa altura')
      const e = num(t.elevation, 0, profile.elevation.min, profile.elevation.max)
      if (e !== 0) cell.elevation = e
    }
    if (t.structure !== undefined && t.structure !== null && t.structure !== '' && Number(t.structure) !== 0) {
      if (!profile.structure?.enabled) fail('El ruleset no usa estructuras sólidas')
      cell.structure = num(t.structure, 1, 1, profile.structure!.max, true)
    }
    if (cell.marks.length || cell.elevation !== undefined || cell.structure !== undefined) terrain[key] = cell
  }

  const zonesIn: any[] = Array.isArray(input?.zones) ? input.zones : []
  if (zonesIn.length > MAP_LIMITS.maxZones) fail(`Máximo ${MAP_LIMITS.maxZones} zonas`)
  const zones: MapZone[] = zonesIn.map((z, i) => {
    const t = String(z?.type ?? ''); if (!zoneIds.has(t)) fail(`Tipo de zona desconocido para el ruleset: ${t}`)
    const def = profile.zoneTypes.find(x => x.id === t)!
    const cells = [...new Set<string>((Array.isArray(z?.cells) ? z.cells : []).map((k: any) => cellOk(String(k))).filter(Boolean) as string[])]
    return { id: id(z?.id, i, 'z'), type: t, label: str(z?.label, MAP_LIMITS.maxLabel) || def.short, color: color(z?.color, def.color), gmOnly: !!z?.gmOnly, cells }
  }).filter(z => z.cells.length)

  const notesIn: any[] = Array.isArray(input?.notes) ? input.notes : []
  if (notesIn.length > MAP_LIMITS.maxNotes) fail(`Máximo ${MAP_LIMITS.maxNotes} notas`)
  const notes: MapNote[] = notesIn.map((n, i) => ({ id: id(n?.id, i, 'n'), cell: cellOk(String(n?.cell ?? '')) ?? '', text: str(n?.text, MAP_LIMITS.maxNoteLength), gmOnly: n?.gmOnly !== false }))
    .filter(n => n.cell && n.text)

  uniqueIds(zones, 'z'); uniqueIds(notes, 'n')
  return { grid, layers, background, terrain, zones, notes, encounterId: typeof input?.encounterId === 'string' && input.encounterId ? input.encounterId : null }
}

function uniqueIds(list: { id: string }[], prefix: string) {
  const seen = new Set<string>()
  list.forEach((x, i) => { let v = x.id; for (let n = i + 1; seen.has(v); n++) v = `${prefix}${n}`; x.id = v; seen.add(v) })
}

/** Lo que ve un jugador: sin capas ni elementos marcados "solo GM" y sin el encuentro asociado. */
export function playerView(data: MapData): MapData {
  const hidden = (l: LayerId) => data.layers[l].gmOnly
  return {
    ...data,
    background: hidden('background') ? null : data.background,
    terrain: hidden('terrain') ? {} : data.terrain,
    zones: hidden('zones') ? [] : data.zones.filter(z => !z.gmOnly),
    notes: hidden('notes') ? [] : data.notes.filter(n => !n.gmOnly),
    encounterId: null
  }
}
