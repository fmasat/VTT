import { describe, expect, it } from 'vitest'
import { seededRng } from '@vtt/core'
import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { buildApp } from '../src/app'
import { login } from './helpers'

const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex')

async function table() {
  const storage = createSqliteStorage(':memory:')
  const { app } = await buildApp({ storage, rng: seededRng(3) })
  const gm = await login(app, 'gm_t'), ana = await login(app, 'ana_t'), beto = await login(app, 'beto_t'), outsider = await login(app, 'otro_t')
  const c = (await gm.inject({ method: 'POST', url: '/api/campaigns', payload: { name: 'Mesa', rulesetId: 'lancer' } })).json()
  for (const p of [ana, beto]) await p.inject({ method: 'POST', url: '/api/campaigns/join', payload: { code: c.joinCode } })
  return { app, storage, gm, ana, beto, outsider, c, done: async () => { await app.close(); storage.close() } }
}

describe('Chat de mesa', () => {
  it('mensajes a la mesa, susurros privados y tiradas en el servidor', async () => {
    const { gm, ana, beto, outsider, c, done } = await table()
    const post = (who: any, payload: any) => who.inject({ method: 'POST', url: `/api/campaigns/${c.id}/chat`, payload })
    expect((await post(ana, { text: 'Hola mesa' })).statusCode).toBe(201)
    expect((await post(ana, { text: 'Solo para el GM', to: 'gm' })).json()).toMatchObject({ toUserId: gm.user.id, kind: 'chat' })
    expect((await post(beto, { text: '/gm tengo una idea' })).json()).toMatchObject({ toUserId: gm.user.id, text: 'tengo una idea' })
    const roll = (await post(beto, { text: '/r 2d6+3 ataque' })).json()
    expect(roll).toMatchObject({ kind: 'roll', text: 'ataque' })
    expect(roll.data.total).toBe(roll.data.terms[0].kept.reduce((a: number, b: number) => a + b, 0) + 3)
    expect((await post(beto, { text: '/r 500d6' })).statusCode).toBe(400)
    expect((await post(beto, { text: 'x', to: outsider.user.id })).statusCode).toBe(400)
    expect((await post(outsider, { text: 'intruso' })).statusCode).toBe(404)
    const seen = async (who: any) => (await who.inject(`/api/campaigns/${c.id}/chat`)).json().map((m: any) => m.text)
    expect(await seen(gm)).toEqual(['Hola mesa', 'Solo para el GM', 'tengo una idea', 'ataque'])
    expect(await seen(ana)).toEqual(['Hola mesa', 'Solo para el GM', 'ataque'])      // no ve el susurro de Beto
    expect(await seen(beto)).toEqual(['Hola mesa', 'tengo una idea', 'ataque'])     // no ve el de Ana
    const after = (await gm.inject(`/api/campaigns/${c.id}/chat`)).json()[1].seq
    expect((await gm.inject(`/api/campaigns/${c.id}/chat?after=${after}`)).json()).toHaveLength(2)
    await done()
  })
})

describe('Journal y handouts', () => {
  it('visibilidad por entrada, notas privadas, imagen y handout mostrado a la mesa', async () => {
    const { gm, ana, beto, c, done } = await table()
    const secret = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/journal`, payload: { title: 'Plan del villano', body: '**secreto**', folder: 'PNJ' } })).json()
    expect(secret.visibility).toBe('gm')
    const note = (await ana.inject({ method: 'POST', url: `/api/campaigns/${c.id}/journal`, payload: { title: 'Mi nota' } })).json()
    expect(note.visibility).toBe('owner')
    expect((await ana.inject({ method: 'POST', url: `/api/campaigns/${c.id}/journal`, payload: { title: 'x', visibility: 'gm' } })).statusCode).toBe(403)
    const titles = async (who: any) => (await who.inject(`/api/campaigns/${c.id}/journal`)).json().map((e: any) => e.title).sort()
    expect(await titles(gm)).toEqual(['Plan del villano'])           // el GM no lee las notas privadas
    expect(await titles(ana)).toEqual(['Mi nota'])
    expect((await beto.inject(`/api/journal/${secret.id}`)).statusCode).toBe(404)
    expect((await beto.inject({ method: 'PUT', url: `/api/journal/${note.id}`, payload: { title: 'hack' } })).statusCode).toBe(404)
    // imagen y handout
    expect((await gm.inject({ method: 'PUT', url: `/api/journal/${secret.id}/image`, headers: { 'content-type': 'image/png' }, payload: png })).json().image.mime).toBe('image/png')
    expect((await beto.inject({ method: 'POST', url: `/api/journal/${secret.id}/show` })).statusCode).toBe(404)
    const shown = await gm.inject({ method: 'POST', url: `/api/journal/${secret.id}/show` })
    expect(shown.json().visibility).toBe('all')
    expect((await beto.inject(`/api/journal/${secret.id}/image`)).statusCode).toBe(200)
    expect((await beto.inject(`/api/campaigns/${c.id}/chat`)).json().at(-1)).toMatchObject({ kind: 'system', text: 'Handout: Plan del villano' })
    // vínculos solo a documentos de la campaña
    expect((await gm.inject({ method: 'PUT', url: `/api/journal/${secret.id}`, payload: { links: { mapId: 'no-existe' } } })).statusCode).toBe(400)
    // al borrar la campaña se borra el journal
    expect((await gm.inject({ method: 'DELETE', url: `/api/campaigns/${c.id}` })).statusCode).toBe(204)
    expect((await gm.inject(`/api/journal/${secret.id}`)).statusCode).toBe(404)
    await done()
  })

  it('el journal viaja con la campaña exportada (sin las notas privadas de los jugadores)', async () => {
    const { gm, ana, c, done } = await table()
    const e = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/journal`, payload: { title: 'Briefing', body: 'Misión 1', visibility: 'all' } })).json()
    await gm.inject({ method: 'PUT', url: `/api/journal/${e.id}/image`, headers: { 'content-type': 'image/png' }, payload: png })
    await ana.inject({ method: 'POST', url: `/api/campaigns/${c.id}/journal`, payload: { title: 'Privada de Ana' } })
    const bundle = (await gm.inject(`/api/campaigns/${c.id}/export`)).json()
    expect(bundle.journal.map((j: any) => j.title)).toEqual(['Briefing'])
    const imp = (await gm.inject({ method: 'POST', url: '/api/campaigns/import', payload: { bundle } })).json()
    expect(imp.created.journal).toBe(1)
    const list = (await gm.inject(`/api/campaigns/${imp.campaign.id}/journal`)).json()
    expect(list).toEqual([expect.objectContaining({ title: 'Briefing', hasImage: true, visibility: 'all' })])
    await done()
  })
})

describe('Macros y compendio', () => {
  it('macros por usuario validadas en el servidor', async () => {
    const { gm, ana, done } = await table()
    const put = (who: any, macros: any) => who.inject({ method: 'PUT', url: '/api/me/macros', payload: { macros } })
    expect((await put(gm, [{ name: 'Daño', kind: 'roll', expr: '2d6+' }])).statusCode).toBe(400)
    expect((await put(gm, [{ name: 'X', kind: 'check', skill: 'luck' }])).statusCode).toBe(400)
    const ok = (await put(gm, [{ name: 'Daño', kind: 'roll', expr: '2d6+3' }, { name: 'Agi', kind: 'check', skill: 'agi', target: 12 }, { name: 'Hola', kind: 'chat', text: 'hola' }])).json()
    expect(ok.map((m: any) => m.kind)).toEqual(['roll', 'check', 'chat'])
    expect((await gm.inject('/api/me/macros')).json()).toHaveLength(3)
    expect((await ana.inject('/api/me/macros')).json()).toEqual([])   // son de cada usuario
    await done()
  })
  it('el compendio indexa contenido de PJ, NPC y encuentros, y las reglas citadas con página', async () => {
    const { gm, done } = await table()
    const c = (await gm.inject('/api/lancer/compendium')).json()
    const kinds = new Set(c.items.map((x: any) => x.kind))
    for (const k of ['Frame', 'Arma', 'Sistema', 'Talento', 'Tag', 'Clase NPC', 'Template', 'Sitrep']) expect(kinds.has(k), k).toBe(true)
    const everest = c.items.find((x: any) => /everest/i.test(x.name) && x.kind === 'Frame')
    expect((await gm.inject(everest.url)).statusCode).toBe(200)
    expect(c.rules.find((r: any) => r.term === 'BRACE')?.pages).toContain('73')
    await done()
  })
})
