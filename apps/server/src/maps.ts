/**
 * Map Engine — API. Permisos en el servidor:
 * - GM de la campaña: crea, edita, borra, sube fondo, ve todo.
 * - Jugador: solo mapas visibles, y sin lo marcado "solo GM" (playerView).
 * El perfil de marcas/zonas lo aporta cada Ruleset; el Core no conoce reglas.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { readFileSync } from 'node:fs'
import { GENERIC_MAP_PROFILE, MapValidationError, defaultMapData, normalizeMapData, playerView, type MapProfile, type MapRecord, type Storage } from '@vtt/core'
import { LANCER_MAP_PROFILE } from '@vtt/lancer'

export const MAP_PROFILES: Record<string, MapProfile> = { lancer: LANCER_MAP_PROFILE }
export const mapProfile = (rulesetId: string) => MAP_PROFILES[rulesetId] ?? GENERIC_MAP_PROFILE

const MAX_IMAGE_BYTES = 20 * 1024 * 1024
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const GEOMETRY_JS = new URL('../../../packages/core/src/map/geometry.js', import.meta.url)
const PATCH_JS = new URL('../../../packages/core/src/sync/patch.js', import.meta.url)

/** Tipo y dimensiones reales leídos de la cabecera (no se confía en el content-type del cliente). */
export function sniffImage(b: Uint8Array): { mime: string; width: number; height: number } | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), ascii = (o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n))
  if (b.length > 24 && dv.getUint32(0) === 0x89504e47 && ascii(12, 4) === 'IHDR') return { mime: 'image/png', width: dv.getUint32(16), height: dv.getUint32(20) }
  if (b.length > 10 && /^GIF8[79]a$/.test(ascii(0, 6))) return { mime: 'image/gif', width: dv.getUint16(6, true), height: dv.getUint16(8, true) }
  if (b.length > 30 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    const kind = ascii(12, 4)
    if (kind === 'VP8X') return { mime: 'image/webp', width: 1 + (b[24] | b[25] << 8 | b[26] << 16), height: 1 + (b[27] | b[28] << 8 | b[29] << 16) }
    if (kind === 'VP8L') { const bits = dv.getUint32(21, true); return { mime: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 } }
    if (kind === 'VP8 ') return { mime: 'image/webp', width: dv.getUint16(26, true) & 0x3fff, height: dv.getUint16(28, true) & 0x3fff }
    return null
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let o = 2
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) { o++; continue }
      const m = b[o + 1]
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { o += m === 0xff ? 1 : 2; continue }
      const len = dv.getUint16(o + 2)
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { mime: 'image/jpeg', height: dv.getUint16(o + 5), width: dv.getUint16(o + 7) }
      o += 2 + len
    }
  }
  return null
}

export function registerMaps(app: FastifyInstance, deps: { storage: Storage; httpError: (code: number, msg: string) => Error }) {
  const { storage, httpError } = deps

  app.addContentTypeParser(IMAGE_TYPES, { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => done(null, body))
  app.get('/lib/patch.js', async (_req, reply) => reply.type('text/javascript; charset=utf-8').header('Cache-Control', 'no-cache').send(readFileSync(PATCH_JS, 'utf8')))
  app.get('/lib/map-geometry.js', async (_req, reply) => reply.type('text/javascript; charset=utf-8').header('Cache-Control', 'no-cache').send(readFileSync(GEOMETRY_JS, 'utf8')))
  app.get('/api/rulesets/:id/map-profile', async (req) => mapProfile((req.params as any).id))

  const validate = <T>(fn: () => T): T => {
    try { return fn() } catch (e) { if (e instanceof MapValidationError) throw httpError(400, e.message); throw e }
  }

  /** Campaña + rol del usuario (404 si no es miembro). */
  function member(req: FastifyRequest, campaignId: string) {
    const c = storage.campaigns.get(campaignId), role = c && storage.campaigns.role(c.id, req.user.id)
    if (!c || !role) throw httpError(404, 'Campaña no encontrada')
    return { campaign: c, role }
  }
  /** Mapa con permisos. Un jugador no distingue "no existe" de "no visible" (404 en ambos casos). */
  function load(req: FastifyRequest, need: 'gm' | 'view') {
    const map = storage.maps.get((req.params as any).id)
    const ctx = map && storage.campaigns.role(map.campaignId, req.user.id)
    if (!map || !ctx || (ctx === 'player' && !map.visibleToPlayers)) throw httpError(404, 'Mapa no encontrado')
    if (need === 'gm' && ctx !== 'gm') throw httpError(403, 'Solo el GM de la campaña puede editar mapas')
    const campaign = storage.campaigns.get(map.campaignId)!
    return { map, role: ctx, campaign, profile: mapProfile(campaign.rulesetId) }
  }

  const encounterName = (id: string | null) => (id ? storage.encounters.getAny(id)?.name ?? null : null)
  const summary = (m: MapRecord, gm: boolean) => ({
    id: m.id, name: m.name, visibleToPlayers: m.visibleToPlayers, version: m.version, updatedAt: m.updatedAt,
    grid: { type: m.data.grid.type, cols: m.data.grid.cols, rows: m.data.grid.rows }, hasBackground: !!m.data.background,
    ...(gm ? { encounter: m.data.encounterId ? { id: m.data.encounterId, name: encounterName(m.data.encounterId) } : null } : {})
  })
  const full = (m: MapRecord, role: 'gm' | 'player', profile: MapProfile) => ({
    map: role === 'gm' ? { ...m, encounterName: encounterName(m.data.encounterId) } : { ...m, data: playerView(m.data) },
    role, profile
  })

  app.get('/api/campaigns/:id/maps', async (req) => {
    const { campaign, role } = member(req, (req.params as any).id)
    return storage.maps.listByCampaign(campaign.id).filter(m => role === 'gm' || m.visibleToPlayers).map(m => summary(m, role === 'gm'))
  })
  app.post('/api/campaigns/:id/maps', async (req, reply) => {
    const { campaign, role } = member(req, (req.params as any).id)
    if (role !== 'gm') throw httpError(403, 'Solo el GM de la campaña puede crear mapas')
    const b: any = req.body ?? {}
    const name = String(b.name ?? '').trim().slice(0, 80) || 'Mapa sin nombre'
    const data = validate(() => defaultMapData(mapProfile(campaign.rulesetId), b.grid ?? {}))
    const m = storage.maps.create({ campaignId: campaign.id, ownerId: req.user.id, name, data })
    reply.status(201); return summary(m, true)
  })

  app.get('/api/maps/:id', async (req) => { const { map, role, profile } = load(req, 'view'); return full(map, role, profile) })

  app.put('/api/maps/:id', async (req) => {
    const { map, profile } = load(req, 'gm')
    const b: any = req.body ?? {}
    const version = Number(b.version)
    if (!Number.isInteger(version)) throw httpError(400, 'Falta la versión del mapa')
    let data
    if (b.data !== undefined) {
      data = validate(() => normalizeMapData(b.data, profile))
      data.background = map.data.background // el fondo solo cambia con su propia ruta
      if (data.encounterId) {
        const e = storage.encounters.getAny(data.encounterId)
        if (!e && data.encounterId === map.data.encounterId) data.encounterId = null // el encuentro se eliminó: el mapa queda sin él
        else if (!e || e.campaignId !== map.campaignId) throw httpError(400, 'El encuentro no pertenece a esta campaña')
      }
    }
    const name = b.name !== undefined ? String(b.name).trim().slice(0, 80) || map.name : undefined
    const r = storage.maps.update(map.id, version, { name, data, visibleToPlayers: b.visibleToPlayers !== undefined ? !!b.visibleToPlayers : undefined })
    if (r === 'conflict') throw httpError(409, 'El mapa cambió mientras lo editabas (otra pestaña o GM). Recargalo para ver la última versión.')
    return full(r!, 'gm', profile)
  })

  app.delete('/api/maps/:id', async (req, reply) => {
    const { map } = load(req, 'gm')
    storage.maps.delete(map.id); storage.blobs.delete(blobKey(map.id))
    reply.status(204).send()
  })

  const blobKey = (mapId: string) => `map-${mapId}`

  app.put('/api/maps/:id/background', async (req) => {
    const { map, profile } = load(req, 'gm')
    const body = req.body
    if (!(body instanceof Uint8Array) || !body.length) throw httpError(415, 'Mandá la imagen (PNG, JPEG, WebP o GIF) como cuerpo de la petición')
    const img = sniffImage(body)
    if (!img || !img.width || !img.height) throw httpError(415, 'El archivo no es una imagen PNG, JPEG, WebP o GIF válida')
    if (img.width > 16384 || img.height > 16384) throw httpError(413, 'La imagen es demasiado grande (máximo 16384 px por lado)')
    storage.blobs.put(blobKey(map.id), body)
    const data = { ...map.data, background: { width: img.width, height: img.height, mime: img.mime, updatedAt: new Date().toISOString() } }
    const r = storage.maps.update(map.id, map.version, { data })
    if (r === 'conflict' || !r) throw httpError(409, 'El mapa cambió mientras se subía la imagen. Probá de nuevo.')
    return full(r, 'gm', profile)
  })
  app.delete('/api/maps/:id/background', async (req) => {
    const { map, profile } = load(req, 'gm')
    storage.blobs.delete(blobKey(map.id))
    const r = storage.maps.update(map.id, map.version, { data: { ...map.data, background: null } })
    if (r === 'conflict' || !r) throw httpError(409, 'El mapa cambió. Probá de nuevo.')
    return full(r, 'gm', profile)
  })
  app.get('/api/maps/:id/background', async (req, reply) => {
    const { map, role } = load(req, 'view')
    const bg = (role === 'gm' ? map.data : playerView(map.data)).background
    const bytes = bg && storage.blobs.get(blobKey(map.id))
    if (!bg || !bytes) throw httpError(404, 'El mapa no tiene imagen de fondo')
    return reply.type(bg.mime).header('Cache-Control', 'private, max-age=86400').header('X-Content-Type-Options', 'nosniff').send(Buffer.from(bytes))
  })
}
