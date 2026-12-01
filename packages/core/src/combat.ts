/**
 * Combat Manager — puertos del VTT Core. El Core guarda y sincroniza combates, pero no conoce reglas:
 * el estado (`state`) lo define y lo modifica cada Ruleset a través de `CombatRules`.
 */

export type CombatStatus = 'setup' | 'active' | 'ended'

export interface CombatRecord {
  id: string
  campaignId: string
  ownerId: string
  rulesetId: string
  name: string
  status: CombatStatus
  encounterId: string | null
  mapId: string | null
  /** Estado completo del combate (propiedad del Ruleset). */
  state: any
  version: number
  createdAt: string
  updatedAt: string
}

export interface CombatRepository {
  create(input: { campaignId: string; ownerId: string; rulesetId: string; name: string; encounterId: string | null; mapId: string | null; state: any; status?: CombatStatus }): CombatRecord
  get(id: string): CombatRecord | undefined
  listByCampaign(campaignId: string): CombatRecord[]
  /** Guarda solo si `expectedVersion` coincide; si no, 'conflict'. Guarda además una instantánea del estado anterior (para deshacer). */
  update(id: string, expectedVersion: number, patch: { name?: string; status?: CombatStatus; state?: any }, opts?: { snapshot?: boolean }): CombatRecord | 'conflict' | undefined
  /** Última instantánea anterior a la versión actual (se consume al deshacer). */
  popSnapshot(id: string): { version: number; state: any; status: CombatStatus } | undefined
  delete(id: string): boolean
}

/** Quién mira o actúa: el GM controla todo; un jugador, solo lo que controla. */
export interface CombatViewer { userId: string; role: 'gm' | 'player' }

/** Contexto que el servidor pasa al motor: dados (inyectables para tests), mapa y hora. */
export interface CombatContext {
  viewer: CombatViewer
  rng: () => number
  map: any | null
  now: string
}

export interface CombatResult { state: any; events: any[] }

/** Reglas de combate que implementa cada Ruleset (opcional). */
export interface CombatRules {
  apply(state: any, action: any, ctx: CombatContext): CombatResult
  /** Vista filtrada para un espectador (el GM ve todo). */
  view(state: any, viewer: CombatViewer): any
  /** Consulta sin cambios (alcance de movimiento, línea de visión, previsualización de un ataque). */
  query?(state: any, query: any, ctx: CombatContext): any
  status(state: any): CombatStatus
}

/** Generador de números aleatorios determinista (mulberry32) para tests y repeticiones. */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
