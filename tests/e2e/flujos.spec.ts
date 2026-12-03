import { expect, test } from '@playwright/test'
import { collectErrors, firstCombat, importSample, register } from './helpers'

test('login: la API exige sesión y el inicio manda al login', async ({ page }) => {
  await page.goto('/home.html')
  await expect(page).toHaveURL(/login\.html/)
})

test('campaña: código, QR de la red local, chat y journal sin errores', async ({ page }) => {
  const errs = collectErrors(page)
  await register(page)
  const c = await importSample(page)
  await page.goto(`/campaign.html?id=${c.id}&notour=1`)
  await expect(page.locator('#code')).toHaveText(c.joinCode)
  await page.getByRole('button', { name: 'QR de la red local' }).click()
  await expect(page.locator('dialog.lan-dlg')).toBeVisible()
  await page.locator('dialog.lan-dlg').getByRole('button', { name: 'Cerrar' }).click()
  await page.getByRole('tab', { name: 'Chat' }).click()
  await page.getByLabel('Mensaje', { exact: true }).fill('/r 2d6+3 prueba')
  await page.keyboard.press('Enter')
  await expect(page.locator('.chat-list .roll-total')).toHaveCount(1)
  await page.getByRole('tab', { name: 'Journal' }).click()
  await page.getByRole('button', { name: 'Nueva entrada' }).click()
  await page.getByLabel('Título').fill('Briefing')
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect(page.locator('.jr-view h2')).toHaveText('Briefing')
  expect(errs).toEqual([])
})

test('combate: carga, atajos y tiempo real incremental entre dos usuarios', async ({ browser }) => {
  const gmPage = await (await browser.newContext()).newPage(), errs = collectErrors(gmPage)
  await register(gmPage, 'gm')
  const c = await importSample(gmPage)
  const combatId = await firstCombat(gmPage, c.id)
  const other = await (await browser.newContext()).newPage()
  await register(other, 'obs')
  await other.evaluate(async (code) => fetch('/api/campaigns/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) }), c.joinCode)
  await gmPage.goto(`/combat.html?id=${combatId}&notour=1`)
  await other.goto(`/combat.html?id=${combatId}&notour=1`)
  await expect(gmPage.locator('#canvas')).toBeVisible()
  await expect(gmPage.locator('.trow').first()).toBeVisible()   // la pantalla terminó de cargar
  await expect(other.locator('.trow').first()).toBeVisible()
  await gmPage.keyboard.press('?')
  await expect(gmPage.locator('.kbd-dlg')).toBeVisible()
  await gmPage.keyboard.press('Escape')
  // el GM cambia un ajuste: el otro lo recibe por parche (sin volver a pedir la vista entera)
  let fullReloads = 0
  other.on('request', r => { if (new URL(r.url()).pathname === `/api/combats/${combatId}`) fullReloads++ })
  await other.waitForTimeout(500)
  const v = await gmPage.evaluate(async (id) => (await (await fetch(`/api/combats/${id}`)).json()).combat.version, combatId)
  const st = await gmPage.evaluate(async ([id, ver]) => (await fetch(`/api/combats/${id}/actions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: ver, action: { type: 'settings', showNpcNumbers: true } }) })).status, [combatId, v] as const)
  expect(st).toBe(200)
  await expect.poll(() => other.evaluate(() => (window as any).__combatVersion())).toBe(v + 1)
  expect(fullReloads).toBe(0)
  expect(errs).toEqual([])
})

test('compendio: busca contenido y muestra las reglas que cita el motor', async ({ page }) => {
  const errs = collectErrors(page)
  await register(page)
  await page.goto('/compendium.html?q=everest')
  await page.locator('.cp-r').first().click()
  await expect(page.locator('#detail h2')).toContainText(/everest/i)
  await page.getByRole('tab', { name: 'Reglas citadas por el motor' }).click()
  await page.getByLabel('Filtrar reglas').fill('BRACE')
  await expect(page.locator('.cp-rule h3').first()).toContainText('p. 73')
  expect(errs).toEqual([])
})

test('combate en teléfono: tour la primera vez, mi mecha, secciones y macros', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const page = await ctx.newPage(), errs = collectErrors(page)
  await register(page, 'tel')
  const c = await importSample(page)
  const id = await firstCombat(page, c.id)
  await page.goto(`/combat.html?id=${id}`)
  await expect(page.locator('.tour-box')).toBeVisible()          // primera visita: tour
  await page.locator('.tour-box').getByRole('button', { name: 'Saltar' }).click()
  await expect(page.locator('#mybar')).toBeVisible()             // vista teléfono automática en pantallas chicas
  await expect(page.locator('#mybar .tbars')).toBeVisible()
  await page.locator('#phone-nav').getByRole('button', { name: 'Turnos' }).click()
  await expect(page.locator('#tracker')).toBeVisible()
  await expect(page.locator('#canvas')).toBeHidden()
  // macro de tirada desde la barra de mi mecha
  await page.locator('#mybar').getByRole('button', { name: 'Nueva macro' }).click()
  await page.getByLabel('Nombre').fill('Daño extra')
  await page.getByLabel('Tirada').fill('1d6+2')
  await page.getByRole('button', { name: 'Guardar' }).click()
  await page.locator('#mybar').getByRole('button', { name: 'Daño extra' }).click()
  await page.locator('dialog.dicedlg').getByRole('button', { name: /Tirar en la app/ }).click()   // la app pregunta antes de tirar
  await page.locator('#phone-nav').getByRole('button', { name: 'Ficha' }).click()
  await page.reload()
  await expect(page.locator('#mybar').getByRole('button', { name: 'Daño extra' })).toBeVisible()   // quedó guardada en el servidor
  expect(errs).toEqual([])
})

test('cuenta: activar la verificación en dos pasos muestra QR y pide código', async ({ page }) => {
  await register(page, 'mfa')
  await page.goto('/account.html')
  await page.getByRole('button', { name: 'Activar' }).click()
  await expect(page.locator('img.qr')).toBeVisible()
  await page.getByLabel('Código').fill('000000')
  await page.getByRole('button', { name: 'Activar' }).click()
  await expect(page.locator('.form-err')).toContainText('no coincide')
})
