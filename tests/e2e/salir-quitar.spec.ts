import { expect, test } from '@playwright/test'
import { collectErrors, importSample, register } from './helpers'

const shot = async (page: any, name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${name}.png`, fullPage: true }) }

test('el jugador sale de la campaña y el GM quita a un jugador', async ({ page, browser }) => {
  const errs = collectErrors(page)
  await register(page, 'gm')
  const c = await importSample(page)
  const ctx = await browser.newContext(), pl = await ctx.newPage()
  const plErrs = collectErrors(pl), name = await register(pl, 'jug')
  const join = () => pl.evaluate(async (code) => { await fetch('/api/campaigns/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) }) }, c.joinCode)

  // sale desde el inicio
  await join(); await pl.goto('/home.html')
  await pl.locator('#list').getByRole('button', { name: /^Salir de/ }).click()
  await shot(pl, 'salir-inicio')
  await pl.locator('#leave-go').click()
  await expect(pl.locator('#mine')).toBeHidden()

  // sale desde la campaña
  await join(); await pl.goto(`/campaign.html?id=${c.id}&notour=1`)
  await expect(pl.getByRole('button', { name: 'Quitar jugador' })).toHaveCount(0)
  await expect(pl.getByText('Elegí tu personaje')).toBeVisible()
  await expect(pl.locator('#tab-body')).not.toContainText('null')
  await pl.getByRole('tab', { name: 'Mapas' }).click()
  await expect(pl.locator('#tab-body .muted').last()).not.toHaveText('Cargando…')
  await expect(pl.locator('#tab-body')).not.toContainText('null')
  await shot(pl, 'salir-campania')
  pl.once('dialog', d => d.accept())
  await pl.getByRole('button', { name: 'Salir de campaña' }).click()
  await expect(pl.locator('#removed')).toBeVisible()

  // el GM lo quita: la fila desaparece y al jugador, con la campaña abierta, lo lleva al inicio
  await join(); await pl.goto(`/campaign.html?id=${c.id}&notour=1`)
  await expect(pl.getByRole('tab', { name: 'Miembros' })).toBeVisible()
  await page.goto(`/campaign.html?id=${c.id}&tab=members&notour=1`)
  await expect(page.getByRole('button', { name: 'Salir de campaña' })).toHaveCount(0)
  const row = page.locator('#tab-body .crow', { hasText: '@' + name })
  await shot(page, 'quitar')
  let msg = ''
  page.once('dialog', d => { msg = d.message(); d.accept() })
  await row.getByRole('button', { name: /^Quitar/ }).click()
  await expect(row).toHaveCount(0)
  expect(msg).toContain('los conserva')
  await expect(pl.locator('#removed')).toBeVisible()
  await expect(pl.locator('#mine')).toBeHidden()
  expect(errs).toEqual([]); expect(plErrs).toEqual([])
  await ctx.close()
})
