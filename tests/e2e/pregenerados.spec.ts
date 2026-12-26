import { expect, test } from '@playwright/test'
import { collectErrors, importSample, register } from './helpers'

test('un personaje del GM pasa a pregenerado y un jugador que entra lo toma', async ({ page, browser }) => {
  const errs = collectErrors(page)
  await register(page, 'gm')
  const c = await importSample(page)
  await page.evaluate(async (id) => {
    const post = (url: string, body: any) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const list = await (await fetch('/api/pilots?campaign=' + id)).json(), oda = await (await fetch('/api/pilots/' + list.find((p: any) => p.name === 'Oda').id)).json()
    const crash = await (await post('/api/pilots?campaign=' + id, { ...oda.data, callsign: 'Crash' })).json()
    await post(`/api/campaigns/${id}/set-pregen`, { pilotId: crash.id, pregen: false })
  }, c.id)
  await page.goto(`/campaign.html?id=${c.id}&tab=party&notour=1`)
  const row = page.locator('.maprow', { hasText: 'Crash' })
  await expect(row).toContainText('lo manejás vos')
  page.on('dialog', d => d.accept())
  await row.getByRole('button', { name: 'Pasar a pregenerado' }).click()
  await expect(row.locator('select')).toBeVisible()
  await expect(row.getByRole('button', { name: 'Manejarlo yo' })).toBeVisible()
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/pregenerados.png`, fullPage: true })

  const pl = await (await browser.newContext()).newPage()
  await register(pl, 'jug')
  await pl.evaluate(async (code) => { await fetch('/api/campaigns/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) }) }, c.joinCode)
  await pl.goto(`/campaign.html?id=${c.id}&tab=mine&notour=1`)
  await pl.locator('.crow', { hasText: 'Crash' }).getByRole('button', { name: 'Tomar' }).click()
  await pl.waitForURL(/open=/)
  await page.reload()
  await expect(page.locator('.maprow', { hasText: 'Pregenerado tomado' }).filter({ hasText: 'Crash' })).toHaveCount(1)
  expect(errs).toEqual([])
})
