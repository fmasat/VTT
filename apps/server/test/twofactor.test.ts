import { describe, expect, it } from 'vitest'
import { base32Decode, base32Encode, totpCode, verifyTotp } from '@vtt/core'
import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { buildApp } from '../src/app'
import { login } from './helpers'

describe('TOTP (RFC 6238)', () => {
  it('coincide con el vector de prueba del RFC y tolera ±30 s', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'))
    expect(secret).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
    expect(base32Decode(secret).toString()).toBe('12345678901234567890')
    expect(totpCode(secret, 59_000)).toBe('287082')            // RFC 6238, T = 59 s (8 dígitos 94287082)
    expect(totpCode(secret, 1111111109_000)).toBe('081804')   // T = 1111111109 s (07081804)
    expect(verifyTotp(secret, '287082', 59_000 + 25_000)).toBe(true)
    expect(verifyTotp(secret, '287082', 59_000 + 95_000)).toBe(false)
    expect(verifyTotp(secret, 'abc')).toBe(false)
  })
})

describe('Verificación en dos pasos', () => {
  it('activar, ingresar con código o recuperación, y desactivar', async () => {
    const storage = createSqliteStorage(':memory:')
    const { app } = await buildApp({ storage })
    const u = await login(app, 'seguro2fa')
    const setup = (await u.inject({ method: 'POST', url: '/api/auth/2fa/setup' })).json()
    expect(setup.uri).toMatch(/^otpauth:\/\/totp\/VTT:seguro2fa\?secret=/); expect(setup.qr).toContain('<svg')
    expect((await u.inject({ method: 'POST', url: '/api/auth/2fa/enable', payload: { code: '000000' } })).statusCode).toBe(400)
    const en = (await u.inject({ method: 'POST', url: '/api/auth/2fa/enable', payload: { code: totpCode(setup.secret) } })).json()
    expect(en.recoveryCodes).toHaveLength(8)
    const tryLogin = (payload: any) => app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'seguro2fa', password: 'password123', ...payload } })
    const r1 = await tryLogin({}); expect(r1.statusCode).toBe(401); expect(r1.json().need2fa).toBe(true)
    expect((await tryLogin({ code: '123456' })).statusCode).toBe(401)
    expect((await tryLogin({ code: totpCode(setup.secret) })).statusCode).toBe(200)
    // código de recuperación: sirve una sola vez
    expect((await tryLogin({ code: en.recoveryCodes[0] })).statusCode).toBe(200)
    expect((await tryLogin({ code: en.recoveryCodes[0] })).statusCode).toBe(401)
    expect((await u.inject('/api/auth/2fa')).json()).toEqual({ enabled: true, recoveryLeft: 7 })
    expect((await u.inject({ method: 'POST', url: '/api/auth/2fa/disable', payload: { password: 'mal', code: totpCode(setup.secret) } })).statusCode).toBe(400)
    expect((await u.inject({ method: 'POST', url: '/api/auth/2fa/disable', payload: { password: 'password123', code: totpCode(setup.secret) } })).json().enabled).toBe(false)
    expect((await tryLogin({})).statusCode).toBe(200)
    await app.close(); storage.close()
  })
})
