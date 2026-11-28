import { describe, expect, it } from 'vitest'
import { deflateSync } from 'node:zlib'
import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { buildApp } from '../src/app'
import { sniffImage } from '../src/maps'
import { login } from './helpers'

/** PNG mínimo válido de w x h (una sola fila de bytes en cero por línea). */
function png(w: number, h: number) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.alloc((w + 1) * h))), chunk('IEND', Buffer.alloc(0))])
}

async function setup() {
  const storage = createSqliteStorage(':memory:')
  const { app } = await buildApp({ storage })
  const gm = await login(app, 'gm1'), player = await login(app, 'jugador1'), outsider = await login(app, 'ajeno1')
  const c = (await gm.inject({ method: 'POST', url: '/api/campaigns', payload: { name: 'Cielo Roto', rulesetId: 'lancer' } })).json()
  await player.inject({ method: 'POST', url: '/api/campaigns/join', payload: { code: c.joinCode } })
  return { app, storage, gm, player, outsider, c, done: async () => { await app.close(); storage.close() } }
}

describe('Map Engine: API', () => {
  it('detecta tipo y tamaño reales de la imagen', () => {
    expect(sniffImage(png(640, 480))).toEqual({ mime: 'image/png', width: 640, height: 480 })
    expect(sniffImage(Buffer.from('no soy una imagen, aunque diga image/png'))).toBeNull()
  })

  it('el GM crea mapas con los valores del ruleset; jugadores y ajenos no', async () => {
    const { gm, player, outsider, c, done } = await setup()
    const prof = (await gm.inject('/api/rulesets/lancer/map-profile')).json()
    expect(prof.zoneTypes.map((z: any) => z.id)).toContain('adz')
    expect(prof.marks.every((m: any) => m.source)).toBe(true)
    expect(prof.structure).toMatchObject({ enabled: true, statsSource: expect.stringContaining('p. 67') })

    const r = await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/maps`, payload: { name: 'Ruinas de Hercynia' } })
    expect(r.statusCode).toBe(201)
    expect(r.json()).toMatchObject({ name: 'Ruinas de Hercynia', visibleToPlayers: false, grid: { type: 'hex', cols: 30, rows: 20 } })
    expect((await player.inject({ method: 'POST', url: `/api/campaigns/${c.id}/maps`, payload: { name: 'x' } })).statusCode).toBe(403)
    expect((await outsider.inject(`/api/campaigns/${c.id}/maps`)).statusCode).toBe(404)
    expect((await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/maps`, payload: { name: 'x', grid: { type: 'triangular' } } })).statusCode).toBe(400)
    const full = (await gm.inject(`/api/maps/${r.json().id}`)).json()
    expect(full.role).toBe('gm'); expect(full.profile.rulesetId).toBe('lancer'); expect(full.map.data.grid.scale).toEqual({ value: 1, unit: 'hex' })
    expect((await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/maps`, payload: { name: 'x', grid: { type: 'square' } } })).statusCode).toBe(400) // Lancer: solo hex
    await done()
  })

  it('edición con control de versión, validación del ruleset y vínculo con encuentros de la campaña', async () => {
    const { gm, player, c, done } = await setup()
    const id = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/maps`, payload: { name: 'M' } })).json().id
    const { map } = (await gm.inject(`/api/maps/${id}`)).json()
    const data = { ...map.data, terrain: { '2,3': { marks: ['hard_cover'], elevation: 2 }, '4,4': { marks: [], structure: 3 } }, zones: [{ type: 'adz', cells: ['0,0', '1,0'] }] }

    const ok = await gm.inject({ method: 'PUT', url: `/api/maps/${id}`, payload: { version: map.version, data, name: 'M2' } })
    expect(ok.statusCode).toBe(200); expect(ok.json().map.version).toBe(2); expect(ok.json().map.data.terrain['4,4']).toEqual({ marks: [], structure: 3 }); expect(ok.json().map.data.zones[0].label).toBe('ADZ')
    // versión vieja → conflicto (otra pestaña / otro GM)
    expect((await gm.inject({ method: 'PUT', url: `/api/maps/${id}`, payload: { version: 1, name: 'pisa' } })).statusCode).toBe(409)
    expect((await gm.inject({ method: 'PUT', url: `/api/maps/${id}`, payload: { name: 'sin versión' } })).statusCode).toBe(400)
    // marcas de otro sistema → 400
    expect((await gm.inject({ method: 'PUT', url: `/api/maps/${id}`, payload: { version: 2, data: { ...data, terrain: { '1,1': { marks: ['blocked'] } } } } })).statusCode).toBe(400)
    // el fondo no se puede inventar desde el PUT
    const fake = await gm.inject({ method: 'PUT', url: `/api/maps/${id}`, payload: { version: 2, data: { ...data, background: { width: 9, height: 9, mime: 'image/png' } } } })
    expect(fake.json().map.data.background).toBeNull()
    // encuentro: solo de la misma campaña
    const suelto = (await gm.inject({ method: 'POST', url: '/api/encounters', payload: { name: 'Suelto', licenseLevel: 1, playerCount: 4, units: [] } })).json()
    expect((await gm.inject({ method: 'PUT', url: `/api/maps/${id}`, payload: { version: 3, data: { ...data, encounterId: suelto.id } } })).statusCode).toBe(400)
    const enc = (await gm.inject({ method: 'POST', url: `/api/encounters?campaign=${c.id}`, payload: { name: 'Emboscada', licenseLevel: 1, playerCount: 4, units: [] } })).json()
    const linked = await gm.inject({ method: 'PUT', url: `/api/maps/${id}`, payload: { version: 3, data: { ...data, encounterId: enc.id } } })
    expect(linked.json().map.encounterName).toBe('Emboscada')
    expect((await gm.inject(`/api/campaigns/${c.id}/maps`)).json()[0].encounter).toEqual({ id: enc.id, name: 'Emboscada' })
    expect((await player.inject({ method: 'PUT', url: `/api/maps/${id}`, payload: { version: 4, name: 'hack' } })).statusCode).toBe(404) // no visible aún
    await done()
  })

  it('los jugadores solo ven mapas visibles y sin lo marcado solo GM', async () => {
    const { gm, player, c, done } = await setup()
    const id = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/maps`, payload: { name: 'Secreto' } })).json().id
    expect((await player.inject(`/api/campaigns/${c.id}/maps`)).json()).toEqual([])
    expect((await player.inject(`/api/maps/${id}`)).statusCode).toBe(404)

    const { map } = (await gm.inject(`/api/maps/${id}`)).json()
    const data = {
      ...map.data, layers: { ...map.data.layers, terrain: { visible: true, gmOnly: true } }, terrain: { '1,1': { marks: ['dangerous'] } },
      zones: [{ type: 'adz', cells: ['0,0'] }, { type: 'iz', cells: ['5,5'], gmOnly: true }],
      notes: [{ cell: '3,3', text: 'Minas acá' }, { cell: '4,4', text: 'Cartel visible', gmOnly: false }]
    }
    await gm.inject({ method: 'PUT', url: `/api/maps/${id}`, payload: { version: map.version, data, visibleToPlayers: true } })
    const list = (await player.inject(`/api/campaigns/${c.id}/maps`)).json()
    expect(list).toHaveLength(1); expect(list[0].encounter).toBeUndefined()
    const seen = (await player.inject(`/api/maps/${id}`)).json()
    expect(seen.role).toBe('player')
    expect(seen.map.data.terrain).toEqual({})
    expect(seen.map.data.zones.map((z: any) => z.type)).toEqual(['adz'])
    expect(seen.map.data.notes.map((n: any) => n.text)).toEqual(['Cartel visible'])
    expect((await player.inject({ method: 'PUT', url: `/api/maps/${id}`, payload: { version: 2, name: 'hack' } })).statusCode).toBe(403)
    expect((await player.inject({ method: 'DELETE', url: `/api/maps/${id}` })).statusCode).toBe(403)
    await done()
  })

  it('imagen de fondo: subida, tipos inválidos, acceso por permisos y borrado', async () => {
    const { gm, player, outsider, c, storage, done } = await setup()
    const id = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/maps`, payload: { name: 'Con fondo' } })).json().id
    const up = (body: Buffer, type = 'image/png', who = gm) => who.inject({ method: 'PUT', url: `/api/maps/${id}/background`, headers: { 'content-type': type }, payload: body })

    expect((await up(Buffer.from('esto no es un PNG, solo texto'), 'image/png')).statusCode).toBe(415)
    expect((await up(png(10, 10), 'image/png', player)).statusCode).toBe(404)
    const r = await up(png(1200, 800))
    expect(r.statusCode).toBe(200); expect(r.json().map.data.background).toMatchObject({ width: 1200, height: 800, mime: 'image/png' })

    const img = await gm.inject(`/api/maps/${id}/background`)
    expect(img.statusCode).toBe(200); expect(img.headers['content-type']).toBe('image/png'); expect(img.rawPayload.length).toBe(png(1200, 800).length)
    expect((await player.inject(`/api/maps/${id}/background`)).statusCode).toBe(404) // mapa oculto
    expect((await outsider.inject(`/api/maps/${id}/background`)).statusCode).toBe(404)

    let { map } = (await gm.inject(`/api/maps/${id}`)).json()
    await gm.inject({ method: 'PUT', url: `/api/maps/${id}`, payload: { version: map.version, visibleToPlayers: true } })
    expect((await player.inject(`/api/maps/${id}/background`)).statusCode).toBe(200)
    map = (await gm.inject(`/api/maps/${id}`)).json().map
    await gm.inject({ method: 'PUT', url: `/api/maps/${id}`, payload: { version: map.version, data: { ...map.data, layers: { ...map.data.layers, background: { visible: true, gmOnly: true } } } } })
    expect((await player.inject(`/api/maps/${id}/background`)).statusCode).toBe(404) // fondo solo GM

    expect((await gm.inject({ method: 'DELETE', url: `/api/maps/${id}/background` })).json().map.data.background).toBeNull()
    expect(storage.blobs.get(`map-${id}`)).toBeUndefined()
    await up(png(20, 20))
    expect((await gm.inject({ method: 'DELETE', url: `/api/maps/${id}` })).statusCode).toBe(204)
    expect(storage.blobs.get(`map-${id}`)).toBeUndefined()
    expect((await gm.inject(`/api/maps/${id}`)).statusCode).toBe(404)
    await done()
  })

  it('sirve la geometría compartida para el navegador', async () => {
    const { gm, done } = await setup()
    const r = await gm.inject('/lib/map-geometry.js')
    expect(r.statusCode).toBe(200); expect(r.headers['content-type']).toContain('javascript'); expect(r.body).toContain('export function cellAt')
    await done()
  })
})
