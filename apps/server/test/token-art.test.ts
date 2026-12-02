import { describe, expect, it } from 'vitest'
import { seededRng } from '@vtt/core'
import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { buildApp } from '../src/app'
import { login } from './helpers'

const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex')
const pilot = { name: 'Taro', callsign: 'Oda', licenseLevel: 0, mechs: [{ id: 'raijin', name: 'Raijin', frameId: 'mf_standard_pattern_i_everest', weapons: [], systems: [] }] }

describe('Arte propio de tokens', () => {
  it('el dueño sube arte del mecha; lo ven los de la campaña; el combate lo informa', async () => {
    const storage = createSqliteStorage(':memory:')
    const { app } = await buildApp({ storage, rng: seededRng(1) })
    const gm = await login(app, 'gm1'), player = await login(app, 'jug1'), other = await login(app, 'otro1')
    const c = (await gm.inject({ method: 'POST', url: '/api/campaigns', payload: { name: 'C', rulesetId: 'lancer' } })).json()
    await player.inject({ method: 'POST', url: '/api/campaigns/join', payload: { code: c.joinCode } })
    const pl = (await player.inject({ method: 'POST', url: `/api/pilots?campaign=${c.id}`, payload: pilot })).json()
    const put = await player.inject({ method: 'PUT', url: `/api/pilots/${pl.id}/art/mech:raijin`, headers: { 'content-type': 'image/png' }, payload: png })
    expect(put.statusCode).toBe(200)
    expect(put.json()['mech:raijin'].mime).toBe('image/png')
    expect((await other.inject({ method: 'PUT', url: `/api/pilots/${pl.id}/art/mech:raijin`, headers: { 'content-type': 'image/png' }, payload: png })).statusCode).toBe(404)
    expect((await gm.inject(`/api/pilots/${pl.id}/art/mech:raijin`)).statusCode).toBe(200)
    expect((await other.inject(`/api/pilots/${pl.id}/art/mech:raijin`)).statusCode).toBe(404)
    expect((await player.inject({ method: 'PUT', url: `/api/pilots/${pl.id}/art/bad`, headers: { 'content-type': 'image/png' }, payload: png })).statusCode).toBe(400)
    const cb = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/combats`, payload: {} })).json()
    const full = (await player.inject(`/api/combats/${cb.id}`)).json()
    expect(full.tokenArt[pl.id]['mech:raijin']).toBeTruthy()
    const del = (await player.inject({ method: 'DELETE', url: `/api/pilots/${pl.id}/art/mech:raijin` })).json()
    expect(del).toEqual({})
    await app.close(); storage.close()
  })
})
