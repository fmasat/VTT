/** Armament Redundancy (Dustgrave p. 72): System Trauma ofrece el botón que evita perder armas y el uso se gasta. */
import { expect, test } from '@playwright/test'
import { collectErrors, importSample, register } from './helpers'

test('Armament Redundancy evita perder armas en System Trauma', async ({ page }) => {
  const errs = collectErrors(page)
  await register(page, 'dust')
  const camp = await importSample(page)
  const api = (path: string, method = 'GET', body?: any) => page.evaluate(async ([p, m, b]) => {
    const r = await fetch(p as string, { method: m as string, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined })
    return { status: r.status, body: await r.json().catch(() => null) as any }
  }, [path, method, body] as const)
  const pilots = (await api(`/api/campaigns/${camp.id}/pilots`)).body, pilotId = (Array.isArray(pilots) ? pilots : pilots.pilots)[0].id
  const p = (await api(`/api/pilots/${pilotId}`)).body, data = p.data ?? p
  const mech = data.mechs.find((m: any) => m.id === data.activeMechId) ?? data.mechs[0]
  Object.assign(mech, { frameId: 'mf_standard_pattern_i_everest', weapons: [{ mount: 'm0', slot: 0, id: 'mw_assault_rifle' }], systems: ['ms_armament_redundancy'], loadouts: undefined, condition: undefined })
  expect((await api(`/api/pilots/${pilotId}`, 'PUT', data)).status).toBeLessThan(300)
  const id = (await api(`/api/campaigns/${camp.id}/combats`, 'POST', { autoPlace: false, pilotIds: [pilotId], name: 'E2E Dustgrave' })).body.id
  const act = async (action: any, dice?: number[]) => {
    const v = (await api(`/api/combats/${id}`)).body.combat.version
    const r = await api(`/api/combats/${id}/actions`, 'POST', { version: v, ...(dice ? { dice, askDice: true } : { autoDice: true }), action })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
  }
  const pc = async () => (await api(`/api/combats/${id}`)).body.view.combatants.find((c: any) => c.kind === 'pc')
  await act({ type: 'start' })
  const c = await pc()
  await act({ type: 'damage', id: c.id, parts: [{ type: 'Kinetic', amount: c.hp, ap: true }] }, [3, 2]) // System Trauma → montaje
  await page.goto(`/combat.html?id=${id}&notour=1`)
  await page.locator('.trow', { hasText: c.name }).first().click()
  await page.getByRole('button', { name: 'Armament Redundancy: no perder armas' }).first().click()
  await expect(page.getByRole('button', { name: 'Armament Redundancy: no perder armas' })).toHaveCount(0)
  const after = await pc()
  expect(after.weapons.some((w: any) => w.destroyed)).toBe(false)
  expect(after.systems.find((s: any) => s.id === 'ms_armament_redundancy').uses).toBe(0)
  expect(errs).toEqual([])
})
