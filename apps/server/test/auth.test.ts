import { describe, expect, it } from 'vitest'
import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { PasswordAuth, hashToken } from '@vtt/core'
import { buildApp } from '../src/app'
import { login } from './helpers'

const fresh = async () => { const storage = createSqliteStorage(':memory:'); const { app } = await buildApp({ storage }); return { storage, app } }

describe('login con usuario y contraseña', () => {
  it('la API exige sesión; health, auth y páginas estáticas son públicas; / lleva al inicio', async () => {
    const { app, storage } = await fresh()
    expect((await app.inject('/api/encounters')).statusCode).toBe(401)
    expect((await app.inject('/api/lancer/classes')).statusCode).toBe(401)
    expect((await app.inject('/api/health')).statusCode).toBe(200)
    expect((await app.inject('/api/auth/me')).statusCode).toBe(401)
    expect((await app.inject('/login.html')).statusCode).toBe(200)
    const root = await app.inject('/'); expect(root.statusCode).toBe(302); expect(root.headers.location).toBe('/home.html')
    await app.close(); storage.close()
  })

  it('registro, validaciones, login, me y logout', async () => {
    const { app, storage } = await fresh()
    const reg = (payload: any) => app.inject({ method: 'POST', url: '/api/auth/register', payload })
    expect((await reg({ username: 'ab', password: 'password123' })).statusCode).toBe(400)
    expect((await reg({ username: 'franco', password: 'corta' })).statusCode).toBe(400)
    const ok = await reg({ username: 'Franco', password: 'password123', displayName: 'Franco M.' })
    expect(ok.statusCode).toBe(201)
    const cookie = String(ok.headers['set-cookie'])
    expect(cookie).toContain('HttpOnly'); expect(cookie).toContain('SameSite=Lax')
    expect((await reg({ username: 'franco', password: 'password123' })).statusCode).toBe(409) // sin distinguir mayúsculas

    // la contraseña no se guarda en claro
    const rec = storage.users.findByUsername('franco')!
    expect(rec.passwordHash).toMatch(/^scrypt\$/); expect(rec.passwordHash).not.toContain('password123')

    const bad = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'franco', password: 'otra-cosa' } })
    expect(bad.statusCode).toBe(401)
    expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'nadie', password: 'otra-cosa' } })).json().error).toBe(bad.json().error)

    const s = await login(app, 'franco', 'password123')
    const me = (await s.inject('/api/auth/me')).json(); expect(me.user.displayName).toBe('Franco M.')
    expect((await s.inject('/api/encounters')).statusCode).toBe(200)
    expect((await s.inject({ method: 'POST', url: '/api/auth/logout' })).statusCode).toBe(204)
    expect((await s.inject('/api/encounters')).statusCode).toBe(401)
    await app.close(); storage.close()
  })

  it('bloquea tras 10 intentos fallidos', async () => {
    const { app, storage } = await fresh()
    await login(app, 'victima', 'password123')
    const attempt = () => app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'victima', password: 'incorrecta' } })
    for (let i = 0; i < 10; i++) expect((await attempt()).statusCode).toBe(401)
    expect((await attempt()).statusCode).toBe(429)
    expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'victima', password: 'password123' } })).statusCode).toBe(429)
    await app.close(); storage.close()
  })

  it('las sesiones vencen y se guarda solo el hash del token', async () => {
    const storage = createSqliteStorage(':memory:')
    let now = new Date('2026-01-01T00:00:00Z')
    const auth = new PasswordAuth(storage.users, storage.sessions, () => now)
    const s = await auth.register({ username: 'gm1', password: 'password123' })
    expect(storage.sessions.find(s.token)).toBeUndefined()
    expect(storage.sessions.find(hashToken(s.token))).toBeDefined()
    expect(auth.authenticate(s.token)?.username).toBe('gm1')
    now = new Date('2026-02-15T00:00:00Z') // > 30 días
    expect(auth.authenticate(s.token)).toBeUndefined()
    storage.close()
  })
})

describe('campañas: crear y unirse', () => {
  it('flujo completo GM / jugador con permisos', async () => {
    const { app, storage } = await fresh()
    const gm = await login(app, 'gm_lea', 'password123')
    const player = await login(app, 'piloto', 'password123')
    const outsider = await login(app, 'otro', 'password123')

    expect((await gm.inject('/api/rulesets')).json().map((r: any) => r.id)).toContain('lancer')
    expect((await gm.inject({ method: 'POST', url: '/api/campaigns', payload: { name: 'X', rulesetId: 'nope' } })).statusCode).toBe(400)
    expect((await gm.inject({ method: 'POST', url: '/api/campaigns', payload: { name: '  ', rulesetId: 'lancer' } })).statusCode).toBe(400)
    const c = (await gm.inject({ method: 'POST', url: '/api/campaigns', payload: { name: 'Cielo Roto', rulesetId: 'lancer' } })).json()
    expect(c.role).toBe('gm'); expect(c.joinCode).toMatch(/^[A-Z2-9]{6}$/)

    // el GM crea un encuentro dentro de la campaña
    const enc = await gm.inject({ method: 'POST', url: `/api/encounters?campaign=${c.id}`, payload: { name: 'Emboscada', licenseLevel: 1, playerCount: 4, units: [] } })
    expect(enc.statusCode).toBe(201); expect(enc.json().campaignId).toBe(c.id)
    await gm.inject({ method: 'POST', url: '/api/encounters', payload: { name: 'Suelto', licenseLevel: 1, playerCount: 4, units: [] } })
    expect((await gm.inject(`/api/encounters?campaign=${c.id}`)).json().map((e: any) => e.name)).toEqual(['Emboscada'])

    // unirse: código con minúsculas/guiones; redirige a creación de personaje del ruleset
    expect((await player.inject({ method: 'POST', url: '/api/campaigns/join', payload: { code: 'ZZZZZZ' } })).statusCode).toBe(404)
    const typed = c.joinCode.toLowerCase().slice(0, 3) + '-' + c.joinCode.toLowerCase().slice(3)
    const j = (await player.inject({ method: 'POST', url: '/api/campaigns/join', payload: { code: typed } })).json()
    expect(j.redirect).toBe(`/campaign.html?id=${c.id}&choose=1`); expect(j.campaign.role).toBe('player'); expect(j.campaign.joinCode).toBeUndefined()
    expect((await player.inject({ method: 'POST', url: '/api/campaigns/join', payload: { code: c.joinCode } })).json().alreadyMember).toBe(true)
    expect((await gm.inject({ method: 'POST', url: '/api/campaigns/join', payload: { code: c.joinCode } })).json().redirect).toBe(`/campaign.html?id=${c.id}`)

    // permisos
    expect((await player.inject(`/api/encounters?campaign=${c.id}`)).statusCode).toBe(403)
    expect((await player.inject({ method: 'POST', url: `/api/encounters?campaign=${c.id}`, payload: { name: 'x', licenseLevel: 1, playerCount: 4, units: [] } })).statusCode).toBe(403)
    expect((await player.inject(`/api/campaigns/${c.id}/pilots`)).statusCode).toBe(403)
    expect((await outsider.inject(`/api/campaigns/${c.id}`)).statusCode).toBe(404)
    expect((await outsider.inject(`/api/pilots?campaign=${c.id}`)).statusCode).toBe(404)
    expect((await player.inject(`/api/campaigns/${c.id}`)).json().joinCode).toBeUndefined()

    // el jugador crea su piloto en la campaña; el GM lo ve en el grupo
    const p = await player.inject({ method: 'POST', url: `/api/pilots?campaign=${c.id}`, payload: { name: 'Taro', callsign: 'Oda', licenseLevel: 0 } })
    expect(p.statusCode).toBe(201); expect(p.json().campaignId).toBe(c.id)
    expect((await player.inject(`/api/pilots?campaign=${c.id}`)).json()).toHaveLength(1)
    const party = (await gm.inject(`/api/campaigns/${c.id}/pilots`)).json()
    expect(party).toHaveLength(1); expect(party[0].player).toBe('piloto')

    // miembros y listado de campañas
    expect((await gm.inject(`/api/campaigns/${c.id}`)).json().members.map((m: any) => m.role)).toEqual(['gm', 'player'])
    expect((await player.inject('/api/campaigns')).json()[0].name).toBe('Cielo Roto')

    // el código es fijo: no hay endpoint para cambiarlo y el original sigue sirviendo
    expect((await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/code` })).statusCode).toBe(404)
    expect((await outsider.inject({ method: 'POST', url: '/api/campaigns/join', payload: { code: c.joinCode } })).statusCode).toBe(200)
    await app.close(); storage.close()
  })
  it('el GM elimina una campaña: se borra su contenido y los personajes de jugadores quedan sueltos', async () => {
    const { app, storage } = await fresh()
    const gm = await login(app, 'gm_del', 'password123'), player = await login(app, 'piloto_del', 'password123')
    const c = (await gm.inject({ method: 'POST', url: '/api/campaigns', payload: { name: 'Borrable', rulesetId: 'lancer' } })).json()
    await player.inject({ method: 'POST', url: '/api/campaigns/join', payload: { code: c.joinCode } })
    expect((await gm.inject({ method: 'POST', url: `/api/encounters?campaign=${c.id}`, payload: { name: 'E', licenseLevel: 1, playerCount: 4, units: [] } })).statusCode).toBe(201)
    expect((await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/maps`, payload: { name: 'M' } })).statusCode).toBe(201)
    const pregen = (await gm.inject({ method: 'POST', url: `/api/pilots?campaign=${c.id}`, payload: { name: 'Pregen' } })).json()
    const mine = (await player.inject({ method: 'POST', url: `/api/pilots?campaign=${c.id}`, payload: { name: 'Mío' } })).json()
    expect((await player.inject({ method: 'DELETE', url: `/api/campaigns/${c.id}` })).statusCode).toBe(403)
    expect((await gm.inject({ method: 'DELETE', url: `/api/campaigns/${c.id}` })).statusCode).toBe(204)
    expect((await gm.inject(`/api/campaigns/${c.id}`)).statusCode).toBe(404)
    expect((await gm.inject('/api/campaigns')).json()).toEqual([])
    expect((await player.inject('/api/campaigns')).json()).toEqual([])
    expect(storage.encounters.listByCampaign(c.id)).toEqual([])
    expect(storage.maps.listByCampaign(c.id)).toEqual([])
    expect(storage.pilots.getAny(pregen.id)).toBeUndefined()
    expect(storage.pilots.getAny(mine.id)?.campaignId).toBeNull()
    expect((await gm.inject({ method: 'DELETE', url: `/api/campaigns/${c.id}` })).statusCode).toBe(404)
    await app.close(); storage.close()
  })
})
