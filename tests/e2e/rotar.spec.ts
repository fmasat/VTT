import { expect, test } from '@playwright/test'
import { collectErrors, firstCombat, importSample, register } from './helpers'

test('girar tokens: tecla R, Shift + R y menú; el giro se guarda y el registro no se llena', async ({ page }) => {
  const errs = collectErrors(page)
  await register(page)
  const camp = await importSample(page), id = await firstCombat(page, camp.id)
  const units = async () => (await page.evaluate(async (i) => (await fetch(`/api/combats/${i}`)).json(), id)).view
  const v0 = await units()
  const one = v0.combatants.find((c: any) => c.kind === 'pc' && c.cell && c.stats.size === 1)
  const two = v0.combatants.find((c: any) => c.kind === 'npc' && c.cell && c.stats.size === 2)
  const rot = async (c: any) => (await units()).combatants.find((x: any) => x.id === c.id).rotation ?? 0
  await page.goto(`/combat.html?id=${id}&notour=1`)
  await page.waitForFunction(() => !!(window as any).__cellToScreen)
  const at = async (c: any) => { const [x, y] = c.cell.split(',').map(Number); return page.evaluate(([a, b]) => (window as any).__cellToScreen(a, b), [x, y]) }
  await expect(page.locator('.trow').first()).toBeVisible()
  await page.waitForLoadState('networkidle')

  const p = await at(one)
  await page.mouse.click(p.x, p.y)
  await page.screenshot({ path: 'test-results/rotar-antes.png' })
  await page.keyboard.press('r')
  await expect.poll(() => rot(one)).toBe(60)
  await page.keyboard.press('Shift+R')
  await expect.poll(() => rot(one)).toBe(0)
  await page.keyboard.press('Shift+R')
  await expect.poll(() => rot(one)).toBe(300)

  // menú: queda abierto para girar varios pasos; SIZE 2 gira de a 120° (huella triangular)
  const q = await at(two)
  await page.mouse.click(q.x, q.y, { button: 'right' })
  const right = page.getByRole('menuitem', { name: /Girar a la derecha/ })
  await right.click()
  await expect.poll(() => rot(two)).toBe(120)
  await right.click()
  await expect.poll(() => rot(two)).toBe(240)
  await page.keyboard.press('Escape')
  await page.screenshot({ path: 'test-results/rotar-despues.png' })

  const v1 = await units()
  expect(v1.log.length).toBe(v0.log.length)
  expect(v1.combatants.find((c: any) => c.id === one.id).cell).toBe(one.cell)
  expect(errs).toEqual([])
})
