import { describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { buildApp } from '../src/app'
import { pruneBackups, runBackup } from '../src/backup'
import { loadConfig } from '../src/config'
import { login } from './helpers'

const fresh = async (o: any = {}) => { const storage = createSqliteStorage(':memory:'); const { app } = await buildApp({ storage, ...o }); return { storage, app } }

describe('Endurecimiento del servidor', () => {
  it('manda encabezados de seguridad con CSP sin scripts en línea', async () => {
    const { app, storage } = await fresh()
    const r = await app.inject('/login.html')
    const csp = String(r.headers['content-security-policy'])
    expect(csp).toContain("script-src 'self'")
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).not.toContain('upgrade-insecure-requests')
    expect(r.headers['x-content-type-options']).toBe('nosniff')
    expect(r.headers['strict-transport-security']).toBeUndefined()   // sin HTTPS no se manda HSTS
    // ninguna página tiene scripts en línea (la CSP los bloquearía)
    for (const page of ['login', 'home', 'campaign', 'play', 'combat', 'maps', 'pilots', 'index']) {
      const html = (await app.inject(`/${page}.html`)).body
      expect(html, page).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/)
    }
    await app.close(); storage.close()
  })

  it('los errores 500 no muestran detalles internos', async () => {
    const { app, storage } = await fresh()
    app.get('/api/boom', async () => { throw new Error('SQLITE_CORRUPT: detalle interno') })
    const u = await login(app)
    const r = await u.inject('/api/boom')
    expect(r.statusCode).toBe(500)
    expect(r.json().error).toBe('Error interno del servidor')
    expect(r.body).not.toContain('SQLITE')
    await app.close(); storage.close()
  })

  it('limita el registro de cuentas por IP', async () => {
    const { app, storage } = await fresh({ rateLimit: true })
    const codes: number[] = []
    for (let i = 0; i < 12; i++) codes.push((await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: `u${i}x`, password: 'password123' } })).statusCode)
    expect(codes.slice(0, 10).every(c => c === 201)).toBe(true)
    expect(codes[10]).toBe(429)
    await app.close(); storage.close()
  })

  it('con trustProxy y secureCookies la cookie sale Secure y se manda HSTS', async () => {
    const { app, storage } = await fresh({ trustProxy: true, secureCookies: true })
    const r = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'segura', password: 'password123' } })
    expect(String(r.headers['set-cookie'])).toContain('Secure')
    expect(r.headers['strict-transport-security']).toBeDefined()
    await app.close(); storage.close()
  })

  it('rechaza archivos de campaña mal formados sin crear nada', async () => {
    const { app, storage } = await fresh()
    const u = await login(app)
    const bad = { format: 'vtt-campaign', version: 1, campaign: { rulesetId: 'lancer', name: 'X' }, pilots: [{ id: 'p1', name: 'A' }] }   // falta data
    const r = await u.inject({ method: 'POST', url: '/api/campaigns/import', payload: { bundle: bad } })
    expect(r.statusCode).toBe(400); expect(r.json().error).toMatch(/mal formado/)
    const dup = { format: 'vtt-campaign', version: 1, campaign: { rulesetId: 'lancer' }, maps: [{ id: 'm', data: {} }, { id: 'm', data: {} }] }
    expect((await u.inject({ method: 'POST', url: '/api/campaigns/import', payload: { bundle: dup } })).statusCode).toBe(400)
    const badEnc = { format: 'vtt-campaign', version: 1, campaign: { rulesetId: 'lancer' }, encounters: [{ id: 'e', name: 'Malo', data: { licenseLevel: 99 } }] }
    const r3 = await u.inject({ method: 'POST', url: '/api/campaigns/import', payload: { bundle: badEnc } })
    expect(r3.statusCode).toBe(400); expect(r3.json().error).toMatch(/Encuentro Malo/)
    expect((await u.inject('/api/campaigns')).json()).toEqual([])
    await app.close(); storage.close()
  })

  it('enlace de voz: solo el GM, solo http(s)', async () => {
    const { app, storage } = await fresh()
    const gm = await login(app, 'gmv'), pl = await login(app, 'plv')
    const c = (await gm.inject({ method: 'POST', url: '/api/campaigns', payload: { name: 'Voz', rulesetId: 'lancer' } })).json()
    await pl.inject({ method: 'POST', url: '/api/campaigns/join', payload: { code: c.joinCode } })
    expect((await pl.inject({ method: 'PUT', url: `/api/campaigns/${c.id}/voice`, payload: { url: 'https://discord.gg/abc' } })).statusCode).toBe(403)
    expect((await gm.inject({ method: 'PUT', url: `/api/campaigns/${c.id}/voice`, payload: { url: 'javascript:alert(1)' } })).statusCode).toBe(400)
    expect((await gm.inject({ method: 'PUT', url: `/api/campaigns/${c.id}/voice`, payload: { url: 'https://discord.gg/abc' } })).json().voiceUrl).toBe('https://discord.gg/abc')
    expect((await pl.inject(`/api/campaigns/${c.id}`)).json().voiceUrl).toBe('https://discord.gg/abc')
    expect((await gm.inject({ method: 'PUT', url: `/api/campaigns/${c.id}/voice`, payload: { url: '' } })).json().voiceUrl).toBeNull()
    await app.close(); storage.close()
  })

  it('direcciones de la red local con QR (requiere sesión)', async () => {
    const { app, storage } = await fresh({ port: 3000 })
    expect((await app.inject('/api/server/lan')).statusCode).toBe(401)
    const u = await login(app)
    const r = (await u.inject('/api/server/lan?code=abc234')).json()
    for (const a of r.addresses) { expect(a.url).toMatch(/^http:\/\/[\d.]+:3000\/home\.html\?join=ABC234$/); expect(a.qr).toContain('<svg') }
    await app.close(); storage.close()
  })
})

describe('Backups', () => {
  it('copia la base y las imágenes, y conserva solo las últimas', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vtt-bk-'))
    const db = join(dir, 'data', 'vtt.sqlite'), assets = join(dir, 'data', 'assets'), out = join(dir, 'backups')
    const storage = createSqliteStorage(db, { blobDir: assets })
    storage.blobs.put('map-1', new Uint8Array([1, 2, 3]))
    let t = Date.parse('2026-12-01T10:00:00Z')
    for (let i = 0; i < 4; i++) await runBackup({ storage, dir: out, blobDir: assets, keep: 3, now: () => new Date(t += 3600_000) })
    const list = readdirSync(out).sort()
    expect(list).toHaveLength(3)
    expect(list[0]).toBe('vtt-20261201-120000')
    expect(existsSync(join(out, list[2], 'vtt.sqlite'))).toBe(true)
    expect(existsSync(join(out, list[2], 'assets', 'map-1'))).toBe(true)
    // la copia se abre y tiene el contenido
    const copy = createSqliteStorage(join(out, list[2], 'vtt.sqlite'))
    expect(copy.users.count()).toBe(0); copy.close()
    storage.close()
    mkdirSync(join(dir, 'x')); writeFileSync(join(dir, 'x', 'otro.txt'), '')
    expect(pruneBackups(join(dir, 'x'), 1)).toEqual([])   // no toca archivos que no son copias
  })

  it('configuración por entorno', () => {
    const c = loadConfig({ VTT_DB: '/datos/vtt.sqlite', VTT_TRUST_PROXY: '1', VTT_BACKUP_KEEP: '5', VTT_BACKUPS: 'no' } as any)
    expect(c).toMatchObject({ trustProxy: true, secureCookies: false, rateLimit: true, blobDir: '/datos/assets', backups: { enabled: false, keep: 5, dir: '/datos/backups' } })
  })
})
