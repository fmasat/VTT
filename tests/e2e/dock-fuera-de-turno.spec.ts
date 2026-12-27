import { expect, test, type Page } from '@playwright/test'
import { collectErrors, firstCombat, importSample, register } from './helpers'

const TABS = ['Movimiento', 'Ataques', 'Tech', 'Activaciones', 'Skills', 'Utilidad']

async function action(page: Page, id: string, a: any) {
  return page.evaluate(async ([id, a]) => {
    const v = await (await fetch(`/api/combats/${id}`)).json()
    const r = await fetch(`/api/combats/${id}/actions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: v.combat.version, autoDice: true, action: a }) })
    return { status: r.status, body: await r.json() }
  }, [id, a] as const)
}
/** Textos de los botones de cada pestaña (sin "GM: reubicar token") y cuántos están habilitados. */
async function readDock(page: Page) {
  const out: Record<string, { labels: string[]; enabled: number }> = {}
  for (const t of TABS) {
    await page.locator('#dock').getByRole('tab', { name: t, exact: true }).click()
    const b = page.locator('#dock .dk-body button').filter({ hasNotText: 'GM: reubicar token' })
    out[t] = { labels: await b.evaluateAll(els => els.map(e => e.firstChild?.textContent ?? '')), enabled: await b.evaluateAll(els => els.filter(e => !(e as HTMLButtonElement).disabled).length) }
  }
  return out
}

test('el dock muestra las acciones fuera del turno, sin poder usarlas', async ({ page }) => {
  const errs = collectErrors(page)
  await register(page)
  const camp = await importSample(page), id = await firstCombat(page, camp.id)
  const view = async () => page.evaluate(async (i) => (await (await fetch(`/api/combats/${i}`)).json()).view, id)
  if ((await view()).phase === 'setup') expect((await action(page, id, { type: 'start' })).status).toBe(200)
  if ((await view()).turn) expect((await action(page, id, { type: 'end_turn' })).status).toBe(200)
  const list = (await view()).combatants.filter((c: any) => c.deployed && c.weapons?.length && !c.statuses.includes('destroyed'))
  const [a, b] = list.filter((c: any) => c.kind === 'pc'), foe = list.find((c: any) => c.kind === 'npc' && c.side === 'hostile')
  expect(a && b && foe).toBeTruthy()

  // sin turno en curso, y con el turno de otro
  await page.goto(`/combat.html?id=${id}&notour=1`)
  const pick = (c: any) => page.locator('.trow', { hasText: c.name }).first().click()
  await pick(a)
  const waiting = await readDock(page)
  expect((await action(page, id, { type: 'start_turn', id: b.id, force: true })).status).toBe(200)
  await expect(page.locator('#dock .dk-unit')).toHaveText(b.name)
  await pick(a)
  await expect(page.locator('#dock .dk-read')).toHaveText('No es su turno')
  const other = await readDock(page)
  await pick(foe)
  await expect(page.locator('#dock .dk-unit')).toHaveText(foe.name)
  const hostile = await readDock(page)
  for (const w of foe.weapons) expect(hostile.Ataques.labels).toContain(w.name)
  if (process.env.SHOT) { await page.locator('#dock').getByRole('tab', { name: 'Ataques', exact: true }).click(); await page.screenshot({ path: process.env.SHOT }) }
  for (const d of [waiting, other, hostile]) for (const t of TABS) { expect(d[t].labels.length, t).toBeGreaterThan(0); expect(d[t].enabled, t).toBe(0) }
  for (const w of a.weapons) expect(other.Ataques.labels).toContain(w.name)

  // en su turno: las mismas acciones, ahora habilitadas
  expect((await action(page, id, { type: 'end_turn' })).status).toBe(200)
  expect((await action(page, id, { type: 'start_turn', id: a.id, force: true })).status).toBe(200)
  await expect(page.locator('#dock').getByRole('button', { name: 'Terminar turno' })).toBeVisible()
  const mine = await readDock(page)
  for (const t of TABS) { expect(mine[t].labels, t).toEqual(other[t].labels); expect(mine[t].enabled, t).toBeGreaterThan(0) }
  expect(errs).toEqual([])
})
