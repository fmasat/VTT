/**
 * Mesa de campaña (VTT Core, sin reglas): canal en tiempo real por campaña, chat con susurros y tiradas genéricas,
 * y journal con handouts que el GM puede mostrar a la mesa.
 * Permisos en el servidor: miembros de la campaña; susurros solo para quien manda y quien recibe;
 * el journal respeta la visibilidad de cada entrada (canReadJournal).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { getRandomValues } from 'node:crypto'
import { canReadJournal, rollExpression, type CampaignRole, type JournalEntry, type JournalVisibility, type Storage } from '@vtt/core'

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const MAX_IMAGE_BYTES = 12 * 1024 * 1024
const cryptoRng = () => { const a = new Uint32Array(1); getRandomValues(a); return a[0] / 4294967296 }

export function registerTable(app: FastifyInstance, deps: { storage: Storage; httpError: (code: number, msg: string) => Error; rng?: () => number }) {
  const { storage, httpError } = deps
  const rng = deps.rng ?? cryptoRng
  const streams = new Map<string, Set<{ reply: FastifyReply; userId: string; role: CampaignRole }>>()

  function member(req: FastifyRequest, campaignId: string) {
    const c = storage.campaigns.get(campaignId), role = c && storage.campaigns.role(c.id, req.user.id)
    if (!c || !role) throw httpError(404, 'Campaña no encontrada')
    return { campaign: c, role }
  }
  /** Manda un evento a cada conexión de la campaña; `payload` decide por espectador (null = no se lo manda). */
  function broadcast(campaignId: string, event: string, payload: (v: { userId: string; role: CampaignRole }) => unknown) {
    for (const s of streams.get(campaignId) ?? []) {
      const p = payload(s); if (p === null || p === undefined) continue
      try { s.reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(p)}\n\n`) } catch { /* cerrada */ }
    }
  }

  app.get('/api/campaigns/:id/stream', (req, reply) => {
    const { campaign, role } = member(req, (req.params as any).id)
    reply.hijack()
    reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
    reply.raw.write('event: hello\ndata: {}\n\n')
    const entry = { reply, userId: req.user.id, role }
    const set = streams.get(campaign.id) ?? new Set(); set.add(entry); streams.set(campaign.id, set)
    const ping = setInterval(() => { try { reply.raw.write(': ping\n\n') } catch { /* */ } }, 25000)
    req.raw.on('close', () => { clearInterval(ping); set.delete(entry); if (!set.size) streams.delete(campaign.id) })
  })
  app.addHook('onClose', async () => { for (const set of streams.values()) for (const s of set) { try { s.reply.raw.end() } catch { /* */ } } streams.clear() })

  // ------------------------------------------------------------ chat
  app.get('/api/campaigns/:id/chat', async (req) => {
    const { campaign } = member(req, (req.params as any).id)
    const q: any = req.query ?? {}
    return storage.chat.list(campaign.id, req.user.id, { afterSeq: Number(q.after) || 0, limit: Number(q.limit) || 200 })
  })

  app.post('/api/campaigns/:id/chat', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { campaign } = member(req, (req.params as any).id)
    const b: any = req.body ?? {}
    let text = String(b.text ?? '').trim()
    if (!text) throw httpError(400, 'Mensaje vacío')
    if (text.length > 2000) throw httpError(400, 'El mensaje es demasiado largo (máximo 2000 caracteres)')
    // destinatario: todos, el GM o un miembro; "/gm texto" es atajo de susurro al GM
    let to: string | null = b.to ? String(b.to) : null
    if (/^\/gm\s/i.test(text)) { to = 'gm'; text = text.replace(/^\/gm\s+/i, '') }
    const members = storage.campaigns.members(campaign.id)
    if (to === 'gm') to = members.find(m => m.role === 'gm')?.userId ?? null
    else if (to && !members.some(m => m.userId === to)) throw httpError(400, 'Ese destinatario no está en la campaña')
    if (to === req.user.id) to = null
    // tiradas: "/r 2d6+3 comentario" o "/roll …"
    const rm = /^\/(?:r|roll)\s+(\S+)(?:\s+(.*))?$/i.exec(text)
    let msg
    if (rm) {
      let roll
      try { roll = rollExpression(rm[1], rng) } catch (e: any) { throw httpError(400, e.message) }
      msg = storage.chat.add({ campaignId: campaign.id, userId: req.user.id, toUserId: to, kind: 'roll', text: (rm[2] ?? '').slice(0, 300), data: roll })
    } else msg = storage.chat.add({ campaignId: campaign.id, userId: req.user.id, toUserId: to, kind: 'chat', text })
    broadcast(campaign.id, 'chat', v => (!msg.toUserId || v.userId === msg.toUserId || v.userId === msg.userId ? msg : null))
    reply.status(201); return msg
  })

  // ------------------------------------------------------------ journal y handouts
  const summary = (e: JournalEntry) => ({ id: e.id, title: e.title, folder: e.folder, visibility: e.visibility, ownerId: e.ownerId, hasImage: !!e.image, links: e.links, updatedAt: e.updatedAt })
  function entry(req: FastifyRequest, write = false) {
    const e = storage.journal.get((req.params as any).id)
    const role = e && storage.campaigns.role(e.campaignId, req.user.id)
    if (!e || !role || !canReadJournal(e, req.user.id, role)) throw httpError(404, 'Entrada no encontrada')
    if (write && !(role === 'gm' && e.visibility !== 'owner') && e.ownerId !== req.user.id) throw httpError(403, 'Solo el GM o quien la escribió la edita')
    return { e, role }
  }
  const VIS: JournalVisibility[] = ['gm', 'all', 'owner']
  function clean(b: any, role: CampaignRole, campaignId: string) {
    const out: any = {}
    if (b.title !== undefined) { out.title = String(b.title).trim().slice(0, 160); if (!out.title) throw httpError(400, 'La entrada necesita un título') }
    if (b.body !== undefined) { out.body = String(b.body).slice(0, 100_000) }
    if (b.folder !== undefined) out.folder = String(b.folder).trim().slice(0, 80)
    if (b.visibility !== undefined) {
      if (!VIS.includes(b.visibility)) throw httpError(400, 'Visibilidad inválida')
      // los jugadores escriben notas propias (solo ellos) o para la mesa; "solo GM" es del GM
      if (role !== 'gm' && b.visibility === 'gm') throw httpError(403, 'Solo el GM crea entradas ocultas para los jugadores')
      out.visibility = b.visibility
    }
    if (b.links !== undefined) {
      const l: any = {}
      if (b.links?.mapId) { const m = storage.maps.get(String(b.links.mapId)); if (!m || m.campaignId !== campaignId) throw httpError(400, 'El mapa no es de esta campaña'); l.mapId = m.id }
      if (b.links?.encounterId) { const en = storage.encounters.getAny(String(b.links.encounterId)); if (!en || en.campaignId !== campaignId) throw httpError(400, 'El encuentro no es de esta campaña'); l.encounterId = en.id }
      out.links = l
    }
    return out
  }
  const notifyJournal = (e: JournalEntry, removed = false) => broadcast(e.campaignId, 'journal', v => (removed || canReadJournal(e, v.userId, v.role) ? { id: e.id, removed } : null))

  app.get('/api/campaigns/:id/journal', async (req) => {
    const { campaign, role } = member(req, (req.params as any).id)
    return storage.journal.listByCampaign(campaign.id).filter(e => canReadJournal(e, req.user.id, role)).map(summary)
  })
  app.post('/api/campaigns/:id/journal', async (req, reply) => {
    const { campaign, role } = member(req, (req.params as any).id)
    const b: any = req.body ?? {}
    const v = clean({ title: b.title ?? 'Sin título', body: b.body ?? '', folder: b.folder ?? '', visibility: b.visibility ?? (role === 'gm' ? 'gm' : 'owner'), links: b.links ?? {} }, role, campaign.id)
    const e = storage.journal.create({ campaignId: campaign.id, ownerId: req.user.id, image: null, ...v })
    notifyJournal(e); reply.status(201); return e
  })
  app.get('/api/journal/:id', async (req) => entry(req).e)
  app.put('/api/journal/:id', async (req) => {
    const { e, role } = entry(req, true)
    const n = storage.journal.update(e.id, clean(req.body ?? {}, role, e.campaignId))!
    notifyJournal(n); return n
  })
  app.delete('/api/journal/:id', async (req, reply) => {
    const { e } = entry(req, true)
    storage.journal.delete(e.id); storage.blobs.delete(`journal-${e.id}`)
    notifyJournal(e, true); reply.status(204).send()
  })
  // el parser de imágenes (application/octet → Buffer) lo registra maps.ts para toda la app
  app.put('/api/journal/:id/image', { bodyLimit: MAX_IMAGE_BYTES }, async (req) => {
    const { e } = entry(req, true)
    const mime = String(req.headers['content-type'] ?? '').split(';')[0]
    if (!IMAGE_TYPES.includes(mime) || !Buffer.isBuffer(req.body)) throw httpError(415, 'Subí una imagen PNG, JPG, WEBP o GIF')
    storage.blobs.put(`journal-${e.id}`, new Uint8Array(req.body as Buffer))
    const n = storage.journal.update(e.id, { image: { mime, updatedAt: new Date().toISOString() } })!
    notifyJournal(n); return n
  })
  app.delete('/api/journal/:id/image', async (req) => {
    const { e } = entry(req, true)
    storage.blobs.delete(`journal-${e.id}`)
    const n = storage.journal.update(e.id, { image: null })!
    notifyJournal(n); return n
  })
  app.get('/api/journal/:id/image', async (req, reply) => {
    const { e } = entry(req)
    const bytes = e.image && storage.blobs.get(`journal-${e.id}`)
    if (!e.image || !bytes) throw httpError(404, 'La entrada no tiene imagen')
    return reply.type(e.image.mime).header('Cache-Control', 'private, max-age=86400').header('X-Content-Type-Options', 'nosniff').send(Buffer.from(bytes))
  })
  /** Handout: el GM la muestra a la mesa (la vuelve visible para todos si hacía falta) y aparece en las pantallas. */
  app.post('/api/journal/:id/show', async (req) => {
    const { e, role } = entry(req)
    if (role !== 'gm') throw httpError(403, 'Solo el GM muestra handouts')
    const n = e.visibility === 'all' ? e : storage.journal.update(e.id, { visibility: 'all' })!
    const sys = storage.chat.add({ campaignId: e.campaignId, userId: req.user.id, toUserId: null, kind: 'system', text: `Handout: ${n.title}`, data: { journalId: n.id } })
    broadcast(e.campaignId, 'chat', () => sys)
    broadcast(e.campaignId, 'handout', () => ({ id: n.id, title: n.title, hasImage: !!n.image, by: req.user.displayName }))
    notifyJournal(n)
    return n
  })

  // ------------------------------------------------------------ macros del usuario (acciones guardadas, sin código)
  const MACRO_KINDS = ['roll', 'check', 'chat']
  const SKILLS = ['hull', 'agi', 'sys', 'eng']
  const macrosKey = (uid: string) => `user-macros-${uid}`
  app.get('/api/me/macros', async (req) => { const b = storage.blobs.get(macrosKey(req.user.id)); try { return b ? JSON.parse(Buffer.from(b).toString()) : [] } catch { return [] } })
  app.put('/api/me/macros', async (req) => {
    const list = (req.body as any)?.macros
    if (!Array.isArray(list) || list.length > 50) throw httpError(400, 'Hasta 50 macros')
    const clean = list.map((m: any, i: number) => {
      const kind = String(m?.kind ?? ''); if (!MACRO_KINDS.includes(kind)) throw httpError(400, `Macro ${i + 1}: tipo inválido`)
      const name = String(m?.name ?? '').trim().slice(0, 40); if (!name) throw httpError(400, `Macro ${i + 1}: falta el nombre`)
      const out: any = { id: String(m?.id ?? '').slice(0, 40) || `m${Date.now().toString(36)}${i}`, name, kind }
      if (kind === 'roll') { try { rollExpression(String(m.expr ?? ''), () => 0.5) } catch (e: any) { throw httpError(400, `Macro ${name}: ${e.message}`) } out.expr = String(m.expr).slice(0, 80) }
      if (kind === 'check') { if (!SKILLS.includes(m.skill)) throw httpError(400, `Macro ${name}: habilidad inválida`); out.skill = m.skill; out.target = Math.max(1, Math.min(40, Number(m.target) || 10)) }
      if (kind === 'chat') { out.text = String(m.text ?? '').slice(0, 500); if (!out.text) throw httpError(400, `Macro ${name}: falta el texto`) }
      return out
    })
    storage.blobs.put(macrosKey(req.user.id), new Uint8Array(Buffer.from(JSON.stringify(clean))))
    return clean
  })

  /** Avisa a un usuario que ya no está en la campaña y corta sus conexiones en vivo. */
  function dropMember(campaignId: string, userId: string) {
    for (const s of [...(streams.get(campaignId) ?? [])]) {
      if (s.userId !== userId) continue
      try { s.reply.raw.write('event: removed\ndata: {}\n\n'); s.reply.raw.end() } catch { /* cerrada */ }
    }
  }

  return { broadcast, dropMember }
}
