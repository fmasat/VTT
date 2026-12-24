/**
 * Exportar e importar una campaña completa (VTT Core: no conoce reglas).
 * Un archivo JSON con la campaña, sus personajes, encuentros, mapas (con la imagen de fondo) y combates.
 * Al importar se crea una campaña nueva cuyo GM es quien importa; todos los ids se regeneran.
 * El Ruleset aporta solo la revisión de contenido (`check`) para avisar qué no existe en este servidor.
 */
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { generateJoinCode, normalizeMapData, type Storage } from '@vtt/core'
import { mapProfile } from './maps'
import { artIndex } from './token-art'
import { validateCampaignBundle } from '@vtt/schemas'

export const BUNDLE_FORMAT = 'vtt-campaign'
export const BUNDLE_VERSION = 1

export interface TransferChecks {
  /** Problemas de un personaje con el contenido de este servidor (licencias, frames inexistentes…). */
  pilot?: (rulesetId: string, data: any) => string[]
  /** Problemas de un encuentro (clases o templates inexistentes…). */
  encounter?: (rulesetId: string, data: any) => string[]
  /** Normaliza los datos antes de guardarlos (mismo criterio que al crear desde la API). Lanza un error si son inválidos. */
  normalizePilot?: (rulesetId: string, data: any) => any
  normalizeEncounter?: (rulesetId: string, data: any) => any
}

type PilotRole = 'gm' | 'player' | 'pregen' | 'claimed'

/** Reemplaza en profundidad cualquier string que sea exactamente un id viejo. */
export function remapIds<T>(value: T, ids: Map<string, string>): T {
  if (typeof value === 'string') return (ids.get(value) ?? value) as any
  if (Array.isArray(value)) return value.map(v => remapIds(v, ids)) as any
  if (value && typeof value === 'object') {
    const out: any = {}
    for (const [k, v] of Object.entries(value)) out[ids.get(k) ?? k] = remapIds(v, ids)
    return out
  }
  return value
}

export function registerTransfer(app: FastifyInstance, deps: { storage: Storage; httpError: (code: number, msg: string) => Error; checks?: TransferChecks }) {
  const { storage, httpError, checks = {} } = deps
  const blobKey = (mapId: string) => `map-${mapId}`

  app.get('/api/campaigns/:id/export', async (req, reply) => {
    const id = (req.params as any).id, q: any = req.query ?? {}
    const c = storage.campaigns.get(id)
    if (!c || storage.campaigns.role(id, req.user.id) !== 'gm') throw httpError(404, 'Campaña no encontrada (solo el GM exporta)')
    const names = new Map(storage.campaigns.members(id).map(m => [m.userId, m.displayName]))
    const pilots = storage.pilots.listByCampaign(id).map(p => ({
      id: p.id, name: p.name, data: p.data,
      role: (p.pregenState === 'available' ? 'pregen' : p.pregenState === 'claimed' ? 'claimed' : p.ownerId === c.ownerId ? 'gm' : 'player') as PilotRole,
      player: names.get(p.ownerId) ?? null,
      // arte propio de tokens (mechas y desplegables)
      art: Object.fromEntries(Object.entries(artIndex(storage, p.id)).map(([slot, meta]) => { const b = storage.blobs.get(`pilot-art-${p.id}-${slot}`); return [slot, b ? { mime: meta.mime, base64: Buffer.from(b).toString('base64') } : null] }).filter(([, v]) => v))
    }))
    const encounters = storage.encounters.listByCampaign(id).map(e => ({ id: e.id, name: e.name, data: e.data }))
    const maps = storage.maps.listByCampaign(id).map(m => {
      const bytes = q.backgrounds !== '0' && m.data.background ? storage.blobs.get(blobKey(m.id)) : undefined
      return { id: m.id, name: m.name, visibleToPlayers: m.visibleToPlayers, data: bytes ? m.data : { ...m.data, background: null }, ...(bytes ? { backgroundBase64: Buffer.from(bytes).toString('base64') } : {}) }
    })
    const combats = q.combats === '0' ? [] : storage.combats.listByCampaign(id).map(x => ({ id: x.id, name: x.name, encounterId: x.encounterId, mapId: x.mapId, status: x.status, state: x.state }))
    // journal: todo menos las notas privadas de los jugadores
    const journal = storage.journal.listByCampaign(id).filter(e => e.visibility !== 'owner' || e.ownerId === c.ownerId).map(e => {
      const bytes = e.image ? storage.blobs.get(`journal-${e.id}`) : undefined
      return { id: e.id, title: e.title, body: e.body, folder: e.folder, visibility: e.visibility, links: e.links, image: bytes && e.image ? { mime: e.image.mime, base64: Buffer.from(bytes).toString('base64') } : null }
    })
    const users = [...names].map(([uid, name]) => ({ id: uid, name, role: uid === c.ownerId ? 'gm' : 'player' }))
    reply.header('Content-Disposition', `attachment; filename="${c.name.replace(/[^\w.-]+/g, '_')}.vtt-campaign.json"`)
    return { format: BUNDLE_FORMAT, version: BUNDLE_VERSION, exportedAt: new Date().toISOString(), campaign: { name: c.name, rulesetId: c.rulesetId }, users, pilots, encounters, maps, combats, journal }
  })

  /** Revisa el archivo sin guardar nada: qué trae y qué problemas tiene en este servidor. */
  function inspect(b: any) {
    if (!b || b.format !== BUNDLE_FORMAT) throw httpError(400, 'No es un archivo de campaña del VTT')
    if (Number(b.version) > BUNDLE_VERSION) throw httpError(400, `El archivo es de una versión más nueva (${b.version})`)
    const shape = validateCampaignBundle(b)
    if (!shape.valid) throw httpError(400, `El archivo de campaña está dañado o mal formado: ${shape.errors.slice(0, 5).join('; ')}`)
    const dup = (k: string) => { const seen = new Set<string>(); for (const x of b[k] ?? []) { if (seen.has(x.id)) return x.id; seen.add(x.id) } return null }
    for (const k of ['pilots', 'encounters', 'maps', 'combats']) { const d = dup(k); if (d) throw httpError(400, `El archivo de campaña repite el id ${d} en ${k}`) }
    // Normalización previa: si algún documento es inválido se rechaza todo antes de crear nada
    for (const e of b.encounters ?? []) try { if (checks.normalizeEncounter) e.data = checks.normalizeEncounter(String(b.campaign.rulesetId), e.data) } catch (err: any) { throw httpError(400, `Encuentro ${e.name ?? e.id}: ${err.message}`) }
    for (const p of b.pilots ?? []) try { if (checks.normalizePilot) p.data = checks.normalizePilot(String(b.campaign.rulesetId), p.data) } catch (err: any) { throw httpError(400, `Personaje ${p.name ?? p.id}: ${err.message}`) }
    const rulesetId = String(b.campaign?.rulesetId ?? '')
    if (!rulesetId) throw httpError(400, 'Al archivo le falta el sistema de juego')
    const warnings: string[] = []
    const arr = (k: string) => (Array.isArray(b[k]) ? b[k] : [])
    for (const p of arr('pilots')) for (const w of checks.pilot?.(rulesetId, p.data) ?? []) warnings.push(`Personaje ${p.name}: ${w}`)
    for (const e of arr('encounters')) for (const w of checks.encounter?.(rulesetId, e.data) ?? []) warnings.push(`Encuentro ${e.name}: ${w}`)
    const mapIds = new Set(arr('maps').map((m: any) => m.id)), encIds = new Set(arr('encounters').map((e: any) => e.id))
    for (const x of arr('combats')) {
      if (x.mapId && !mapIds.has(x.mapId)) warnings.push(`Combate ${x.name}: su mapa no está en el archivo`)
      if (x.encounterId && !encIds.has(x.encounterId)) warnings.push(`Combate ${x.name}: su encuentro no está en el archivo`)
    }
    const count = (k: string) => arr(k).length
    const roles: Record<string, number> = {}
    for (const p of arr('pilots')) roles[p.role ?? 'player'] = (roles[p.role ?? 'player'] ?? 0) + 1
    return { name: String(b.campaign?.name ?? 'Campaña importada').slice(0, 80), rulesetId, counts: { pilots: count('pilots'), encounters: count('encounters'), maps: count('maps'), combats: count('combats'), journal: count('journal') }, pilotRoles: roles, warnings }
  }

  app.post('/api/campaigns/import', { bodyLimit: 80 * 1024 * 1024, config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const body: any = req.body ?? {}, b = body.bundle ?? body, q: any = req.query ?? {}
    const info = inspect(b)
    if (q.dryRun === '1' || body.dryRun) return info
    // Personajes de jugadores: los maneja el GM que importa, o quedan como pregenerados para que los tomen los jugadores
    const playerPilots: 'gm' | 'pregen' = body.playerPilots === 'gm' ? 'gm' : 'pregen'
    const includeCombats = body.includeCombats !== false
    const me = req.user.id
    let code = generateJoinCode(); for (let i = 0; i < 20 && storage.campaigns.findByCode(code); i++) code = generateJoinCode()
    const c = storage.campaigns.create({ name: body.name ? String(body.name).slice(0, 80) : info.name, rulesetId: info.rulesetId, ownerId: me, joinCode: code })
    const ids = new Map<string, string>()
    for (const u of b.users ?? []) ids.set(u.id, me)                     // todo lo que controlaba alguien pasa al GM que importa
    // 1) ids nuevos para todo, así las referencias cruzadas se pueden reescribir antes de guardar
    const fresh = (k: string) => { for (const x of b[k] ?? []) ids.set(x.id, `__new_${randomUUID()}`) }
    fresh('pilots'); fresh('encounters'); fresh('maps')
    const created = { pilots: 0, encounters: 0, maps: 0, combats: 0, journal: 0 }
    const realId = new Map<string, string>()   // id provisional → id que asignó el repositorio
    for (const e of b.encounters ?? []) {
      const rec = storage.encounters.create({ rulesetId: info.rulesetId, ownerId: me, name: String(e.name ?? 'Encuentro'), data: e.data, campaignId: c.id })
      realId.set(ids.get(e.id)!, rec.id); created.encounters++
    }
    for (const p of b.pilots ?? []) {
      const role: PilotRole = p.role ?? 'player'
      const pregenState = role === 'pregen' || (role === 'player' && playerPilots === 'pregen') ? 'available' : role === 'claimed' ? 'claimed' : null
      const rec = storage.pilots.create({ rulesetId: info.rulesetId, ownerId: me, name: String(p.name ?? 'Piloto'), data: p.data, campaignId: c.id, pregenState: pregenState as any })
      if (pregenState === 'claimed') storage.pilots.setPregenState(rec.id, null, 'claimed')
      realId.set(ids.get(p.id)!, rec.id); created.pilots++
    }
    for (const m of b.maps ?? []) {
      const rec = storage.maps.create({ campaignId: c.id, ownerId: me, name: String(m.name ?? 'Mapa'), data: normalizeMapData({ ...m.data, encounterId: null }, mapProfile(info.rulesetId)) })
      realId.set(ids.get(m.id)!, rec.id); created.maps++
    }
    // 2) reescribir referencias (mapa → encuentro, combate → personajes/encuentro/mapa) con los ids definitivos
    const final = new Map<string, string>()
    for (const [old, tmp] of ids) final.set(old, realId.get(tmp) ?? tmp)
    for (const m of b.maps ?? []) {
      const id = final.get(m.id)!, rec = storage.maps.get(id)!
      const data: any = normalizeMapData(remapIds(m.data, final), mapProfile(info.rulesetId))
      if (m.data.background) data.background = m.data.background
      if (m.backgroundBase64 && data.background) storage.blobs.put(blobKey(id), new Uint8Array(Buffer.from(m.backgroundBase64, 'base64')))
      else data.background = null
      storage.maps.update(id, rec.version, { data, visibleToPlayers: !!m.visibleToPlayers })
    }
    for (const e of b.encounters ?? []) { const id = final.get(e.id)!; storage.encounters.update(id, me, { data: remapIds(e.data, final) }) }
    for (const p of b.pilots ?? []) {
      const id = final.get(p.id)!; storage.pilots.update(id, me, { data: remapIds(p.data, final) })
      const idx: Record<string, { mime: string; updatedAt: string }> = {}
      for (const [slot, a] of Object.entries<any>(p.art ?? {})) {
        if (!/^(mech|dep):[\w.-]{1,100}$/.test(slot) || !a?.base64 || !/^image\/(png|jpeg|webp|gif)$/.test(a.mime)) continue
        storage.blobs.put(`pilot-art-${id}-${slot}`, new Uint8Array(Buffer.from(a.base64, 'base64'))); idx[slot] = { mime: a.mime, updatedAt: new Date().toISOString() }
      }
      if (Object.keys(idx).length) storage.blobs.put(`pilot-art-index-${id}`, new Uint8Array(Buffer.from(JSON.stringify(idx))))
    }
    if (includeCombats) for (const x of b.combats ?? []) {
      for (const k of x.state?.combatants ?? []) delete k.shared // el control cedido era para los jugadores de la mesa original
      storage.combats.create({ campaignId: c.id, ownerId: me, rulesetId: info.rulesetId, name: String(x.name ?? 'Combate'), encounterId: x.encounterId ? final.get(x.encounterId) ?? null : null, mapId: x.mapId ? final.get(x.mapId) ?? null : null, state: remapIds(x.state, final), status: x.status })
      created.combats++
    }
    for (const j of b.journal ?? []) {
      const vis = ['gm', 'all', 'owner'].includes(j.visibility) ? j.visibility : 'gm'
      const links = remapIds(j.links ?? {}, final)
      const rec = storage.journal.create({ campaignId: c.id, ownerId: me, title: String(j.title ?? 'Entrada').slice(0, 160), body: String(j.body ?? '').slice(0, 100_000), folder: String(j.folder ?? '').slice(0, 80), visibility: vis, image: null,
        links: { ...(links.mapId && storage.maps.get(links.mapId) ? { mapId: links.mapId } : {}), ...(links.encounterId && storage.encounters.getAny(links.encounterId) ? { encounterId: links.encounterId } : {}) } })
      if (j.image?.base64 && /^image\/(png|jpeg|webp|gif)$/.test(j.image.mime)) { storage.blobs.put(`journal-${rec.id}`, new Uint8Array(Buffer.from(j.image.base64, 'base64'))); storage.journal.update(rec.id, { image: { mime: j.image.mime, updatedAt: new Date().toISOString() } }) }
      created.journal++
    }
    reply.status(201)
    return { campaign: { id: c.id, name: c.name, rulesetId: c.rulesetId, joinCode: c.joinCode }, created, warnings: info.warnings }
  })
}
