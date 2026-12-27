/** PREDATORY LOGIC (Witch): al impactar, el GM elige en la mesa un arma del objetivo y a quién ataca. */
import { expect, test, type Page } from '@playwright/test'
import { collectErrors, firstCombat, importSample, register } from './helpers'

async function api(page: Page, path: string, method = 'GET', body?: any) {
  return page.evaluate(async ([p, m, b]) => { const r = await fetch(p as string, { method: m as string, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() } }, [path, method, body] as const)
}
/** Clic en una casilla del mapa. */
async function clickCell(page: Page, cell: string) {
  const p = await page.evaluate((k) => { const [c, r] = k.split(',').map(Number); return (window as any).__cellToScreen(c, r) }, cell)
  await page.mouse.move(p.x, p.y); await page.mouse.click(p.x, p.y)
}

test('Predatory Logic: elegir arma del objetivo y a quién ataca', async ({ page }) => {
  const errs = collectErrors(page)
  await register(page, 'pl')
  const camp = await importSample(page), id = await firstCombat(page, camp.id)
  const get = async () => (await api(page, `/api/combats/${id}`)).body
  const act = async (action: any) => { const v = await get(); const r = await api(page, `/api/combats/${id}/actions`, 'POST', { version: v.combat.version, autoDice: true, action }); expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body }
  await act({ type: 'add_npc', classId: 'npcc_witch', name: 'Witch E2E', tier: 1 })
  const cs = (await get()).view.combatants, witch = cs.find((c: any) => c.name === 'Witch E2E'), oda = cs.find((c: any) => c.name === 'Oda')
  await act({ type: 'place', id: witch.id, cell: '5,7' })
  await act({ type: 'start' })
  await act({ type: 'start_turn', id: witch.id, force: true })
  const sys = witch.systems.find((s: any) => s.id === 'npcf_predatory_logic_witch')
  await page.evaluate(() => localStorage.setItem('vtt.diceMode', 'auto'))
  // hasta que impacte (la tirada es del servidor): se deshace y se repite
  for (let i = 0; i < 15; i++) {
    await act({ type: 'tech', id: witch.id, mode: 'quick', options: [{ option: 'system', system: sys.key, target: oda.id, acc: 5 }] })
    if ((await get()).view.pending.length) break
    await api(page, `/api/combats/${id}/undo`, 'POST', {})
  }
  await page.goto(`/combat.html?id=${id}&notour=1`)
  const card = page.locator('#pending .forced')
  await expect(card).toContainText('PREDATORY LOGIC: Oda ataca como reacción')
  // las usables: sin el Anti-Materiel Rifle (ORDNANCE)
  await expect(card.getByLabel('Arma').locator('option')).toHaveText(['Assault Rifle', 'Tactical Knife', 'Pistol'])
  await card.getByLabel('Arma').selectOption({ label: 'Pistol' })
  await expect(card).toContainText('Range 5')
  await card.getByRole('button', { name: 'Elegir objetivo' }).click()
  await expect(page.locator('#modebar')).toContainText('Pistol: elegí a quién ataca Oda')
  await expect(page.locator('#modebar')).not.toContainText('null')
  await page.waitForTimeout(500)
  await page.screenshot({ path: 'test-results/predatory-logic.png' })
  const bastion = (await get()).view.combatants.find((c: any) => c.name === 'Bastión')
  await clickCell(page, bastion.cell)
  await expect(card).toHaveCount(0)
  const log = (await get()).view.log.map((e: any) => e.text).join('\n')
  expect(log).toContain('PREDATORY LOGIC: Oda ataca con Pistol como reacción.')
  expect(log).toMatch(/Oda → Bastión con Pistol/)
  expect(errs).toEqual([])
})
