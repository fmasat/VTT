/**
 * Fichas de lectura y exportación a PDF.
 * - En combate: clic derecho en un token → "Ver ficha" (permiso por canViewSheet del Ruleset, validado acá).
 * - Character Manager: ficha del propio piloto (o de un jugador de la campaña, para el GM) y su PDF.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Storage } from '@vtt/core'
import { canViewSheet, mechSheet, npcSheet, pilotSheet, type LancerCatalog, type PcCatalog } from '@vtt/lancer'
import { renderPcPdf } from './sheet-pdf'

export function registerSheets(app: FastifyInstance, deps: { storage: Storage; catalog: LancerCatalog; pc: PcCatalog; httpError: (code: number, msg: string) => Error; translate?: <T>(uid: string | undefined, v: T) => T }) {
  const { storage, catalog, pc, httpError } = deps
  const translate = deps.translate ?? (<T>(_u: string | undefined, v: T) => v)
  const tagDef = (id: string) => pc.tag(id)

  /** Ficha de PJ (piloto + mecha). `live`: el mecha en combate; `pilotLive`: el piloto a pie en combate. */
  function pcSheet(pilotId: string, mechId: string | undefined, live: any = null, pilotLive: any = null) {
    const rec = storage.pilots.getAny(pilotId); if (!rec) throw httpError(404, 'Piloto no encontrado')
    const data = rec.data
    const mech = data.mechs?.find((m: any) => m.id === mechId) ?? data.mechs?.find((m: any) => m.id === data.activeMechId) ?? data.mechs?.[0]
    const pilot = pilotSheet(data, pc)
    if (pilotLive) pilot.currentHp = pilotLive.hp
    return { rec, pilot, mech: mech ? mechSheet(data, mech, pc, live) : null, mechs: (data.mechs ?? []).map((m: any) => ({ id: m.id, name: m.name, frame: pc.frame(m.frameId)?.name ?? m.frameId, active: m.id === mech?.id })) }
  }

  function combatSheet(req: FastifyRequest) {
    const { id, cid } = req.params as any
    const combat = storage.combats.get(id)
    const role = combat && storage.campaigns.role(combat.campaignId, req.user.id)
    if (!combat || !role) throw httpError(404, 'Combate no encontrado')
    const c = combat.state.combatants.find((x: any) => x.id === cid)
    if (!c) throw httpError(404, 'Combatiente no encontrado')
    if (!canViewSheet(c, { role, userId: req.user.id })) throw httpError(403, 'Ficha no disponible: el NPC tiene que estar escaneado (SCAN) o marcado por el GM')
    return { combat, c, role }
  }

  app.get('/api/combats/:id/sheet/:cid', async (req) => {
    const { combat, c } = combatSheet(req)
    if ((c.kind === 'pc' || c.kind === 'pilot') && c.ref?.pilotId) {
      const mechC = c.kind === 'pc' ? c : combat.state.combatants.find((x: any) => x.id === c.linkId)
      const pilotC = c.kind === 'pilot' ? c : combat.state.combatants.find((x: any) => x.id === c.linkId)
      const s = pcSheet(c.ref.pilotId, mechC?.ref?.mechId, mechC ?? null, pilotC ?? null)
      return { type: 'pc', tab: c.kind === 'pilot' ? 'pilot' : 'mech', pilot: s.pilot, mech: s.mech, pdf: `/api/combats/${combat.id}/sheet/${c.id}/pdf` }
    }
    return { type: 'npc', npc: npcSheet(c, catalog, tagDef) }
  })

  app.get('/api/combats/:id/sheet/:cid/pdf', async (req, reply) => {
    const { combat, c } = combatSheet(req)
    if (!(c.kind === 'pc' || c.kind === 'pilot') || !c.ref?.pilotId) throw httpError(400, 'Solo se exportan a PDF las fichas de PJ')
    const mechC = c.kind === 'pc' ? c : combat.state.combatants.find((x: any) => x.id === c.linkId)
    const s = pcSheet(c.ref.pilotId, mechC?.ref?.mechId, mechC ?? null)
    return sendPdf(reply, translate(req.user.id, s), (req.query as any).part)
  })

  /** Dueño del piloto, o cualquier miembro de su campaña (lectura). */
  function readablePilot(req: FastifyRequest) {
    const rec = storage.pilots.getAny((req.params as any).id), me = req.user.id
    if (!rec || (rec.ownerId !== me && !(rec.campaignId && storage.campaigns.role(rec.campaignId, me)))) throw httpError(404, 'Piloto no encontrado')
    return rec
  }
  app.get('/api/pilots/:id/sheet', async (req) => {
    const rec = readablePilot(req), s = pcSheet(rec.id, (req.query as any).mech)
    return { type: 'pc', tab: 'pilot', pilot: s.pilot, mech: s.mech, mechs: s.mechs, pdf: `/api/pilots/${rec.id}/sheet.pdf` }
  })
  app.get('/api/pilots/:id/sheet.pdf', async (req, reply) => {
    const rec = readablePilot(req), q = req.query as any
    return sendPdf(reply, translate(req.user.id, pcSheet(rec.id, q.mech)), q.part)
  })

  async function sendPdf(reply: any, s: ReturnType<typeof pcSheet>, part?: string) {
    const parts = { pilot: part !== 'mech', mech: part !== 'pilot' }
    const bytes = await renderPcPdf(s.pilot, s.mech, parts)
    const base = `${s.pilot.callsign || s.pilot.name || 'piloto'}${parts.mech && s.mech ? '_' + (s.mech.name || s.mech.frame) : ''}`.replace(/[^\w.-]+/g, '_')
    return reply.type('application/pdf').header('Content-Disposition', `attachment; filename="${base}.pdf"`).header('Cache-Control', 'no-store').send(bytes)
  }
}
