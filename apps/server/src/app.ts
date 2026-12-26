import Fastify from 'fastify'
import fastifyStatic from '@fastify/static'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Storage } from '@vtt/core'
import { PasswordAuth } from '@vtt/core'
import { registerAuthAndCampaigns } from './campaigns'
import { registerMaps } from './maps'
import { registerCombat } from './combat'
import { registerTransfer } from './transfer'
import { deleteArt, registerTokenArt } from './token-art'
import { registerSheets } from './sheets'
import { registerLan } from './lan'
import { registerTable } from './table'
import { registerSettings } from './settings'
import { validateEncounterExport, validatePilotExport } from '@vtt/schemas'
import { RULE_REFS, DEFAULT_CONFIG, LancerCatalog, PcCatalog, THRESHOLDS, availableItems, exportUnit, importCompconEncounter, importCompconNpcs, createLancerRuleset, evaluateEncounter, exportPilot, importPilot, loadDataset, mergeConfig, normalizePilot, progression, validatePilot, type EncounterData, type PilotData, type Tier, type UnitInstance, levelUp } from '@vtt/lancer'

export interface AppOptions {
  storage: Storage; datasetDir?: string; logger?: boolean; rng?: () => number
  /** Detrás de un proxy inverso: confiar en X-Forwarded-For/Proto. */
  trustProxy?: boolean
  /** Cookie de sesión con `Secure` siempre (sitio servido por HTTPS). */
  secureCookies?: boolean
  /** Límites de tasa. Por defecto activos, salvo en los tests. */
  rateLimit?: boolean
  /** Puerto real del servidor (para armar los enlaces de la red local). */
  port?: number
}

/** Política de seguridad de contenido: todo desde el propio servidor; sin scripts en línea. */
export const CSP_DIRECTIVES = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'"],
  styleSrc: ["'self'", "'unsafe-inline'"],   // estilos en línea de la UI (atributos style); no ejecutan código
  imgSrc: ["'self'", 'data:', 'blob:'],
  fontSrc: ["'self'"],
  connectSrc: ["'self'"],
  objectSrc: ["'none'"],
  frameAncestors: ["'none'"],
  baseUri: ["'self'"],
  formAction: ["'self'"],
  upgradeInsecureRequests: null              // en la red local se sirve por HTTP
}

export const DEFAULT_DATASET_DIR = fileURLToPath(new URL('../../../data/lancer', import.meta.url))

const hashOf = (records: unknown[]) => createHash('sha1').update(JSON.stringify(records)).digest('hex')

/** Importa el dataset (reemplaza el contenido del ruleset; los encuentros guardados no se tocan). */
export function importDataset(storage: Storage, dir: string) {
  const records = loadDataset(dir)
  storage.content.clear('lancer')
  storage.content.upsertMany([...records, { rulesetId: 'lancer', kind: 'meta', id: 'dataset_hash', name: 'dataset_hash', source: 'system', data: { hash: hashOf(records), count: records.length } }])
  return records.length
}

/** Reimporta solo si el dataset cambió respecto de lo guardado (así los cambios de datos se reflejan al reiniciar). */
export function ensureDataset(storage: Storage, dir: string) {
  const current = storage.content.get('lancer', 'meta', 'dataset_hash')?.data?.hash
  if (current !== hashOf(loadDataset(dir))) return importDataset(storage, dir)
  return 0
}

function normalizeUnit(u: any): UnitInstance {
  const tier = [1, 2, 3].includes(Number(u?.tier)) ? (Number(u.tier) as Tier) : 1
  return {
    id: typeof u?.id === 'string' && u.id ? u.id : randomUUID(), classId: String(u?.classId ?? ''), name: String(u?.name ?? 'NPC'), tier,
    templateIds: Array.isArray(u?.templateIds) ? u.templateIds.map(String) : [],
    optionalFeatureIds: Array.isArray(u?.optionalFeatureIds) ? u.optionalFeatureIds.map(String) : [],
    reinforcement: !!u?.reinforcement, side: u?.side === 'ally' ? 'ally' : 'enemy', ...(u?.auto ? { auto: true } : {}),
    ...(typeof u?.pilotName === 'string' && u.pilotName.trim() ? { pilotName: u.pilotName.trim().slice(0, 60) } : {})
  }
}

export function normalizeEncounter(body: any): EncounterData {
  const ll = Number(body?.licenseLevel ?? 0), players = Number(body?.playerCount ?? 4)
  if (!Number.isFinite(ll) || ll < 0 || ll > 12) throw httpError(400, 'licenseLevel debe estar entre 0 y 12')
  if (!Number.isFinite(players) || players < 1 || players > 12) throw httpError(400, 'playerCount debe estar entre 1 y 12')
  return {
    name: String(body?.name ?? '').trim() || 'Encuentro sin nombre', licenseLevel: Math.floor(ll), playerCount: Math.floor(players),
    sitrepId: body?.sitrepId || undefined, environmentId: body?.environmentId || undefined,
    objectiveIds: Array.isArray(body?.objectiveIds) ? body.objectiveIds.map(String) : [], gmNotes: String(body?.gmNotes ?? ''),
    ...(Number.isFinite(Number(body?.sitrepMultiplierOverride)) && body?.sitrepMultiplierOverride !== null && body?.sitrepMultiplierOverride !== '' ? { sitrepMultiplierOverride: Math.min(2, Math.max(0.5, Number(body.sitrepMultiplierOverride))) } : {}),
    config: mergeConfig(body?.config), units: Array.isArray(body?.units) ? body.units.map(normalizeUnit) : []
  }
}

function httpError(statusCode: number, message: string) { return Object.assign(new Error(message), { statusCode }) }

export async function buildApp(opts: AppOptions) {
  const { storage } = opts
  const app = Fastify({ logger: opts.logger ?? false, trustProxy: !!opts.trustProxy })
  await app.register(helmet, {
    contentSecurityPolicy: { useDefaults: false, directives: CSP_DIRECTIVES as any },
    hsts: opts.secureCookies ? { maxAge: 15552000 } : false,
    crossOriginEmbedderPolicy: false
  })
  // General por IP, holgado para una mesa (las imágenes de tokens también cuentan). Rutas sensibles tienen el suyo.
  // Sin el plugin (tests), la configuración `rateLimit` de cada ruta se ignora.
  if (opts.rateLimit ?? !process.env.VITEST) await app.register(rateLimit, { global: true, max: 1500, timeWindow: '1 minute', enableDraftSpec: true,
    errorResponseBuilder: (_req, ctx) => Object.assign(new Error(`Demasiadas solicitudes. Probá de nuevo en ${Math.ceil(ctx.ttl / 1000)} s.`), { statusCode: 429 }) })
  const auth = new PasswordAuth(storage.users, storage.sessions)
  ensureDataset(storage, opts.datasetDir ?? DEFAULT_DATASET_DIR)
  const catalog = new LancerCatalog(storage.content)
  const pc = new PcCatalog(storage.content)
  const ruleset = createLancerRuleset(catalog, pc)
  const owner = (req: any): string => req.user.id

  // Los errores 5xx no muestran detalles internos al cliente; quedan en el log del servidor.
  app.setErrorHandler((err: any, req, reply) => {
    const status = Number(err.statusCode) >= 400 ? Number(err.statusCode) : 500
    if (status >= 500) { (opts.logger ? req.log.error(err) : console.error(`[${new Date().toISOString()}] ${req.method} ${req.url}`, err)); return reply.status(status).send({ error: 'Error interno del servidor' }) }
    reply.status(status).send({ error: err.message, ...(err.needDice ? { needDice: err.needDice } : {}), ...(err.need2fa ? { need2fa: true } : {}) })
  })

  const { campaignScope } = registerAuthAndCampaigns(app, { storage, auth, httpError, secureCookies: opts.secureCookies })
  registerLan(app, { port: opts.port })
  const settings = registerSettings(app, { storage, httpError, datasetDir: opts.datasetDir ?? DEFAULT_DATASET_DIR })
  const table = registerTable(app, { storage, httpError, rng: opts.rng })
  registerMaps(app, { storage, httpError })
  const combat = registerCombat(app, { storage, ruleset, catalog, pc, httpError, rng: opts.rng, translate: settings.forUser })
  registerTokenArt(app, { storage, httpError })
  registerSheets(app, { storage, catalog, pc, httpError, translate: settings.forUser })
  registerTransfer(app, { storage, httpError, checks: {
    pilot: (rid, data) => { if (rid !== 'lancer') return []; try { const v = validatePilot(normalizePilot(data), pc); return v.issues.filter((i: any) => i.level === 'error').map((i: any) => i.message) } catch (e: any) { return [e.message] } },
    normalizePilot: (rid, data) => (rid === 'lancer' ? normalizePilot(data) : data),
    normalizeEncounter: (rid, data) => (rid === 'lancer' ? normalizeEncounter(data) : data),
    encounter: (rid, data) => { if (rid !== 'lancer') return []; const out: string[] = []
      for (const u of data?.units ?? []) { if (!catalog.getClass(u.classId)) out.push(`no existe la clase ${u.classId}`); for (const t of u.templateIds ?? []) if (!catalog.templateSheet(t)) out.push(`no existe el template ${t}`) }
      return out }
  } })

  app.get('/api/health', async () => ({ ok: true, content: storage.content.count('lancer') }))
  app.post('/api/admin/reimport', async () => { const n = importDataset(storage, opts.datasetDir ?? DEFAULT_DATASET_DIR); catalog.reload(); pc.reload(); settings.reload(); return { imported: n } })

  // ---- catálogo Lancer
  app.get('/api/lancer/meta', async () => ({ ...catalog.meta(), defaults: DEFAULT_CONFIG, thresholds: THRESHOLDS }))
  app.get('/api/lancer/classes', async (req) => {
    const q: any = req.query
    return catalog.searchClasses({ q: q.q, role: q.role, source: q.source, tier: q.tier ? (Number(q.tier) as Tier) : undefined, ll: q.ll !== undefined ? Number(q.ll) : undefined, includeRestricted: q.restricted === '1' })
  })
  app.get('/api/lancer/classes/:id', async (req) => {
    const { id } = req.params as any, q: any = req.query
    const sheet = catalog.classSheet(id, q.tier ? (Number(q.tier) as Tier) : 1)
    if (!sheet) throw httpError(404, 'Clase no encontrada')
    return sheet
  })
  app.get('/api/lancer/templates', async () => catalog.listTemplates())
  app.get('/api/lancer/templates/:id', async (req) => { const t = catalog.templateSheet((req.params as any).id); if (!t) throw httpError(404, 'Template no encontrado'); return t })
  app.get('/api/lancer/sitreps', async () => catalog.listSitreps())
  app.get('/api/lancer/sitreps/:id', async (req) => { const s = catalog.getSitrep((req.params as any).id); if (!s) throw httpError(404, 'Sitrep no encontrado'); return s })
  app.get('/api/lancer/environments', async () => catalog.listEnvironments())
  app.get('/api/lancer/environments/:id', async (req) => { const s = catalog.getEnvironment((req.params as any).id); if (!s) throw httpError(404, 'Efecto no encontrado'); return s })
  app.get('/api/lancer/objectives', async () => catalog.listObjectives())
  app.get('/api/lancer/objectives/:id', async (req) => { const s = catalog.getObjective((req.params as any).id); if (!s) throw httpError(404, 'Objetivo no encontrado'); return s })

  // ---- métricas sin guardar (la interfaz las usa en vivo)
  app.post('/api/lancer/metrics', async (req) => evaluateEncounter(normalizeEncounter(req.body), catalog))

  // ---- encuentros
  app.get('/api/encounters', async (req) => storage.encounters.list(owner(req), 'lancer', campaignScope(req, 'gm')).map(e => ({ id: e.id, name: e.name, updatedAt: e.updatedAt, version: e.version, units: e.data.units?.length ?? 0, licenseLevel: e.data.licenseLevel, playerCount: e.data.playerCount })))
  app.post('/api/encounters', async (req, reply) => {
    const campaignId = campaignScope(req, 'gm', 'lancer') ?? null
    const data = normalizeEncounter(req.body)
    const rec = storage.encounters.create({ rulesetId: 'lancer', ownerId: owner(req), name: data.name, data, campaignId })
    reply.status(201); return { ...rec, metrics: evaluateEncounter(rec.data, catalog) }
  })
  app.get('/api/encounters/:id', async (req) => {
    const rec = storage.encounters.get((req.params as any).id, owner(req)); if (!rec) throw httpError(404, 'Encuentro no encontrado')
    return { ...rec, metrics: evaluateEncounter(rec.data, catalog) }
  })
  app.put('/api/encounters/:id', async (req) => {
    const data = normalizeEncounter(req.body)
    const rec = storage.encounters.update((req.params as any).id, owner(req), { name: data.name, data }); if (!rec) throw httpError(404, 'Encuentro no encontrado')
    return { ...rec, metrics: evaluateEncounter(rec.data, catalog) }
  })
  app.delete('/api/encounters/:id', async (req, reply) => {
    if (!storage.encounters.delete((req.params as any).id, owner(req))) throw httpError(404, 'Encuentro no encontrado')
    reply.status(204).send()
  })
  app.get('/api/encounters/:id/export', async (req, reply) => {
    const rec = storage.encounters.get((req.params as any).id, owner(req)); if (!rec) throw httpError(404, 'Encuentro no encontrado')
    const out = ruleset.exportEncounter({ ...rec.data, id: rec.id })
    const v = validateEncounterExport(out)
    if (!v.valid) { reply.status(422); return { error: 'La exportación no cumple el esquema', errors: v.errors } }
    reply.header('Content-Disposition', `attachment; filename="${rec.name.replace(/[^\w.-]+/g, '_')}.json"`)
    return out
  })
  app.post('/api/validate/encounter', async (req) => validateEncounterExport(req.body))
  // ---- COMP/CON: importar encuentros y NPC; exportar un NPC suelto
  app.post('/api/encounters/import', async (req, reply) => {
    const campaignId = campaignScope(req, 'gm', 'lancer') ?? null
    const { encounter, warnings } = importCompconEncounter(req.body, catalog)
    const data = normalizeEncounter(encounter)
    const rec = storage.encounters.create({ rulesetId: 'lancer', ownerId: owner(req), name: data.name, data, campaignId })
    reply.status(201); return { ...rec, metrics: evaluateEncounter(rec.data, catalog), warnings }
  })
  app.post('/api/lancer/import/npc', async (req) => importCompconNpcs(req.body, catalog))
  app.get('/api/encounters/:id/units/:unitId/export', async (req, reply) => {
    const { id, unitId } = req.params as any
    const rec = storage.encounters.get(id, owner(req)); if (!rec) throw httpError(404, 'Encuentro no encontrado')
    const u = rec.data.units.find((x: any) => x.id === unitId); if (!u) throw httpError(404, 'Unidad no encontrada')
    reply.header('Content-Disposition', `attachment; filename="${String(u.name).replace(/[^\w.-]+/g, '_')}.json"`)
    return exportUnit(u, catalog, Date.parse(rec.updatedAt))
  })

  // ---- Fase 2: contenido de creación de PJ
  const PC_KINDS: Record<string, any> = {
    frames: 'frame', weapons: 'mech_weapon', systems: 'mech_system', mods: 'weapon_mod', talents: 'talent', 'core-bonuses': 'core_bonus',
    skills: 'skill', backgrounds: 'background', 'pilot-gear': 'pilot_gear', reserves: 'reserve', tags: 'tag', manufacturers: 'manufacturer', bonds: 'bond'
  }
  app.get('/api/lancer/pc/meta', async () => ({
    counts: pc.counts(), rules: pc.rules(), progression: Array.from({ length: 13 }, (_, ll) => ({ ll, ...progression(ll) })),
    manufacturers: pc.list('manufacturer').map(r => ({ id: r.id, name: r.data.name, light: r.data.light, dark: r.data.dark }))
  }))
  app.get('/api/lancer/pc/licenses', async () => pc.licenses())
  app.get('/api/lancer/pc/:kind', async (req) => {
    const kind = PC_KINDS[(req.params as any).kind]; if (!kind) throw httpError(404, 'Tipo de contenido desconocido')
    return pc.listSummaries(kind)
  })
  app.get('/api/lancer/pc/:kind/:id', async (req) => {
    const { kind: k, id } = req.params as any
    const kind = PC_KINDS[k]; if (!kind) throw httpError(404, 'Tipo de contenido desconocido')
    const d = pc.get(kind, id); if (!d) throw httpError(404, 'No encontrado')
    return { ...d, _dataset: pc.source(kind, id) }
  })
  // ---- Compendio: índice de todo el contenido del Ruleset y las reglas que cita el motor (con su página)
  const KIND_LABEL: Record<string, string> = { frames: 'Frame', weapons: 'Arma', systems: 'Sistema', mods: 'Mod', talents: 'Talento', 'core-bonuses': 'Core bonus', skills: 'Skill', backgrounds: 'Background', 'pilot-gear': 'Equipo de piloto', reserves: 'Reserva', tags: 'Tag', manufacturers: 'Fabricante', bonds: 'Bond (KTB)' }
  let compendiumCache: any = null
  app.get('/api/lancer/compendium', async () => {
    if (compendiumCache) return compendiumCache
    const items: any[] = []
    for (const [key, kind] of Object.entries(PC_KINDS)) for (const x of pc.listSummaries(kind)) items.push({ group: 'PJ', kind: KIND_LABEL[key], id: x.id, name: x.name, book: x.source, page: pc.page(kind, x.id)?.page ?? null, sub: [x.manufacturer, x.license ? `${x.license} ${x.license_level ?? ''}`.trim() : null].filter(Boolean).join(' · '), url: `/api/lancer/pc/${key}/${encodeURIComponent(x.id)}` })
    for (const x of catalog.searchClasses({ includeRestricted: true }) as any[]) items.push({ group: 'NPC', kind: 'Clase NPC', id: x.id, name: x.name, book: x.source, page: catalog.getClass(x.id)?._source?.printed_page ?? null, sub: x.role ?? '', url: `/api/lancer/classes/${encodeURIComponent(x.id)}?tier=1` })
    for (const x of catalog.listTemplates() as any[]) items.push({ group: 'NPC', kind: 'Template', id: x.id, name: x.name, book: x.source, page: catalog.getTemplate(x.id)?._source?.printed_page ?? null, sub: '', url: `/api/lancer/templates/${encodeURIComponent(x.id)}` })
    for (const x of catalog.listSitreps()) items.push({ group: 'Encuentros', kind: 'Sitrep', id: x.id, name: x.name, book: x.source, page: catalog.getSitrep(x.id)?.source?.printed_pages ?? null, sub: '', url: `/api/lancer/sitreps/${encodeURIComponent(x.id)}` })
    for (const x of catalog.listEnvironments()) items.push({ group: 'Encuentros', kind: 'Efecto ambiental', id: x.id, name: x.name, book: x.source, page: x.page ?? null, sub: '', url: `/api/lancer/environments/${encodeURIComponent(x.id)}` })
    for (const x of catalog.listObjectives()) items.push({ group: 'Encuentros', kind: 'Objetivo', id: x.id, name: x.name, book: x.source, page: catalog.getObjective(x.id)?.source?.printed_pages ?? null, sub: '', url: `/api/lancer/objectives/${encodeURIComponent(x.id)}` })
    compendiumCache = { items, rules: RULE_REFS }
    return compendiumCache
  })
  app.post('/api/lancer/pc/validate', async (req) => { const p = normalizePilot(req.body); return { ...validatePilot(p, pc), available: availableItems(p, pc) } })
  app.post('/api/lancer/pc/level-up', async (req) => {
    const b: any = req.body ?? {}
    const r = levelUp(normalizePilot(b.pilot), b.plan ?? {}, pc)
    return { ...r, validation: validatePilot(r.pilot, pc) }
  })

  // ---- pilotos (Character Manager) y Mech Roster
  const pilotSummary = (r: any) => {
    const v = validatePilot(r.data as PilotData, pc)
    return { id: r.id, name: r.name, callsign: r.data.callsign, licenseLevel: r.data.licenseLevel, mechs: r.data.mechs?.length ?? 0, updatedAt: r.updatedAt, version: r.version, valid: v.valid, complete: v.complete }
  }
  const pilotName = (p: PilotData) => p.callsign || p.name || 'Piloto sin nombre'
  app.get('/api/pilots', async (req) => storage.pilots.list(owner(req), 'lancer', campaignScope(req, 'member')).map(pilotSummary))
  /** Lo que el GM crea o importa dentro de su campaña es un pregenerado; lo de un jugador es su personaje. */
  const newPilotState = (campaignId: string | null, userId: string) => campaignId && storage.campaigns.role(campaignId, userId) === 'gm' ? 'available' as const : null
  /** ¿Está en un combate en curso de su campaña? */
  const inActiveCombat = (rec: any) => !!rec.campaignId && storage.combats.listByCampaign(rec.campaignId).some(c => c.status === 'active' && c.state.combatants.some((x: any) => x.ref?.pilotId === rec.id))
  app.post('/api/pilots', async (req, reply) => {
    const campaignId = campaignScope(req, 'member', 'lancer') ?? null
    const data = normalizePilot(req.body)
    const rec = storage.pilots.create({ rulesetId: 'lancer', ownerId: owner(req), name: pilotName(data), data, campaignId, pregenState: newPilotState(campaignId, owner(req)) })
    reply.status(201); return { ...rec, validation: validatePilot(rec.data, pc) }
  })
  app.post('/api/pilots/import', async (req, reply) => {
    const campaignId = campaignScope(req, 'member', 'lancer') ?? null
    const data = importPilot(req.body, pc)
    const rec = storage.pilots.create({ rulesetId: 'lancer', ownerId: owner(req), name: pilotName(data), data, campaignId, pregenState: newPilotState(campaignId, owner(req)) })
    reply.status(201); return { ...rec, validation: validatePilot(rec.data, pc) }
  })
  /** El dueño, o el GM de la campaña del personaje (puede usar y editar las fichas de sus jugadores). */
  const editablePilot = (req: any) => {
    const rec = storage.pilots.getAny((req.params as any).id)
    if (!rec || (rec.ownerId !== owner(req) && !(rec.campaignId && storage.campaigns.role(rec.campaignId, owner(req)) === 'gm'))) throw httpError(404, 'Piloto no encontrado')
    return rec
  }
  const playerName = (rec: any) => rec.campaignId ? storage.campaigns.members(rec.campaignId).find(m => m.userId === rec.ownerId)?.displayName ?? null : null
  app.get('/api/pilots/:id', async (req) => {
    const rec = editablePilot(req)
    return { ...rec, mine: rec.ownerId === owner(req), player: rec.ownerId === owner(req) ? null : playerName(rec), validation: validatePilot(rec.data, pc) }
  })
  app.put('/api/pilots/:id', async (req) => {
    const data = normalizePilot(req.body), cur = editablePilot(req)
    const rec = storage.pilots.update(cur.id, cur.ownerId, { name: pilotName(data), data }); if (!rec) throw httpError(404, 'Piloto no encontrado')
    return { ...rec, validation: validatePilot(rec.data, pc) }
  })
  /** FULL REPAIR (p. 82): borra el daño y desgaste que dejaron los combates (mechas y piloto). */
  app.post('/api/pilots/:id/full-repair', async (req) => {
    const rec = editablePilot(req)
    const data = { ...rec.data, mechs: rec.data.mechs.map((m: any) => { const { condition, ...rest } = m; void condition; return rest }) }
    delete (data as any).pilotCondition
    const out = storage.pilots.update(rec.id, rec.ownerId, { data })!
    return { ...out, validation: validatePilot(out.data, pc) }
  })
  app.delete('/api/pilots/:id', async (req, reply) => {
    const rec = editablePilot(req)
    if (inActiveCombat(rec)) throw httpError(409, 'PJ con combate en curso, finalice para eliminar')
    // El GM saca de la campaña el personaje de un jugador, pero no se lo borra: el jugador lo conserva en su cuenta
    if (rec.ownerId !== owner(req)) storage.pilots.unassignCampaign(rec.id, rec.campaignId!)
    else { storage.pilots.delete(rec.id, rec.ownerId); deleteArt(storage, rec.id) }
    reply.status(204).send()
  })
  app.get('/api/pilots/:id/export', async (req, reply) => {
    const rec = editablePilot(req)
    const v = validatePilot(rec.data, pc)
    if (!v.valid && (req.query as any).force !== '1') { reply.status(422); return { error: 'El piloto incumple reglas; corrígelo o exporta con ?force=1', errors: v.issues.filter(i => i.level === 'error').map(i => i.message) } }
    const out = exportPilot(rec.id, rec.data, pc, Date.parse(rec.updatedAt), Date.parse(rec.createdAt))
    const s = validatePilotExport(out)
    if (!s.valid) { reply.status(422); return { error: 'La exportación no cumple el esquema', errors: s.errors } }
    reply.header('Content-Disposition', `attachment; filename="${rec.name.replace(/[^\w.-]+/g, '_')}.json"`)
    return out
  })
  app.post('/api/validate/pilot', async (req) => validatePilotExport(req.body))
  // Vista del GM: pilotos de todos los jugadores de la campaña (solo resumen)
  app.get('/api/campaigns/:id/pilots', async (req) => {
    const id = (req.params as any).id
    if (storage.campaigns.role(id, owner(req)) !== 'gm') throw httpError(403, 'Solo el GM de la campaña puede ver los pilotos del grupo')
    const names = new Map(storage.campaigns.members(id).map(m => [m.userId, m.displayName]))
    return storage.pilots.listByCampaign(id).map(r => ({ ...pilotSummary(r), player: names.get(r.ownerId) ?? '—', mine: r.ownerId === owner(req), pregenState: r.pregenState }))
  })
  // El GM abre (solo lectura) un piloto de su campaña
  app.get('/api/campaigns/:id/pilots/:pilotId', async (req) => {
    const { id, pilotId } = req.params as any
    if (storage.campaigns.role(id, owner(req)) !== 'gm') throw httpError(403, 'Solo el GM de la campaña puede ver los pilotos del grupo')
    const rec = storage.pilots.getAny(pilotId); if (!rec || rec.campaignId !== id) throw httpError(404, 'Piloto no encontrado')
    return { ...rec, validation: validatePilot(rec.data, pc) }
  })
  // El GM quita a un jugador, o el jugador sale por su cuenta. Sus personajes salen de la campaña, pero no se borran.
  app.delete('/api/campaigns/:id/members/:userId', async (req, reply) => {
    const { id, userId } = req.params as any, me = owner(req), role = storage.campaigns.role(id, me)
    if (!role) throw httpError(404, 'Campaña no encontrada')
    if (userId !== me && role !== 'gm') throw httpError(403, 'Solo el GM quita jugadores')
    const target = storage.campaigns.role(id, userId)
    if (!target) throw httpError(404, 'Ese usuario no está en la campaña')
    if (target === 'gm') throw httpError(400, 'El GM no puede salir de su campaña')
    const pilots = storage.pilots.listByCampaign(id).filter(p => p.ownerId === userId)
    if (pilots.some(inActiveCombat)) throw httpError(409, userId === me ? 'Tu PJ tiene un combate en curso: vas a poder salir cuando termine' : 'Jugador con combate en curso, finalice para quitarlo')
    storage.campaigns.removePlayer(id, userId)
    combat.dropMember(id, userId, pilots.map(p => p.id))
    table.dropMember(id, userId)
    reply.status(204).send()
  })
  // Pregenerados disponibles para los miembros
  app.get('/api/campaigns/:id/pregens', async (req) => {
    const id = (req.params as any).id
    if (!storage.campaigns.role(id, owner(req))) throw httpError(404, 'Campaña no encontrada')
    return storage.pilots.listByCampaign(id).filter(r => r.pregenState === 'available').map(pilotSummary)
  })
  // El jugador lleva a la campaña un personaje suyo que no tenga campaña
  app.post('/api/campaigns/:id/assign-pilot', async (req) => {
    const id = (req.params as any).id, pilotId = String((req.body as any)?.pilotId ?? '')
    const c = storage.campaigns.get(id); if (!c || !storage.campaigns.role(id, owner(req))) throw httpError(404, 'Campaña no encontrada')
    const rec = storage.pilots.get(pilotId, owner(req)); if (!rec) throw httpError(404, 'Piloto no encontrado')
    if (rec.rulesetId !== c.rulesetId) throw httpError(400, `La campaña usa el ruleset ${c.rulesetId}`)
    if (!storage.pilots.assignCampaign(pilotId, owner(req), id)) throw httpError(409, 'Ese piloto ya está en una campaña')
    return { id: pilotId, campaignId: id }
  })
  /** Entrega un pregenerado a un jugador: recibe una copia propia y el original queda desactivado. */
  const givePregen = (campaignId: string, pilotId: string, userId: string) => {
    const src = storage.pilots.getAny(pilotId)
    if (!src || src.campaignId !== campaignId || src.pregenState !== 'available') throw httpError(404, 'Pregenerado no disponible')
    if (!storage.pilots.setPregenState(pilotId, 'available', 'claimed')) throw httpError(409, 'Otro jugador ya tomó ese pregenerado')
    return storage.pilots.create({ rulesetId: src.rulesetId, ownerId: userId, name: src.name, data: structuredClone(src.data), campaignId })
  }
  // El GM le asigna un pregenerado a un jugador
  app.post('/api/campaigns/:id/assign-pregen', async (req, reply) => {
    const id = (req.params as any).id, b: any = req.body ?? {}, userId = String(b.userId ?? '')
    if (storage.campaigns.role(id, owner(req)) !== 'gm') throw httpError(403, 'Solo el GM asigna pregenerados')
    if (storage.campaigns.role(id, userId) !== 'player') throw httpError(400, 'Ese usuario no es jugador de la campaña')
    const rec = givePregen(id, String(b.pilotId ?? ''), userId)
    reply.status(201); return { id: rec.id, campaignId: id }
  })
  // El GM vuelve a dejar disponible un pregenerado ya tomado (la copia del jugador no cambia)
  app.post('/api/campaigns/:id/release-pregen', async (req) => {
    const id = (req.params as any).id, pilotId = String((req.body as any)?.pilotId ?? '')
    if (storage.campaigns.role(id, owner(req)) !== 'gm') throw httpError(403, 'Solo el GM libera pregenerados')
    if (storage.pilots.getAny(pilotId)?.campaignId !== id || !storage.pilots.setPregenState(pilotId, 'claimed', 'available')) throw httpError(404, 'Pregenerado no encontrado')
    return { id: pilotId, campaignId: id }
  })
  // El GM pasa un personaje suyo de la campaña a pregenerado, o deja de ofrecerlo para manejarlo él
  app.post('/api/campaigns/:id/set-pregen', async (req) => {
    const id = (req.params as any).id, b: any = req.body ?? {}, pilotId = String(b.pilotId ?? '')
    if (storage.campaigns.role(id, owner(req)) !== 'gm') throw httpError(403, 'Solo el GM cambia los pregenerados')
    if (typeof b.pregen !== 'boolean') throw httpError(400, 'Falta indicar si es pregenerado')
    const rec = storage.pilots.get(pilotId, owner(req))
    if (!rec || rec.campaignId !== id) throw httpError(404, 'Ese personaje no es del GM en esta campaña')
    if (inActiveCombat(rec)) throw httpError(409, 'PJ con combate en curso, finalice para cambiarlo')
    if (!(b.pregen ? storage.pilots.setPregenState(pilotId, null, 'available') : storage.pilots.setPregenState(pilotId, 'available', null))) throw httpError(409, 'El personaje ya cambió de estado; actualizá la lista')
    return { id: pilotId, campaignId: id }
  })
  // El jugador toma un pregenerado
  app.post('/api/campaigns/:id/claim-pregen', async (req, reply) => {
    const id = (req.params as any).id, pilotId = String((req.body as any)?.pilotId ?? '')
    if (storage.campaigns.role(id, owner(req)) !== 'player') throw httpError(403, 'Solo los jugadores toman pregenerados')
    const rec = givePregen(id, pilotId, owner(req))
    reply.status(201); return { id: rec.id, campaignId: id }
  })
  app.get('/api/roster', async (req) => storage.pilots.list(owner(req), 'lancer', campaignScope(req, 'member')).flatMap(r => {
    const v = validatePilot(r.data as PilotData, pc)
    return v.mechs.map((m: any) => ({
      pilotId: r.id, pilot: pilotName(r.data), licenseLevel: r.data.licenseLevel, mechId: m.mechId, name: m.name, active: r.data.activeMechId === m.mechId,
      frame: m.frame ? { id: m.frame.id, name: m.frame.name, source: m.frame.source, mechtype: m.frame.mechtype } : null,
      stats: m.stats, sp: m.sp, errors: m.issues.filter((i: any) => i.level === 'error').length, pending: m.issues.filter((i: any) => i.level === 'pending').length
    }))
  }))

  const publicDir = fileURLToPath(new URL('../public', import.meta.url))
  // La raíz lleva al inicio (que a su vez manda al login si no hay sesión)
  app.get('/', async (_req, reply) => reply.redirect('/home.html'))
  if (existsSync(publicDir)) await app.register(fastifyStatic, { root: publicDir, index: false })
  return { app, catalog }
}
