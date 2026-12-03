/**
 * Mesa de campaña (VTT Core, sin reglas de ningún sistema): chat con susurros y tiradas genéricas,
 * y journal con handouts. En Supabase: tablas con RLS por campaña y Realtime para el chat.
 */

export type ChatKind = 'chat' | 'roll' | 'system'
export interface ChatMessage {
  id: string
  seq: number
  campaignId: string
  userId: string
  displayName: string
  /** null = para toda la mesa; si no, susurro a ese usuario (lo ven solo el que lo manda y el que lo recibe). */
  toUserId: string | null
  toName?: string | null
  kind: ChatKind
  text: string
  /** Detalle de la tirada (kind = 'roll'). */
  data?: any
  createdAt: string
}
export interface ChatRepository {
  add(m: { campaignId: string; userId: string; toUserId: string | null; kind: ChatKind; text: string; data?: any }): ChatMessage
  /** Mensajes que puede ver `viewerId`, en orden, después de `afterSeq` (los últimos `limit`). */
  list(campaignId: string, viewerId: string, opts?: { afterSeq?: number; limit?: number }): ChatMessage[]
}

/** Quién puede leer una entrada del journal. */
export type JournalVisibility = 'gm' | 'all' | 'owner'
export interface JournalEntry {
  id: string
  campaignId: string
  ownerId: string
  title: string
  body: string
  folder: string
  visibility: JournalVisibility
  /** Imagen (handout): metadatos; los bytes van al BlobStore con la clave `journal-<id>`. */
  image: { mime: string; width?: number; height?: number; updatedAt: string } | null
  /** Vínculos a otros documentos de la campaña. */
  links: { mapId?: string | null; encounterId?: string | null }
  createdAt: string
  updatedAt: string
}
export interface JournalRepository {
  create(input: Omit<JournalEntry, 'id' | 'createdAt' | 'updatedAt'>): JournalEntry
  get(id: string): JournalEntry | undefined
  listByCampaign(campaignId: string): JournalEntry[]
  update(id: string, patch: Partial<Pick<JournalEntry, 'title' | 'body' | 'folder' | 'visibility' | 'image' | 'links'>>): JournalEntry | undefined
  delete(id: string): boolean
}

/** ¿Puede este usuario leer la entrada? El GM lee todo salvo las notas privadas de los jugadores. */
export function canReadJournal(e: JournalEntry, userId: string, role: 'gm' | 'player') {
  if (e.ownerId === userId) return true
  if (e.visibility === 'all') return true
  if (e.visibility === 'gm') return role === 'gm'
  return false
}

// ---------------------------------------------------------------- tiradas genéricas
export interface DiceTerm { kind: 'dice'; count: number; sides: number; keep?: { highest: boolean; n: number }; rolls: number[]; kept: number[]; sign: 1 | -1 }
export interface FlatTerm { kind: 'flat'; value: number; sign: 1 | -1 }
export interface RollResult { expr: string; terms: (DiceTerm | FlatTerm)[]; total: number }

/**
 * Tiradas genéricas del chat (no dependen de ningún sistema): `2d6+3`, `d20-1`, `4d6kh3`, `2d20kl1+5`, `3d6+1d4+2`.
 * Hasta 100 dados por tirada y caras entre 2 y 1000.
 */
export function rollExpression(input: string, rng: () => number): RollResult {
  if (/[\dd]\s+[\dd]/i.test(String(input ?? ''))) throw new Error(`Falta + o - en "${input}"`)
  const expr = String(input ?? '').toLowerCase().replace(/\s+/g, '')
  if (!expr || expr.length > 80) throw new Error('Tirada vacía o demasiado larga')
  const re = /([+-]?)(?:(\d*)d(\d+)(?:(kh|kl)(\d+))?|(\d+))/gy
  const terms: (DiceTerm | FlatTerm)[] = []
  let total = 0, dice = 0, m: RegExpExecArray | null, pos = 0
  while (pos < expr.length) {
    re.lastIndex = pos
    m = re.exec(expr)
    if (!m || m.index !== pos || !m[0]) throw new Error(`No entiendo la tirada "${input}". Ejemplos: 2d6+3, d20, 4d6kh3`)
    if (pos > 0 && !m[1]) throw new Error(`Falta + o - en "${input}"`)
    pos = re.lastIndex
    const sign: 1 | -1 = m[1] === '-' ? -1 : 1
    if (m[3] !== undefined) {
      const count = m[2] ? Number(m[2]) : 1, sides = Number(m[3])
      if (count < 1 || sides < 2 || sides > 1000) throw new Error('Dados inválidos (caras entre 2 y 1000)')
      dice += count; if (dice > 100) throw new Error('Máximo 100 dados por tirada')
      const rolls = Array.from({ length: count }, () => 1 + Math.floor(rng() * sides))
      let kept = rolls
      let keep: DiceTerm['keep']
      if (m[4]) {
        const n = Math.min(count, Math.max(1, Number(m[5])))
        keep = { highest: m[4] === 'kh', n }
        kept = [...rolls].sort((a, b) => (keep!.highest ? b - a : a - b)).slice(0, n)
      }
      const sum = kept.reduce((a, b) => a + b, 0)
      total += sign * sum
      terms.push({ kind: 'dice', count, sides, ...(keep ? { keep } : {}), rolls, kept, sign })
    } else {
      const value = Number(m[6]); if (value > 100000) throw new Error('Número demasiado grande')
      total += sign * value; terms.push({ kind: 'flat', value, sign })
    }
  }
  if (!terms.length) throw new Error('Tirada vacía')
  return { expr, terms, total }
}
