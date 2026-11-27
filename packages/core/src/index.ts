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
  /** Campaña a la que pertenece el documento (null = documento suelto, previo a las campañas). */
  campaignId: string | null
  /** Pregenerado del GM: 'available' (se puede tomar) o 'claimed' (ya lo tomó un jugador). null = personaje normal. */
  pregenState: 'available' | 'claimed' | null
  name: string
  data: any
  createdAt: string
  updatedAt: string
  version: number
}

export interface EncounterRepository {
  create(input: { rulesetId: string; ownerId: string; name: string; data: any; campaignId?: string | null; pregenState?: 'available' | null }): EncounterRecord
  /** Lectura sin filtro de dueño (los permisos los verifica quien llama). */
  getAny(id: string): EncounterRecord | undefined
  /** Asigna a una campaña un documento suelto del dueño. false si no es suyo o ya tiene campaña. */
  assignCampaign(id: string, ownerId: string, campaignId: string): boolean
  /** Cambia el estado de pregenerado solo si está en `from` (atómico). */
  setPregenState(id: string, from: 'available' | 'claimed' | null, to: 'available' | 'claimed' | null): boolean
  update(id: string, ownerId: string, patch: { name?: string; data?: any }): EncounterRecord | undefined
  get(id: string, ownerId: string): EncounterRecord | undefined
  /** campaignId: undefined = todos; null = solo sueltos; string = solo de esa campaña. */
  list(ownerId: string, rulesetId?: string, campaignId?: string | null): EncounterRecord[]
  /** Todos los documentos de una campaña, de cualquier dueño (para la vista del GM). */
  listByCampaign(campaignId: string): EncounterRecord[]
  delete(id: string, ownerId: string): boolean
  /** Reasigna documentos de un dueño a otro (migración del usuario 'local' al primer usuario registrado). */
  reassignOwner(fromOwnerId: string, toOwnerId: string): number
}


/** Personajes (pilotos) guardados: mismo contrato que los encuentros. */
export type PilotRecord = EncounterRecord
export type PilotRepository = EncounterRepository

export interface Storage {
  content: ContentRepository
  encounters: EncounterRepository
  pilots: PilotRepository
  users: UserRepository
  sessions: SessionRepository
  campaigns: CampaignRepository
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

// ---- Usuarios, sesiones y campañas (independientes de cualquier Ruleset)

export interface User { id: string; username: string; displayName: string; createdAt: string }
export interface UserRepository {
  create(input: { username: string; displayName: string; passwordHash: string }): User
  /** Búsqueda sin distinguir mayúsculas. Devuelve también el hash para verificar la contraseña. */
  findByUsername(username: string): (User & { passwordHash: string }) | undefined
  get(id: string): User | undefined
  count(): number
}

export interface SessionRepository {
  /** Se guarda el hash del token, nunca el token. */
  create(input: { tokenHash: string; userId: string; expiresAt: string }): void
  find(tokenHash: string): { userId: string; expiresAt: string } | undefined
  delete(tokenHash: string): void
  purgeExpired(now: string): number
}

export type CampaignRole = 'gm' | 'player'
export interface Campaign { id: string; name: string; rulesetId: string; ownerId: string; joinCode: string; createdAt: string }
export interface CampaignMember { userId: string; username: string; displayName: string; role: CampaignRole; joinedAt: string }
export interface CampaignRepository {
  create(input: { name: string; rulesetId: string; ownerId: string; joinCode: string }): Campaign
  get(id: string): Campaign | undefined
  findByCode(joinCode: string): Campaign | undefined
  setJoinCode(id: string, joinCode: string): void
  addMember(campaignId: string, userId: string, role: CampaignRole): void
  role(campaignId: string, userId: string): CampaignRole | undefined
  listForUser(userId: string): (Campaign & { role: CampaignRole })[]
  members(campaignId: string): CampaignMember[]
}

export * from './auth'
