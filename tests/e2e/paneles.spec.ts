import { expect, test } from '@playwright/test'
import { collectErrors, firstCombat, importSample, register } from './helpers'

const SHOTS = process.env.SHOTS

test('combate: minimizar turnos y ficha le deja el espacio al mapa', async ({ page }) => {
  const errs = collectErrors(page)
  await register(page)
  const c = await importSample(page), id = await firstCombat(page, c.id)
  await page.goto(`/combat.html?id=${id}&notour=1`)
  await expect(page.locator('.trow').first()).toBeVisible()
  const width = async () => (await page.locator('#stage').boundingBox())!.width
  const start = await width()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/abiertos.png` })

  await page.getByRole('button', { name: 'Minimizar turnos' }).click()
  await expect(page.locator('#tracker')).toBeHidden()
  await expect.poll(width).toBeCloseTo(start + 250, 0)
  await expect(page.locator('#side')).toBeVisible()
  expect((await page.locator('#side').boundingBox())!.width).toBeCloseTo(370, 0)

  await page.getByRole('button', { name: 'Minimizar ficha' }).click()
  await expect(page.locator('#side')).toBeHidden()
  await expect.poll(width).toBeCloseTo(start + 620, 0)
  await expect.poll(() => page.locator('#canvas').evaluate(e => e.clientWidth)).toBeCloseTo(start + 620, 0)
  await page.waitForTimeout(200)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/minimizados.png` })

  // se recuerda al recargar
  await page.reload()
  await expect(page.locator('#edge-tracker')).toContainText('Turnos')
  await expect(page.locator('#tracker')).toBeHidden()
  await expect(page.locator('#side')).toBeHidden()

  // en pantalla angosta el mapa conserva su ancho
  await page.setViewportSize({ width: 850, height: 900 })
  await expect.poll(width).toBeGreaterThan(780)
  await page.setViewportSize({ width: 1400, height: 900 })

  // si se movió la vista, al abrir un panel el mapa queda quieto en la pantalla
  await page.keyboard.press('+')
  const cellX = () => page.evaluate(() => (window as any).__cellToScreen(3, 3).x as number)
  await page.waitForTimeout(100)
  const x = await cellX()
  await page.getByRole('button', { name: 'Abrir turnos' }).click()
  await expect.poll(width).toBeCloseTo(start + 370, 0)
  await page.waitForTimeout(100)
  expect(Math.abs(await cellX() - x)).toBeLessThan(1.5)
  await page.keyboard.press(']')
  await expect(page.locator('#side')).toBeVisible()
  await expect.poll(width).toBeCloseTo(start, 0)
  expect(errs).toEqual([])
})
