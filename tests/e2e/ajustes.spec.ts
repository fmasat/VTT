import { expect, test } from '@playwright/test'
import { collectErrors, firstCombat, importSample, register } from './helpers'

test('ajustes: tema claro, menús en inglés y juego en español', async ({ page }) => {
  const errs = collectErrors(page)
  await register(page)
  const c = await importSample(page)
  await page.goto(`/campaign.html?id=${c.id}&notour=1`)
  await page.getByRole('button', { name: 'Ajustes' }).click()
  const dlg = page.locator('dialog.settings-dlg')
  await dlg.locator('select[name=theme]').selectOption('light')
  await dlg.locator('select[name=ui]').selectOption('en')
  await Promise.all([page.waitForEvent('load'), dlg.getByRole('button', { name: 'Guardar' }).click()])
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Members' })).toBeVisible()
  await page.screenshot({ path: 'test-results/ajustes-campana.png' })
  // El ajuste queda en el servidor: sigue al usuario
  expect(await page.evaluate(async () => (await (await fetch('/api/me/settings')).json()))).toMatchObject({ theme: 'light', ui: 'en', game: 'es', saved: true })
  // Combate: idioma de juego (español) aunque los menús estén en inglés
  const cb = await firstCombat(page, c.id)
  await page.goto(`/combat.html?id=${cb}&notour=1`)
  await expect(page.getByRole('tab', { name: 'Registro' })).toBeVisible()
  await page.screenshot({ path: 'test-results/ajustes-combate-es.png' })
  // Juego en inglés: el registro y los botones del combate pasan a inglés
  await page.evaluate(async () => { await fetch('/api/me/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ game: 'en' }) }); localStorage.setItem('vtt-settings', JSON.stringify({ theme: 'light', ui: 'en', game: 'en' })) })
  await page.reload()
  await expect(page.getByRole('tab', { name: 'Log' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Sheet' })).toBeVisible()
  await page.screenshot({ path: 'test-results/ajustes-combate-en.png' })
  expect(errs).toEqual([])
})
