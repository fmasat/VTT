/**
 * Combat Manager — API. El Core guarda y sincroniza; las reglas las aplica el Ruleset (CombatRules) en el servidor.
 * Permisos:
 * - GM de la campaña: crea, borra, deshace y puede actuar por cualquier combatiente.
 * - Jugador: ve el combate filtrado y actúa solo con lo que controla (su mecha), validado por el motor.
 * Tiempo real: Server-Sent Events (/stream) avisan la versión nueva; el cliente vuelve a pedir su vista.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { getRandomValues } from 'node:crypto'
import { jsonPatch, mapGeometry, playerView, type CombatRecord, type CombatViewer, type Ruleset, type Storage } from '@vtt/core'
import { buildNpcCombatants, buildPcCombatant, buildPilotCombatant, manualRng, mechCondition, newCombatState, newObjective, Tactical, type LancerCatalog, type PcCatalog, type Tier } from '@vtt/lancer'
import { artIndex } from './token-art'
import { mapProfile } from './maps'

/** Dados del servidor: crypto (no Math.random). */
export const cryptoRng = () => { const a = new Uint32Array(1); getRandomValues(a); return a[0] / 4294967296 }

export function registerCombat(app: FastifyInstance, deps: { storage: Storage; ruleset: Ruleset; catalog: LancerCatalog; pc: PcCatalog; httpError: (code: number, msg: string) => Error; rng?: () => number; translate?: <T>(uid: string | undefined, v: T) => T }) {
  const { storage, ruleset, catalog, pc, httpError } = deps
  const translate = deps.translate ?? (<T>(_u: string | undefined, v: T) => v)
  const rules = ruleset.combat!
  const rng = deps.rng ?? cryptoRng
  const streams = new Map<string, Set<FastifyReply>>()

  const viewers = new WeakMap<FastifyReply, CombatViewer>()
  /**
   * Marcas de objetivo compartidas (efímeras: no son estado del combate ni pasan por el motor).
   * Por combate y por usuario: a quién marcó para el turno `seq`. Los clientes ignoran las de otro turno.
   */
  const marks = new Map<string, Map<string, { userId: string; name: string; seq: number; ids: string[] }>>()
  const marksFor = (combat: CombatRecord, viewer: CombatViewer) => {
    const list = [...(marks.get(combat.id)?.values() ?? [])]
    if (viewer.role === 'gm') return list
    const visible = new Set((rules.view(combat.state, viewer) as any).combatants?.map((c: any) => c.id) ?? [])
    return list.map(m => ({ ...m, ids: m.ids.filter(id => visible.has(id)) })).filter(m => m.ids.length)
  }
  const pushMarks = (combat: CombatRecord) => {
    for (const r of streams.get(combat.id) ?? []) { const v = viewers.get(r); if (!v) continue; try { r.raw.write(`event: marks\ndata: ${JSON.stringify(marksFor(combat, v))}\n\n`) } catch { /* cerrada */ } }
  }

  /**
   * Sincronización incremental: a cada conexión se le manda solo lo que cambió de SU vista (filtrada por permisos y niebla)
   * respecto de la última que recibió. Si el cliente no tiene esa base (`base` distinta de su versión), pide la vista entera.
   */
  const lastSent = new WeakMap<FastifyReply, { version: number; view: any }>()
  const pushState = (rec: CombatRecord) => {
    const mapVersion = mapOf(rec)?.version ?? null
    for (const r of streams.get(rec.id) ?? []) {
      const v = viewers.get(r); if (!v) continue
      const view = translate(v.userId, rules.view(rec.state, v)), last = lastSent.get(r)
      lastSent.set(r, { version: rec.version, view })
      try {
        if (!last) r.raw.write(`event: update\ndata: ${JSON.stringify({ version: rec.version })}\n\n`)
        else r.raw.write(`event: patch\ndata: ${JSON.stringify({ version: rec.version, base: last.version, mapVersion, ops: jsonPatch.diff(last.view, view) })}\n\n`)
      } catch { /* conexión cerrada */ }
    }
  }
  const notify = (id: string, version: number) => {
    for (const r of streams.get(id) ?? []) { try { r.raw.write(`event: update\ndata: ${JSON.stringify({ version })}\n\n`) } catch { /* conexión cerrada */ } }
  }

  function member(req: FastifyRequest, campaignId: string) {
    const c = storage.campaigns.get(campaignId), role = c && storage.campaigns.role(c.id, req.user.id)
    if (!c || !role) throw httpError(404, 'Campaña no encontrada')
    return { campaign: c, role }
  }
  function load(req: FastifyRequest) {
    const combat = storage.combats.get((req.params as any).id)
    const role = combat && storage.campaigns.role(combat.campaignId, req.user.id)
    if (!combat || !role) throw httpError(404, 'Combate no encontrado')
    if (combat.rulesetId !== ruleset.id) throw httpError(400, `Ruleset sin Combat Manager: ${combat.rulesetId}`)
    return { combat, role, viewer: { userId: req.user.id, role } as CombatViewer }
  }
  const mapOf = (combat: CombatRecord) => (combat.mapId ? storage.maps.get(combat.mapId) ?? null : null)
  const ctxFor = (combat: CombatRecord, viewer: CombatViewer) => ({ viewer, rng, map: mapOf(combat)?.data ?? null, now: new Date().toISOString() })

  const summary = (c: CombatRecord) => ({
    id: c.id, name: c.name, status: c.status, version: c.version, updatedAt: c.updatedAt, round: c.state.round,
    combatants: c.state.combatants.length, encounter: c.encounterId ? storage.encounters.getAny(c.encounterId)?.name ?? null : null, mapId: c.mapId, map: c.mapId ? storage.maps.get(c.mapId)?.name ?? null : null
  })
  const full = (c: CombatRecord, viewer: CombatViewer) => {
    const m = mapOf(c), gm = viewer.role === 'gm'
    const campaign = storage.campaigns.get(c.campaignId)!
    return {
      combat: { id: c.id, name: c.name, status: c.status, version: c.version, campaignId: c.campaignId, encounterId: c.encounterId, mapId: c.mapId, updatedAt: c.updatedAt },
      role: viewer.role, me: viewer.userId,
      campaign: { id: campaign.id, name: campaign.name, voiceUrl: campaign.voiceUrl ?? null },
      view: rules.view(c.state, viewer),
      map: m ? { id: m.id, name: m.name, version: m.version, data: gm ? m.data : playerView(m.data) } : null,
      profile: mapProfile(c.rulesetId),
      members: storage.campaigns.members(c.campaignId).map(x => ({ userId: x.userId, displayName: x.displayName, role: x.role })),
      // arte propio de los jugadores (mechas y desplegables) por personaje
      marks: marksFor(c, viewer),
      tokenArt: Object.fromEntries([...new Set(c.state.combatants.map((x: any) => x.ref?.pilotId).filter(Boolean))].map((id: any) => [id, artIndex(storage, id)]))
    }
  }

  /** Personajes jugadores de la campaña (sin pregenerados del GM). */
  const campaignPilots = (campaignId: string) => storage.pilots.listByCampaign(campaignId).filter(p => !p.pregenState)

  /** Coloca a cada bando en su zona de despliegue (ADZ para jugadores y aliados, EDZ para hostiles; p. 266), respetando la huella por SIZE. */
  function autoPlace(state: any, map: any) {
    if (!map) return
    const t = new Tactical(map, state)
    const zoneCells = (type: string) => (map.zones ?? []).filter((z: any) => z.type === type).flatMap((z: any) => z.cells)
    for (const [side, type] of [['player', 'adz'], ['hostile', 'edz']] as const) {
      const cells: string[] = zoneCells(type)
      for (const c of state.combatants.filter((x: any) => x.side === side && x.deployed && !x.cell && x.kind !== 'pilot')) {
        const k = cells.find(k2 => t.fits(c, k2) && t.footprintAt(k2, c.stats.size).every(x => cells.includes(x))) ?? cells.find(k2 => t.fits(c, k2))
        if (k) c.cell = k
      }
    }
  }
  /** Mecha + piloto vinculados (el piloto empieza montado, fuera del mapa). */
  function pcPair(p: any) {
    const mech = buildPcCombatant(p.id, p.data, pc, p.ownerId)
    const pilot = buildPilotCombatant(p.id, p.data, pc, p.ownerId, mech.id)
    mech.linkId = pilot.id
    return [mech, pilot]
  }
  /** Al terminar el combate, el estado de cada mecha y piloto queda guardado en su ficha (p. 82: lo borra una FULL REPAIR). */
  function saveConditions(rec: CombatRecord) {
    for (const c of rec.state.combatants) {
      if (c.kind !== 'pc' || !c.ref?.pilotId) continue
      const p = storage.pilots.getAny(c.ref.pilotId)
      if (!p || p.campaignId !== rec.campaignId) continue // el personaje ya no está en la campaña: no se le toca la ficha
      const pilot = rec.state.combatants.find((x: any) => x.id === c.linkId)
      const data = { ...p.data, mechs: p.data.mechs.map((m: any) => (m.id === c.ref.mechId ? { ...m, condition: mechCondition(c, rec.id) } : m)) }
      if (pilot) data.pilotCondition = { hp: pilot.statuses.includes('destroyed') ? 0 : pilot.hp, downAndOut: pilot.statuses.includes('down_and_out'), updatedAt: new Date().toISOString() }
      storage.pilots.update(p.id, p.ownerId, { data })
    }
  }

  app.get('/api/campaigns/:id/combats', async (req) => {
    const { campaign } = member(req, (req.params as any).id)
    return storage.combats.listByCampaign(campaign.id).map(summary)
  })

  app.get('/api/campaigns/:id/combat-options', async (req) => {
    const { campaign, role } = member(req, (req.params as any).id)
    if (role !== 'gm') throw httpError(403, 'Solo el GM prepara combates')
    const names = new Map(storage.campaigns.members(campaign.id).map(m => [m.userId, m.displayName]))
    return {
      encounters: storage.encounters.listByCampaign(campaign.id).map(e => {
        const u = e.data.units ?? []
        return { id: e.id, name: e.name, units: u.length, licenseLevel: e.data.licenseLevel, playerCount: e.data.playerCount, hostiles: u.filter((x: any) => x.side !== 'ally' && !x.reinforcement).length, allies: u.filter((x: any) => x.side === 'ally').length, reinforcements: u.filter((x: any) => x.reinforcement).length, updatedAt: e.updatedAt }
      }),
      maps: storage.maps.listByCampaign(campaign.id).map(m => ({ id: m.id, name: m.name, encounterId: m.data.encounterId, grid: { cols: m.data.grid.cols, rows: m.data.grid.rows }, hasBackground: !!m.data.background, zones: (m.data.zones ?? []).map((z: any) => z.type) })),
      pilots: campaignPilots(campaign.id).map(p => {
        const mech = p.data.mechs?.find((m: any) => m.id === p.data.activeMechId) ?? p.data.mechs?.[0]
        return { id: p.id, name: p.data.callsign || p.name, player: names.get(p.ownerId) ?? '—', mine: p.ownerId === req.user.id, mechs: p.data.mechs?.length ?? 0, mech: mech ? { name: mech.name, frameId: mech.frameId, condition: mech.condition ?? null } : null }
      })
    }
  })

  app.post('/api/campaigns/:id/combats', async (req, reply) => {
    const { campaign, role } = member(req, (req.params as any).id)
    if (role !== 'gm') throw httpError(403, 'Solo el GM crea combates')
    if (campaign.rulesetId !== ruleset.id) throw httpError(400, 'Este ruleset no tiene Combat Manager')
    const b: any = req.body ?? {}
    const enc = b.encounterId ? storage.encounters.getAny(String(b.encounterId)) : null
    if (b.encounterId && (!enc || enc.campaignId !== campaign.id)) throw httpError(400, 'El encuentro no pertenece a esta campaña')
    const map = b.mapId ? storage.maps.get(String(b.mapId)) : null
    if (b.mapId && (!map || map.campaignId !== campaign.id)) throw httpError(400, 'El mapa no pertenece a esta campaña')
    const pilots = campaignPilots(campaign.id).filter(p => !Array.isArray(b.pilotIds) || b.pilotIds.includes(p.id))
    const combatants = []
    const warnings: string[] = []
    for (const p of pilots) { try { combatants.push(...pcPair(p)) } catch (e: any) { warnings.push(e.message) } }
    const players = Math.max(1, pilots.length || enc?.data.playerCount || 1)
    for (const u of enc?.data.units ?? []) { try { combatants.push(...buildNpcCombatants(u, catalog, players)) } catch (e: any) { warnings.push(e.message) } }
    const name = String(b.name ?? '').trim().slice(0, 80) || enc?.name || 'Combate'
    const envId = catalog.resolveEnvironmentId(enc?.data.environmentId), env: any = envId ? catalog.getEnvironment(envId) : null
    const environment = env ? { id: envId!, name: env.name, text: typeof env.special_rules === 'string' ? env.special_rules : JSON.stringify(env.special_rules ?? ''), source: [env.source?.book, env.source?.printed_pages && 'p. ' + env.source.printed_pages].filter(Boolean).join(', ') } : undefined
    // objetivo del sitrep: límite de rondas y Victory Points (el GM puede cambiarlo en el combate)
    const sitrep: any = enc?.data.sitrepId ? catalog.getSitrep(enc.data.sitrepId) : null
    const objective = newObjective(sitrep ? { id: sitrep.id, name: sitrep.name, victory_conditions: sitrep.victory_conditions, source: sitrep.source } : null)
    const state = newCombatState({ name, combatants, encounterId: enc?.id ?? null, mapId: map?.id ?? null, sitrepId: enc?.data.sitrepId, environment, gmNotes: enc?.data.gmNotes, objective })
    if (b.autoPlace !== false) autoPlace(state, map?.data)
    const rec = storage.combats.create({ campaignId: campaign.id, ownerId: req.user.id, rulesetId: campaign.rulesetId, name, encounterId: enc?.id ?? null, mapId: map?.id ?? null, state })
    reply.status(201); return { ...summary(rec), warnings }
  })

  app.get('/api/combats/:id', async (req) => { const { combat, viewer } = load(req); return full(combat, viewer) })

  app.delete('/api/combats/:id', async (req, reply) => {
    const { combat, role } = load(req); if (role !== 'gm') throw httpError(403, 'Solo el GM borra combates')
    storage.combats.delete(combat.id); marks.delete(combat.id); notify(combat.id, -1); reply.status(204).send()
  })

  app.post('/api/combats/:id/actions', async (req) => {
    const { combat, viewer, role } = load(req)
    const b: any = req.body ?? {}
    if (Number(b.version) !== combat.version) throw httpError(409, 'El combate cambió (otra acción llegó antes). Se actualizó la vista: probá de nuevo.')
    let action = b.action ?? {}
    // Acciones que necesitan el catálogo: se arma el combatiente en el servidor y el motor solo lo agrega
    if (action.type === 'add_npc') {
      if (role !== 'gm') throw httpError(403, 'Solo el GM suma NPC')
      const tier = ([1, 2, 3].includes(Number(action.tier)) ? Number(action.tier) : 1) as Tier
      const built = buildNpcCombatants({ id: `u-${Date.now()}`, classId: String(action.classId), name: String(action.name || catalog.getClass(action.classId)?.name || 'NPC'), pilotName: action.pilotName ? String(action.pilotName) : undefined, tier, templateIds: action.templateIds ?? [], optionalFeatureIds: action.optionalFeatureIds ?? [], reinforcement: !!action.reinforcement, side: action.side === 'ally' ? 'ally' : 'enemy' }, catalog, Math.max(1, combat.state.combatants.filter((x: any) => x.kind === 'pc').length))
      for (const c of built) if (action.reveal !== false && !action.reinforcement) c.revealed = true
      // Units de Legionnaires: los primeros entran directo; el último pasa por el motor (registra la acción en el log)
      const c = built.pop()!
      if (built.length) combat.state = { ...combat.state, combatants: [...combat.state.combatants, ...built] }
      action = { type: 'add_combatant', combatant: c }
    } else if (action.type === 'add_pc') {
      if (role !== 'gm') throw httpError(403, 'Solo el GM suma personajes')
      const p = storage.pilots.getAny(String(action.pilotId))
      if (!p || p.campaignId !== combat.campaignId) throw httpError(404, 'Piloto no encontrado en la campaña')
      const [mech, pilot] = pcPair(p)
      combat.state = { ...combat.state, combatants: [...combat.state.combatants, pilot] }
      action = { type: 'add_combatant', combatant: mech }
    }
    if (action.type === 'share_control' && Array.isArray(action.users)) {
      const players = new Set(storage.campaigns.members(combat.campaignId).filter(m => m.role === 'player').map(m => m.userId))
      if (action.users.some((u: any) => !players.has(String(u)))) throw httpError(400, 'Ese usuario no es jugador de la campaña')
    }
    // Dados físicos: si el usuario los eligió, la acción trae los resultados; si faltan, se piden (428) y no se guarda nada
    const manual = ((combat.state.settings?.manualDice ?? []).includes(req.user.id) || !!b.askDice) && !b.autoDice  // askDice: si hay dados, se pregunta antes de tirar
    const mr = manual ? manualRng(Array.isArray(b.dice) ? b.dice : []) : null
    const ctx = { ...ctxFor(combat, viewer), ...(mr ? { rng: mr } : {}) }
    let res: any
    try { res = rules.apply(combat.state, action, ctx) } catch (err: any) { if (!(err?.diceBarrier && mr?.missing.length)) throw err }
    if (mr && mr.missing.length) {
      const e: any = httpError(428, 'Cargá los resultados de tus dados'); e.needDice = { provided: (b.dice ?? []).length, dice: mr.missing }; throw e
    }
    const rec = storage.combats.update(combat.id, combat.version, { state: res.state, status: rules.status(res.state) })
    if (rec === 'conflict' || !rec) throw httpError(409, 'El combate cambió mientras se resolvía la acción. Probá de nuevo.')
    if (combat.state.phase !== 'ended' && res.state.phase === 'ended') saveConditions(rec)
    pushState(rec)
    return { ...full(rec, viewer), events: res.events.filter((e: any) => viewer.role === 'gm' || !e.gmOnly) }
  })

  app.post('/api/combats/:id/marks', async (req) => {
    const { combat, viewer } = load(req)
    const b: any = req.body ?? {}
    const known = new Set(combat.state.combatants.map((c: any) => c.id))
    const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).filter((id: string) => known.has(id)).slice(0, 20)
    const byUser = marks.get(combat.id) ?? new Map(); marks.set(combat.id, byUser)
    if (ids.length) byUser.set(req.user.id, { userId: req.user.id, name: req.user.displayName, seq: Number(b.seq) || 0, ids })
    else byUser.delete(req.user.id)
    pushMarks(combat)
    return { marks: marksFor(combat, viewer) }
  })

  /** Señal breve en una casilla para toda la mesa: no se guarda ni cambia el combate. */
  app.post('/api/combats/:id/ping', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const { combat, role } = load(req)
    const grid = mapOf(combat)?.data.grid, p = mapGeometry.parseKey(String((req.body as any)?.cell ?? ''))
    if (!grid || !p || !mapGeometry.inBounds(grid, p.c, p.r)) throw httpError(400, 'Celda fuera del mapa')
    const data = JSON.stringify({ cell: mapGeometry.cellKey(p.c, p.r), userId: req.user.id, name: req.user.displayName, gm: role === 'gm' })
    for (const r of streams.get(combat.id) ?? []) { try { r.raw.write(`event: ping\ndata: ${data}\n\n`) } catch { /* cerrada */ } }
    return { ok: true }
  })

  app.post('/api/combats/:id/query', async (req) => {
    const { combat, viewer } = load(req)
    if (!rules.query) throw httpError(400, 'Consultas no disponibles')
    return rules.query(combat.state, (req.body as any)?.query ?? {}, ctxFor(combat, viewer))
  })

  app.post('/api/combats/:id/undo', async (req) => {
    const { combat, role, viewer } = load(req); if (role !== 'gm') throw httpError(403, 'Solo el GM deshace')
    const snap = storage.combats.popSnapshot(combat.id); if (!snap) throw httpError(400, 'No hay nada para deshacer')
    const rec = storage.combats.update(combat.id, combat.version, { state: snap.state, status: snap.status }, { snapshot: false })
    if (rec === 'conflict' || !rec) throw httpError(409, 'El combate cambió. Probá de nuevo.')
    pushState(rec)
    return full(rec, viewer)
  })

  app.get('/api/combats/:id/background', async (req, reply) => {
    const { combat, role } = load(req)
    const m = mapOf(combat); const bg = m && (role === 'gm' ? m.data : playerView(m.data)).background
    const bytes = bg && storage.blobs.get(`map-${m!.id}`)
    if (!bg || !bytes) throw httpError(404, 'El mapa no tiene imagen de fondo')
    return reply.type(bg.mime).header('Cache-Control', 'private, max-age=86400').header('X-Content-Type-Options', 'nosniff').send(Buffer.from(bytes))
  })

  app.get('/api/combats/:id/stream', (req, reply) => {
    const { combat, viewer } = load(req)
    reply.hijack()
    viewers.set(reply, viewer)
    lastSent.set(reply, { version: combat.version, view: rules.view(combat.state, viewer) })
    reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
    reply.raw.write(`event: hello\ndata: ${JSON.stringify({ version: combat.version })}\n\n`)
    const set = streams.get(combat.id) ?? new Set(); set.add(reply); streams.set(combat.id, set)
    const ping = setInterval(() => { try { reply.raw.write(': ping\n\n') } catch { /* cerrada */ } }, 25000)
    req.raw.on('close', () => { clearInterval(ping); set.delete(reply); if (!set.size) streams.delete(combat.id) })
  })

  app.addHook('onClose', async () => { for (const set of streams.values()) for (const r of set) { try { r.raw.end() } catch { /* */ } } streams.clear() })

  /** Un jugador dejó la campaña: sus personajes salen de los combates en preparación y se cortan sus conexiones. */
  function dropMember(campaignId: string, userId: string, pilotIds: string[]) {
    const gm: CombatViewer = { userId: storage.campaigns.get(campaignId)!.ownerId, role: 'gm' }
    for (const combat of storage.combats.listByCampaign(campaignId)) {
      for (const r of [...(streams.get(combat.id) ?? [])]) if (viewers.get(r)?.userId === userId) { try { r.raw.end() } catch { /* cerrada */ } }
      if (marks.get(combat.id)?.delete(userId)) pushMarks(combat)
      if (combat.status !== 'setup' || combat.rulesetId !== ruleset.id) continue
      let state = combat.state
      for (const id of state.combatants.filter((x: any) => pilotIds.includes(x.ref?.pilotId)).map((x: any) => x.id)) {
        if (state.combatants.some((x: any) => x.id === id)) state = rules.apply(state, { type: 'remove', id }, ctxFor(combat, gm)).state
      }
      if (state === combat.state) continue
      const rec = storage.combats.update(combat.id, combat.version, { state })
      if (rec && rec !== 'conflict') pushState(rec)
    }
  }

  return { dropMember }
}
