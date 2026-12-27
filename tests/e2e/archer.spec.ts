/** Archer: atacar a un dron, cerrar con Esc el pedido de dados sin colgar la mesa, y SUPPRESS + MOVING TARGET desde la interfaz. */
import { expect, test } from '@playwright/test'
import { collectErrors, importSample, register } from './helpers'

test('Archer: dron, Esc en los dados, Suppress y Moving Target', async ({ page }) => {
  const errs = collectErrors(page); await register(page, 'archer'); const camp = await importSample(page)
  const api = (path: string, method = 'GET', body?: any) => page.evaluate(async ([p, m, b]) => { const r = await fetch(p as string, { method: m as string, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }); return r.json() }, [path, method, body] as const)
  const list = (r: any, k: string) => Array.isArray(r) ? r : r[k]
  const pilot = list(await api(`/api/campaigns/${camp.id}/pilots`), 'pilots')[0], mapa = list(await api(`/api/campaigns/${camp.id}/maps`), 'maps')[0]
  const { id } = await api(`/api/campaigns/${camp.id}/combats`, 'POST', { name: 'E2E Archer', autoPlace: false, mapId: mapa.id, pilotIds: [pilot.id] })
  const view = async () => (await api(`/api/combats/${id}`)).view
  const act = async (action: any) => { const v = await api(`/api/combats/${id}`); const r = await api(`/api/combats/${id}/actions`, 'POST', { version: v.combat.version, autoDice: true, action }); expect(r.view, JSON.stringify(r)).toBeTruthy() }
  const find = async (kind: string) => (await view()).combatants.find((c: any) => c.kind === kind)
  const click = async (c: number, r: number) => { const p = await page.evaluate(([x, y]) => (window as any).__cellToScreen(x, y), [c, r]); await page.mouse.click(p.x, p.y) }
  await act({ type: 'start' })
  await act({ type: 'add_npc', classId: 'npcc_archer', name: 'Archer' })
  const pc = await find('pc'), archer = await find('npc')
  await act({ type: 'place', id: pc.id, cell: '5,5', force: true }); await act({ type: 'place', id: archer.id, cell: '9,5', force: true })
  await act({ type: 'start_turn', id: pc.id, force: true })
  await act({ type: 'deploy_item', id: pc.id, kind: 'drone', name: 'Turret Drone', cell: '6,5', range: 3 })
  await act({ type: 'end_turn' }); await act({ type: 'start_turn', id: archer.id, force: true })

  await page.goto(`/combat.html?id=${id}&notour=1`)
  await page.locator('.trow', { hasText: 'Archer' }).last().click({ position: { x: 60, y: 10 } })
  const dock = page.locator('#dock'), dice = page.locator('dialog.dicedlg')
  // atacar al dron: Esc cancela la tirada y se puede volver a intentar
  await page.getByRole('tab', { name: 'Ataques' }).click()
  await dock.locator('button.wpn').first().click(); await click(6, 5)
  await expect(page.locator('#builder')).toContainText('Turret Drone')
  await page.getByRole('button', { name: 'Tirar ataque' }).click(); await expect(dice).toBeVisible()
  await page.keyboard.press('Escape'); await expect(dice).toHaveCount(0)
  await page.getByRole('button', { name: 'Tirar ataque' }).click(); await expect(dice).toBeVisible()
  await dice.locator('input').fill('20'); await page.getByRole('button', { name: 'Usar mis resultados' }).click()
  await expect.poll(async () => (await find('drone')).statuses).toContain('destroyed')
  // SUPPRESS sobre el PJ
  await page.getByRole('tab', { name: 'Activaciones' }).click()
  await dock.getByRole('button', { name: /^SUPPRESS/ }).click(); await click(5, 5)
  await expect.poll(async () => (await find('pc')).conditions.map((c: any) => c.id)).toContain('impaired')
  // el PJ se mueve: aparece MOVING TARGET y, al usarlo, ataca y termina el IMPAIRED
  await act({ type: 'end_turn' }); await act({ type: 'start_turn', id: pc.id, force: true }); await act({ type: 'move', id: pc.id, to: '4,5' })
  await page.locator('#pending').getByRole('button', { name: 'Moving Target' }).click()
  await page.getByRole('button', { name: 'Tirar en la app' }).click()
  await expect.poll(async () => (await view()).log.map((e: any) => e.text).join('\n')).toMatch(/MOVING TARGET contra[\s\S]*SUPERIOR SENTINEL/)
  expect((await find('pc')).conditions.map((c: any) => c.id)).not.toContain('impaired')
  expect(errs).toEqual([])
})
