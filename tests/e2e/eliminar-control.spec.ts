import { expect, test } from '@playwright/test'
import { collectErrors, importSample, register } from './helpers'

const shot = async (page: any, name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${name}.png`, fullPage: true }) }

test('el GM elimina desde las listas, asigna pregenerados y da control de un PJ', async ({ page, browser }) => {
  const errs = collectErrors(page)
  await register(page, 'gm')
  const c = await importSample(page)
  const ctx = await browser.newContext(), pl = await ctx.newPage()
  const name = await register(pl, 'jug')
  await pl.evaluate(async (code) => { await fetch('/api/campaigns/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) }) }, c.joinCode)

  const tab = (t: string) => page.goto(`/campaign.html?id=${c.id}&tab=${t}&notour=1`)
  // asignar un pregenerado (copia de Oda)
  await page.evaluate(async (id) => {
    const list = await (await fetch('/api/pilots?campaign=' + id)).json(), oda = await (await fetch('/api/pilots/' + list.find((p: any) => p.name === 'Oda').id)).json()
    await fetch('/api/pilots?campaign=' + id, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...oda.data, callsign: 'Q' }) })
  }, c.id)
  await tab('party')
  const free = page.locator('.maprow', { has: page.locator('select') }).first()
  await expect(free).toBeVisible()
  const who = (await free.locator('strong').evaluate(e => e.firstChild!.textContent))!
  let msg = ''
  page.once('dialog', d => { msg = d.message(); d.accept() })
  await free.locator('select').selectOption({ label: name })
  await expect(page.getByRole('button', { name: 'Liberar' })).toHaveCount(1)
  expect(msg).toContain(who)
  await expect(page.locator('.maprow', { hasText: name + ' ·' })).toHaveCount(1)
  await shot(page, 'personajes')

  // dar control en un combate nuevo con ese PJ
  const combatId = await page.evaluate(async (id) => (await (await fetch(`/api/campaigns/${id}/combats`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Control' }) })).json()).id, c.id)
  await page.evaluate(async (id) => { await fetch(`/api/combats/${id}/actions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: 1, action: { type: 'start' } }) }) }, combatId)
  await page.goto(`/combat.html?id=${combatId}&notour=1`)
  await page.locator('.trow', { hasText: who }).first().click()
  const box = page.locator('fieldset.share')
  await expect(box).toBeVisible()
  await box.getByLabel('Todos los jugadores').check()
  await expect(box.getByLabel('Todos los jugadores')).toBeChecked()
  await shot(page, 'control')

  // con el combate en curso no se puede eliminar el PJ
  await tab('party')
  const mine = page.locator('.maprow', { hasText: name + ' ·' })
  page.once('dialog', d => d.accept())
  await mine.getByRole('button', { name: 'Eliminar' }).click()
  await expect(page.locator('#toast')).toHaveText('PJ con combate en curso, finalice para eliminar')

  await tab('combats')
  const row = page.locator('.maprow', { hasText: 'Control' })
  page.once('dialog', d => { msg = d.message(); d.accept() })
  await row.getByRole('button', { name: 'Eliminar' }).click()
  await expect(row).toHaveCount(0)
  expect(msg).toContain('en curso')

  await tab('party')
  page.once('dialog', d => { msg = d.message(); d.accept() })
  await mine.getByRole('button', { name: 'Eliminar' }).click()
  await expect(mine).toHaveCount(0)
  expect(msg).toContain('lo conserva')

  await tab('enc')
  const encs = page.locator('.maprow')
  await expect(encs.first()).toBeVisible()
  const n = await encs.count()
  await shot(page, 'encuentros')
  page.once('dialog', d => d.accept())
  await encs.first().getByRole('button', { name: 'Eliminar' }).click()
  await expect(encs).toHaveCount(n - 1)
  expect(errs).toEqual([])
  await ctx.close()
})
