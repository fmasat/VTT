import { expect, test } from '@playwright/test'
import { collectErrors, importSample, register } from './helpers'

/** Píxeles del mapa (dentro del hex de una celda) que tienen exactamente el color pedido. */
const countColor = ([cell, rgb]: [{ c: number; r: number }, number[]]) => {
  const cv = document.querySelector<HTMLCanvasElement>('canvas#board, canvas')!, b = cv.getBoundingClientRect(), k = cv.width / b.width
  const w = window as any, p = w.__cellToScreen(cell.c, cell.r), q = w.__cellToScreen(cell.c + 1, cell.r), R = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / 2 * k)
  const d = cv.getContext('2d')!.getImageData(Math.round((p.x - b.left) * k) - R, Math.round((p.y - b.top) * k) - R, R * 2, R * 2).data
  let n = 0
  for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - rgb[0]) + Math.abs(d[i + 1] - rgb[1]) + Math.abs(d[i + 2] - rgb[2]) < 6) n++
  return n
}
const LILA = [0xc5, 0x8c, 0xff], AMARILLO = [0xff, 0xd8, 0x29]

test('el marco del token distingue ULTRA (lila) y ELITE (amarillo), y el marcador no muestra null', async ({ page }, info) => {
  const errs = collectErrors(page)
  await register(page)
  const camp = await importSample(page)
  const api = (path: string, method = 'GET', body?: any) => page.evaluate(async ([p, m, b]) => {
    const r = await fetch(p as string, { method: m as string, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined })
    return { status: r.status, body: await r.json().catch(() => null) }
  }, [path, method, body] as const)
  const unit = (name: string, templateIds: string[]) => ({ id: crypto.randomUUID(), classId: 'npcc_assault', name, tier: 1, templateIds, optionalFeatureIds: [], side: 'enemy' })
  const units = [unit('COMUN', []), unit('ELITE', ['npct_elite']), unit('ULTRA', ['npct_veteran', 'npct_ultra'])]
  const enc = await api(`/api/encounters?campaign=${camp.id}`, 'POST', { name: 'Marcos', playerCount: 4, sitrepId: 'encombat_sitrep_12_king_of_the_hill', units })
  expect(enc.status, JSON.stringify(enc.body)).toBe(201)
  const maps = (await api(`/api/campaigns/${camp.id}/maps`)).body
  const cb = await api(`/api/campaigns/${camp.id}/combats`, 'POST', { encounterId: enc.body.id, mapId: (maps.maps ?? maps)[0].id, pilotIds: [], autoPlace: false, name: 'Marcos' })
  expect(cb.status, JSON.stringify(cb.body)).toBe(201)
  const id = cb.body.id
  const act = async (action: any) => {
    const v = await api(`/api/combats/${id}`)
    const r = await api(`/api/combats/${id}/actions`, 'POST', { version: v.body.combat.version, autoDice: true, action })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
  }
  const cs = (await api(`/api/combats/${id}`)).body.view.combatants
  // pegados entre sí: el marco se tiene que ver aunque haya un vecino
  const cells: Record<string, { c: number; r: number }> = { COMUN: { c: 4, r: 4 }, ELITE: { c: 5, r: 4 }, ULTRA: { c: 6, r: 4 } }
  for (const c of cs) await act({ type: 'place', id: c.id, cell: `${cells[c.name].c},${cells[c.name].r}` })
  await act({ type: 'start' })
  await page.goto(`/combat.html?id=${id}&notour=1`)
  await expect(page.locator('#score')).toContainText('EF')
  await expect(page.locator('#score')).not.toContainText(/null|undefined/i)
  const count = (n: string, rgb: number[]) => page.evaluate(countColor, [cells[n], rgb] as [{ c: number; r: number }, number[]])
  await expect.poll(() => count('ULTRA', LILA)).toBeGreaterThan(60)
  await page.screenshot({ path: info.outputPath('marcos.png') })
  expect(await count('ELITE', AMARILLO)).toBeGreaterThan(60)
  expect(await count('ELITE', LILA)).toBeLessThan(20)
  expect(await count('ULTRA', AMARILLO)).toBeLessThan(20)
  expect(await count('COMUN', LILA)).toBe(0)
  expect(await count('COMUN', AMARILLO)).toBeLessThan(20)
  // un jugador los distingue a la vista, sin SCAN; el resto de los templates sigue oculto
  for (const c of cs) await act({ type: 'reveal', id: c.id, revealed: true })
  const other = await (await page.context().browser()!.newContext()).newPage(), errs2 = collectErrors(other)
  await register(other, 'jug')
  await other.evaluate(async (code) => fetch('/api/campaigns/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) }), camp.joinCode)
  await other.goto(`/combat.html?id=${id}&notour=1`)
  const pcount = (n: string, rgb: number[]) => other.evaluate(countColor, [cells[n], rgb] as [{ c: number; r: number }, number[]])
  await expect.poll(() => pcount('ULTRA', LILA)).toBeGreaterThan(60)
  expect(await pcount('ELITE', AMARILLO)).toBeGreaterThan(60)
  const seen = await other.evaluate(async (i) => (await (await fetch(`/api/combats/${i}`)).json()).view.combatants, id)
  const u = seen.find((c: any) => c.name === 'ULTRA')
  expect(u.ref.templateIds).toEqual(['npct_ultra'])
  expect(u.hp).toBeNull()
  expect(errs2).toEqual([])
  expect(errs).toEqual([])
})
