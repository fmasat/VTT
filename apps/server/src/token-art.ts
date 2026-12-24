/**
 * Arte propio de los jugadores para sus tokens (VTT Core: no conoce reglas).
 * Cada personaje puede subir una imagen por mecha (`mech:<mechId>`) y por desplegable/dron (`dep:<systemId>`).
 * Se guarda en el BlobStore; un índice por personaje dice qué hay y cuándo cambió (para invalidar caché).
 */
import type { FastifyInstance } from 'fastify'
import type { Storage } from '@vtt/core'
import { sniffImage } from './maps'

const SLOT = /^(mech|dep):[\w.-]{1,100}$/
export type ArtIndex = Record<string, { mime: string; updatedAt: string }>

export function artIndex(storage: Storage, pilotId: string): ArtIndex {
  const b = storage.blobs.get(`pilot-art-index-${pilotId}`)
  if (!b) return {}
  try { return JSON.parse(Buffer.from(b).toString('utf8')) } catch { return {} }
}

/** Borra las imágenes de un personaje eliminado. */
export function deleteArt(storage: Storage, pilotId: string) {
  for (const slot of Object.keys(artIndex(storage, pilotId))) storage.blobs.delete(`pilot-art-${pilotId}-${slot}`)
  storage.blobs.delete(`pilot-art-index-${pilotId}`)
}

export function registerTokenArt(app: FastifyInstance, deps: { storage: Storage; httpError: (code: number, msg: string) => Error }) {
  const { storage, httpError } = deps
  const saveIndex = (id: string, idx: ArtIndex) => storage.blobs.put(`pilot-art-index-${id}`, new Uint8Array(Buffer.from(JSON.stringify(idx))))
  const pilotFor = (req: any, write: boolean) => {
    const p = storage.pilots.getAny(req.params.id), me = req.user.id
    if (!p) throw httpError(404, 'Piloto no encontrado')
    const role = p.campaignId ? storage.campaigns.role(p.campaignId, me) : null
    if (p.ownerId === me || role === 'gm' || (!write && role)) return p
    throw httpError(404, 'Piloto no encontrado')
  }
  const slotOf = (req: any) => { const s = String(req.params.slot ?? ''); if (!SLOT.test(s)) throw httpError(400, 'Espacio de arte inválido'); return s }

  app.get('/api/pilots/:id/art', async (req) => artIndex(storage, pilotFor(req, false).id))
  app.put('/api/pilots/:id/art/:slot', async (req) => {
    const p = pilotFor(req, true), slot = slotOf(req), body = req.body
    if (!(body instanceof Uint8Array) || !body.length) throw httpError(415, 'Mandá la imagen (PNG, JPEG, WebP o GIF)')
    if (body.length > 4 * 1024 * 1024) throw httpError(413, 'La imagen es demasiado grande (máximo 4 MB)')
    const img = sniffImage(body); if (!img || !img.width) throw httpError(415, 'El archivo no es una imagen PNG, JPEG, WebP o GIF válida')
    if (img.width > 2048 || img.height > 2048) throw httpError(413, 'La imagen es demasiado grande (máximo 2048 px por lado)')
    storage.blobs.put(`pilot-art-${p.id}-${slot}`, body)
    const idx = artIndex(storage, p.id); idx[slot] = { mime: img.mime, updatedAt: new Date().toISOString() }; saveIndex(p.id, idx)
    return idx
  })
  app.delete('/api/pilots/:id/art/:slot', async (req) => {
    const p = pilotFor(req, true), slot = slotOf(req)
    storage.blobs.delete(`pilot-art-${p.id}-${slot}`)
    const idx = artIndex(storage, p.id); delete idx[slot]; saveIndex(p.id, idx)
    return idx
  })
  app.get('/api/pilots/:id/art/:slot', async (req, reply) => {
    const p = pilotFor(req, false), slot = slotOf(req), meta = artIndex(storage, p.id)[slot], bytes = meta && storage.blobs.get(`pilot-art-${p.id}-${slot}`)
    if (!meta || !bytes) throw httpError(404, 'Sin arte')
    return reply.type(meta.mime).header('Cache-Control', 'private, max-age=86400').header('X-Content-Type-Options', 'nosniff').send(Buffer.from(bytes))
  })
}
