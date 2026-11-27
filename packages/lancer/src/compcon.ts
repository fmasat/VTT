/**
 * Utilidades de compatibilidad con COMP/CON (v3).
 * Verificado contra el código fuente de COMP/CON 3.0.10 (massif-press/compcon, commit f925a74):
 * - El id de un content pack es base64(SHA-1("autor/nombre")) — io/ContentPackParser.ts getPackID.
 * - Los ítems de un LCP llevan `brew` en sus datos; los del Core no (se tratan como "Lancer Core Book").
 */
import { createHash } from 'node:crypto'

export interface BrewInfo { LcpId: string; LcpName: string; LcpVersion: string; Website: string; Status: 'MISSING'; V3: boolean }

export const compconPackId = (author: string, name: string) => createHash('sha1').update(`${author}/${name}`).digest('base64')

/** BrewInfo a partir del manifiesto de un LCP. Devuelve null para el Core (incluido en COMP/CON) o si no hay LCP. */
export function brewFromManifest(m: any): BrewInfo | null {
  if (!m?.name || !m?.author) return null
  if (/^LANCER Core$/i.test(m.name)) return null
  return { LcpId: compconPackId(m.author, m.name), LcpName: m.name, LcpVersion: String(m.version ?? ''), Website: m.website ?? '', Status: 'MISSING', V3: false }
}
