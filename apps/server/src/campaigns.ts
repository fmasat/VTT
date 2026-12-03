/**
 * Autenticación (usuario y contraseña) y Campaign Management.
 * - Sesión en cookie HttpOnly; el servidor guarda solo el hash del token.
 * - Todas las rutas /api/* exigen sesión salvo /api/auth/* y /api/health.
 * - Permisos de campaña (GM / jugador) se verifican aquí, en el servidor.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import QRCode from 'qrcode'
import { AuthError, generateJoinCode, newRecoveryCodes, newTotpSecret, normalizeJoinCode, otpauthUri, verifyPassword, verifyTotp, type AuthProvider, type AuthSession, type AuthUser, type CampaignRole, type Storage } from '@vtt/core'

declare module 'fastify' { interface FastifyRequest { user: AuthUser } }

/** Rulesets disponibles y la pantalla de cada módulo dentro del ruleset. El Core no los conoce: se registran acá. */
export const RULESETS = [
  { id: 'lancer', name: 'Lancer', routes: { characterCreation: '/pilots.html', encounters: '/index.html' } }
] as const
export const rulesetInfo = (id: string) => RULESETS.find(r => r.id === id)

const COOKIE = 'vtt_session'
const PUBLIC_API = ['/api/auth/', '/api/health']

function readCookie(header: string | undefined, name: string) {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('='); if (i < 0) continue
    if (part.slice(0, i).trim() === name) { try { return decodeURIComponent(part.slice(i + 1).trim()) } catch { return undefined } }
  }
  return undefined
}

/** Acepta solo http(s) (nada de javascript: ni data:). Vacío → null. */
export function normalizeVoiceUrl(raw: unknown): string | null {
  const v = String(raw ?? '').trim()
  if (!v) return null
  let u: URL
  try { u = new URL(v) } catch { throw new AuthError(400, 'El enlace de voz no es una dirección válida') }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new AuthError(400, 'El enlace de voz tiene que empezar con https://')
  if (v.length > 500) throw new AuthError(400, 'El enlace de voz es demasiado largo')
  return u.toString()
}

/** Límite simple de intentos fallidos de login (en memoria): 10 cada 15 minutos por IP+usuario. */
const MAX_FAILS = 10, WINDOW_MS = 15 * 60_000
function loginLimiter() {
  const fails = new Map<string, { n: number; since: number }>()
  return {
    check(key: string) {
      const f = fails.get(key)
      if (f && Date.now() - f.since > WINDOW_MS) fails.delete(key)
      else if (f && f.n >= MAX_FAILS) throw new AuthError(429, 'Demasiados intentos fallidos. Probá de nuevo en unos minutos.')
    },
    fail(key: string) { const f = fails.get(key); if (f) f.n++; else fails.set(key, { n: 1, since: Date.now() }) },
    ok(key: string) { fails.delete(key) }
  }
}

export function registerAuthAndCampaigns(app: FastifyInstance, deps: { storage: Storage; auth: AuthProvider; httpError: (code: number, msg: string) => Error; secureCookies?: boolean }) {
  const { storage, auth, httpError } = deps
  const limiter = loginLimiter()

  const setSession = (req: FastifyRequest, reply: any, s: AuthSession) => {
    const secure = deps.secureCookies || req.protocol === 'https' ? '; Secure' : ''
    reply.header('Set-Cookie', `${COOKIE}=${encodeURIComponent(s.token)}; Path=/; HttpOnly; SameSite=Lax; Expires=${new Date(s.expiresAt).toUTCString()}${secure}`)
  }
  const clearSession = (reply: any) => reply.header('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`)

  // ---- guardia: resuelve el usuario de la sesión
  app.decorateRequest('user', null as any)
  app.addHook('onRequest', async (req, reply) => {
    const path = req.url.split('?')[0]
    if (!path.startsWith('/api/') || PUBLIC_API.some(p => path.startsWith(p))) return
    const user = auth.authenticate(readCookie(req.headers.cookie, COOKIE))
    if (!user) { reply.status(401).send({ error: 'Necesitás iniciar sesión' }); return reply }
    req.user = user
  })

  // ---- auth
  // Límite propio (además del general): crear cuentas en masa es el abuso típico de un servidor expuesto.
  app.post('/api/auth/register', { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (req, reply) => {
    const b: any = req.body ?? {}
    const firstUser = storage.users.count() === 0
    const s = await auth.register({ username: b.username, password: b.password, displayName: b.displayName })
    // El primer usuario hereda lo guardado antes del login (dueño 'local')
    if (firstUser) { storage.encounters.reassignOwner('local', s.user.id); storage.pilots.reassignOwner('local', s.user.id) }
    setSession(req, reply, s); reply.status(201); return { user: s.user }
  })
  app.post('/api/auth/login', async (req, reply) => {
    const b: any = req.body ?? {}
    const key = `${req.ip}|${String(b.username ?? '').toLowerCase()}`
    limiter.check(key)
    try { const s = await auth.login(b.username, b.password, b.code ? String(b.code) : undefined); limiter.ok(key); setSession(req, reply, s); return { user: s.user } }
    catch (e) { if (e instanceof AuthError && e.statusCode === 401 && !e.need2fa) limiter.fail(key); throw e }
  })
  app.post('/api/auth/logout', async (req, reply) => { auth.logout(readCookie(req.headers.cookie, COOKIE)); clearSession(reply); reply.status(204).send() })
  app.get('/api/auth/me', async (req, reply) => {
    const user = auth.authenticate(readCookie(req.headers.cookie, COOKIE))
    if (!user) { reply.status(401); return { error: 'Sin sesión' } }
    return { user }
  })

  // ---- segundo factor (TOTP), opcional por usuario
  app.get('/api/auth/2fa', async (req, reply) => {
    const user = auth.authenticate(readCookie(req.headers.cookie, COOKIE)); if (!user) { reply.status(401); return { error: 'Sin sesión' } }
    const tf = storage.users.getTwoFactor(user.id); return { enabled: tf.enabled, recoveryLeft: tf.enabled ? tf.recovery.length : 0 }
  })
  const me2 = (req: FastifyRequest) => { const u = auth.authenticate(readCookie(req.headers.cookie, COOKIE)); if (!u) throw new AuthError(401, 'Necesitás iniciar sesión'); return u }
  app.post('/api/auth/2fa/setup', async (req) => {
    const u = me2(req), tf = storage.users.getTwoFactor(u.id)
    if (tf.enabled) throw new AuthError(409, 'El segundo factor ya está activo')
    const secret = newTotpSecret(), uri = otpauthUri(secret, u.username)
    storage.users.setTwoFactor(u.id, { secret, enabled: false, recovery: [] })
    return { secret, uri, qr: await QRCode.toString(uri, { type: 'svg', margin: 1, width: 200 }) }
  })
  app.post('/api/auth/2fa/enable', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (req) => {
    const u = me2(req), tf = storage.users.getTwoFactor(u.id)
    if (tf.enabled) throw new AuthError(409, 'El segundo factor ya está activo')
    if (!tf.secret || !verifyTotp(tf.secret, String((req.body as any)?.code ?? ''))) throw new AuthError(400, 'El código no coincide. Revisá la hora del teléfono y probá con el código nuevo.')
    const { codes, hashes } = newRecoveryCodes()
    storage.users.setTwoFactor(u.id, { secret: tf.secret, enabled: true, recovery: hashes })
    return { enabled: true, recoveryCodes: codes }
  })
  app.post('/api/auth/2fa/disable', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (req) => {
    const u = me2(req), b: any = req.body ?? {}
    const rec = storage.users.findByUsername(u.username)
    if (!rec || !(await verifyPassword(String(b.password ?? ''), rec.passwordHash))) throw new AuthError(400, 'Contraseña incorrecta')
    if (!(auth as any).checkSecondFactor?.(u.id, String(b.code ?? ''))) throw new AuthError(400, 'Código de verificación incorrecto')
    storage.users.setTwoFactor(u.id, { secret: null, enabled: false, recovery: [] })
    return { enabled: false }
  })

  // ---- rulesets y campañas
  app.get('/api/rulesets', async () => RULESETS)

  const view = (c: any, role: CampaignRole) => ({
    id: c.id, name: c.name, rulesetId: c.rulesetId, ruleset: rulesetInfo(c.rulesetId) ?? null, role, createdAt: c.createdAt,
    voiceUrl: c.voiceUrl ?? null,
    ...(role === 'gm' ? { joinCode: c.joinCode } : {})
  })
  const uniqueCode = () => { for (let i = 0; i < 20; i++) { const c = generateJoinCode(); if (!storage.campaigns.findByCode(c)) return c } throw httpError(500, 'No se pudo generar un código único') }

  app.get('/api/campaigns', async (req) => storage.campaigns.listForUser(req.user.id).map(c => view(c, c.role)))
  app.post('/api/campaigns', async (req, reply) => {
    const b: any = req.body ?? {}
    const name = String(b.name ?? '').trim().slice(0, 80)
    if (!name) throw httpError(400, 'La campaña necesita un nombre')
    if (!rulesetInfo(b.rulesetId)) throw httpError(400, 'Ruleset desconocido')
    const c = storage.campaigns.create({ name, rulesetId: b.rulesetId, ownerId: req.user.id, joinCode: uniqueCode() })
    reply.status(201); return view(c, 'gm')
  })
  // Solo el GM. Borra encuentros, mapas, combates y pregenerados; los personajes de jugadores quedan sueltos.
  app.delete('/api/campaigns/:id', async (req, reply) => {
    const c = storage.campaigns.get((req.params as any).id)
    const role = c && storage.campaigns.role(c.id, req.user.id)
    if (!c || !role) throw httpError(404, 'Campaña no encontrada')
    if (role !== 'gm') throw httpError(403, 'Solo el GM puede eliminar la campaña')
    const mapIds = storage.maps.listByCampaign(c.id).map(m => m.id)
    const journalIds = storage.journal.listByCampaign(c.id).map(e => e.id)
    const res = storage.campaigns.delete(c.id)
    for (const m of mapIds) storage.blobs.delete(`map-${m}`)
    for (const j of journalIds) storage.blobs.delete(`journal-${j}`)
    for (const p of res?.deletedPilotIds ?? []) {
      const idx = storage.blobs.get(`pilot-art-index-${p}`)
      if (idx) { try { for (const slot of Object.keys(JSON.parse(Buffer.from(idx).toString()))) storage.blobs.delete(`pilot-art-${p}-${slot}`) } catch { /* índice ilegible */ } storage.blobs.delete(`pilot-art-index-${p}`) }
    }
    reply.status(204).send()
  })
  // Enlace de voz de la mesa (Discord, Jitsi…): solo el GM lo cambia; vacío lo borra.
  app.put('/api/campaigns/:id/voice', async (req) => {
    const c = storage.campaigns.get((req.params as any).id)
    const role = c && storage.campaigns.role(c.id, req.user.id)
    if (!c || !role) throw httpError(404, 'Campaña no encontrada')
    if (role !== 'gm') throw httpError(403, 'Solo el GM cambia el enlace de voz')
    const url = normalizeVoiceUrl((req.body as any)?.url)
    storage.campaigns.setVoiceUrl(c.id, url)
    return { voiceUrl: url }
  })
  app.post('/api/campaigns/join', async (req) => {
    const code = normalizeJoinCode((req.body as any)?.code)
    const c = code.length === 6 ? storage.campaigns.findByCode(code) : undefined
    if (!c) throw httpError(404, 'No existe una campaña con ese código')
    const current = storage.campaigns.role(c.id, req.user.id)
    if (!current) storage.campaigns.addMember(c.id, req.user.id, 'player')
    const role = current ?? 'player'
    // El jugador elige personaje (nuevo, uno suyo sin campaña o un pregenerado); el GM va a su campaña
    const redirect = role === 'gm' ? `/campaign.html?id=${c.id}` : `/campaign.html?id=${c.id}&choose=1`
    return { campaign: view(c, role), alreadyMember: !!current, redirect }
  })
  app.get('/api/campaigns/:id', async (req) => {
    const c = storage.campaigns.get((req.params as any).id)
    const role = c && storage.campaigns.role(c.id, req.user.id)
    if (!c || !role) throw httpError(404, 'Campaña no encontrada')
    return { ...view(c, role), members: storage.campaigns.members(c.id).map(m => ({ userId: m.userId, displayName: m.displayName, username: m.username, role: m.role, joinedAt: m.joinedAt })) }
  })

  /**
   * Alcance de campaña para documentos (encuentros, pilotos) desde `?campaign=`.
   * Devuelve undefined si no se pidió campaña y null con `?campaign=none` (solo documentos sueltos).
   * Verifica membresía, rol y que el ruleset coincida.
   */
  function campaignScope(req: FastifyRequest, need: 'gm' | 'member', rulesetId?: string): string | null | undefined {
    const id = (req.query as any)?.campaign
    if (!id) return undefined
    if (id === 'none') return null
    const c = storage.campaigns.get(String(id)), role = c && storage.campaigns.role(c.id, req.user.id)
    if (!c || !role) throw httpError(404, 'Campaña no encontrada')
    if (need === 'gm' && role !== 'gm') throw httpError(403, 'Solo el GM de la campaña puede hacer esto')
    if (rulesetId && c.rulesetId !== rulesetId) throw httpError(400, `La campaña usa el ruleset ${c.rulesetId}`)
    return c.id
  }

  return { campaignScope }
}
