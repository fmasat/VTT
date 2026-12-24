import { expect, test } from '@playwright/test'
import { collectErrors, importSample, register } from './helpers'

test('mapas: renombrar desde el editor y eliminar desde la lista', async ({ page }) => {
  const errs = collectErrors(page)
  await register(page, 'mapas')
  const c = await importSample(page)
  const combats = await page.evaluate(async (id) => (await fetch(`/api/campaigns/${id}/combats`)).json(), c.id)
  const id = await page.evaluate(async (cid) => (await (await fetch(`/api/campaigns/${cid}/maps`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json()).id, c.id)

  await page.goto(`/maps.html?id=${id}`)
  const rename = page.getByRole('button', { name: 'Renombrar' }), input = page.locator('#map-name'), title = page.locator('#title')
  await rename.click(); await input.fill('Descartado'); await input.press('Escape')
  await expect(title).toContainText('Mapa sin nombre')
  await expect(page.locator('#btn-save')).toBeDisabled()
  await rename.click(); await input.fill('Puerto Hércules'); await input.press('Enter')
  await expect(title).toContainText('Puerto Hércules')
  await page.locator('#btn-save').click()
  await expect(page.locator('#status')).toHaveText('Guardado')
  await rename.click(); await input.fill('Puerto Norte'); await input.press('Control+s') // confirma y guarda
  await expect(title).toContainText('Puerto Norte')
  await expect(page.locator('#status')).toHaveText('Guardado')

  await page.goto(`/campaign.html?id=${c.id}&tab=maps&notour=1`)
  const row = page.locator('.maprow', { hasText: 'Puerto Norte' })
  await expect(row).toHaveCount(1)
  // visibilidad con un clic: dos cambios seguidos (la versión se actualiza) y queda guardado
  const vis = row.locator('.vis')
  await expect(vis).toHaveText('Oculto')
  await vis.click(); await expect(vis).toHaveText('Visible')
  await vis.click(); await expect(vis).toHaveText('Oculto')
  await vis.click(); await expect(vis).toHaveText('Visible')
  await page.reload()
  await expect(vis).toHaveText('Visible')
  page.once('dialog', d => d.dismiss())
  await row.getByRole('button', { name: 'Eliminar' }).click()
  await expect(row.getByRole('button', { name: 'Eliminar' })).toBeEnabled()
  await expect(row).toHaveCount(1)
  let msg = ''
  page.once('dialog', d => { msg = d.message(); d.accept() })
  await row.getByRole('button', { name: 'Eliminar' }).click()
  await expect(row).toHaveCount(0)
  expect(msg).toContain('Puerto Norte')
  expect(msg).not.toContain('sin mapa')

  // un mapa en uso avisa qué combates quedan sin él, y el combate sigue abriendo
  const used = combats.find((x: any) => x.mapId)
  expect(used).toBeTruthy()
  page.once('dialog', d => { msg = d.message(); d.accept() })
  const usedRow = page.locator('.maprow', { has: page.locator(`a[href="maps.html?id=${used.mapId}"]`) })
  await usedRow.getByRole('button', { name: 'Eliminar' }).click()
  await expect(usedRow).toHaveCount(0)
  expect(msg).toContain(used.name)
  await page.goto(`/combat.html?id=${used.id}`)
  await expect(page.locator('body')).toContainText(used.name)
  expect(errs).toEqual([])
})
