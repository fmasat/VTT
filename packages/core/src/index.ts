/**
 * VTT Core: independiente de cualquier sistema de rol y de la infraestructura.
 * Define los PUERTOS (interfaces) que implementan los adaptadores (SQLite hoy, Supabase mañana).
 */

export interface ContentRecord {
  rulesetId: string
  kind: string // 'npc_class' | 'npc_feature' | 'npc_template' | 'sitrep' | 'environment' | ...
  id: string
  name: string
  source: string // carpeta/fuente del dato (p. ej. core_rulebook)
  data: any
}

export interface ContentRepository {
  upsertMany(records: ContentRecord[]): void
  list(rulesetId: string, kind: string): ContentRecord[]
  get(rulesetId: string, kind: string, id: string): ContentRecord | undefined
  count(rulesetId: string): number
  clear(rulesetId: string): void
}

export interface EncounterRecord {
  id: string
  rulesetId: string
  ownerId: string
  name: string
  data: any
  createdAt: string
  updatedAt: string
  version: number
}

export interface EncounterRepository {
  create(input: { rulesetId: string; ownerId: string; name: string; data: any }): EncounterRecord
  update(id: string, ownerId: string, patch: { name?: string; data?: any }): EncounterRecord | undefined
  get(id: string, ownerId: string): EncounterRecord | undefined
  list(ownerId: string, rulesetId?: string): EncounterRecord[]
  delete(id: string, ownerId: string): boolean
}

/** Puerto de autenticación: hoy un usuario local; mañana Supabase Auth. */
export interface AuthProvider {
  currentUser(headers: Record<string, string | string[] | undefined>): { id: string; role: 'gm' | 'player' }
}

/** Personajes (pilotos) guardados: mismo contrato que los encuentros. */
export type PilotRecord = EncounterRecord
export type PilotRepository = EncounterRepository

export interface Storage {
  content: ContentRepository
  encounters: EncounterRepository
  pilots: PilotRepository
  close(): void
}

/** Contrato que implementa cada Ruleset. El Core no conoce reglas concretas. */
export interface Ruleset {
  id: string
  name: string
  evaluate(encounter: any, ctx?: any): any
  exportEncounter(encounter: any, ctx?: any): any
  /** Personajes (opcional por Ruleset): validación de reglas y exportación. */
  validateCharacter?(character: any): any
  exportCharacter?(id: string, character: any, ctx?: any): any
}

export class LocalAuth implements AuthProvider {
  currentUser(_headers?: Record<string, string | string[] | undefined>) { return { id: 'local', role: 'gm' as const } }
}
