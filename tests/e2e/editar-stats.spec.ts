import { expect, test } from '@playwright/test'
import { collectErrors, firstCombat, importSample, register } from './helpers'

test('el GM edita estadísticas a mano en el combate y el editor queda abierto', async ({ page }) => {
  const errs = collectErrors(page)
  await register(page, 'stats')
  const c = await importSample(page), id = await firstCombat(page, c.id)
  await page.goto(`/combat.html?id=${id}&notour=1`)
  await page.locator('.trow').first().click()
  const ed = page.locator('#gm-stats'), grid = page.locator('.cstats')
  await ed.locator('summary').click()
  await ed.getByLabel('EVASION').fill('17'); await ed.getByLabel('EVASION').press('Tab')
  await expect(grid).toContainText('EVASION 17')
  await expect(ed.getByLabel('ARMOR')).toBeVisible()
  await ed.getByLabel('ARMOR').fill('3'); await ed.getByLabel('ARMOR').press('Tab')
  await expect(grid).toContainText('ARMOR 3')
  await ed.getByLabel('SIZE').selectOption('2')
  await expect(grid).toContainText('SIZE 2')
  await expect(ed.getByLabel('SIZE')).toHaveValue('2')
  if (process.env.SHOT) { await ed.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOT}/editar-stats.png` }) }
  await page.reload()
  await page.locator('.trow').first().click()
  await expect(grid).toContainText('EVASION 17')
  expect(errs).toEqual([])
})
