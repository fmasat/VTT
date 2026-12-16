import { expect, test, type Page } from '@playwright/test'
import { collectErrors, firstCombat, importSample, register } from './helpers'

/** Textos que nunca tienen que verse en la interfaz: un dato que falta se muestra como "—" o no se muestra. */
const BAD = /\b(null|undefined|NaN)\b|\[object Object\]/
async function leaks(page: Page) {
  return page.evaluate((src) => {
    const re = new RegExp(src), out: string[] = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement!; if (!el || ['SCRIPT', 'STYLE'].includes(el.tagName) || el.closest('[hidden]')) continue
      const t = n.textContent ?? ''; if (re.test(t)) out.push(`${el.closest('[id]')?.id ?? ''} ${el.tagName}.${el.className}: ${t.trim().slice(0, 120)}`)
    }
    for (const el of document.querySelectorAll<HTMLInputElement>('input, textarea')) if (re.test(el.value) || re.test(el.placeholder)) out.push(`input ${el.name || el.id}: ${el.value}`)
    for (const el of document.querySelectorAll('[title]')) if (re.test(el.getAttribute('title') ?? '')) out.push(`title ${el.tagName}: ${el.getAttribute('title')!.slice(0, 120)}`)
    return out
  }, BAD.source)
}
async function clickAllTabs(page: Page, found: string[], where: string) {
  const tabs = page.getByRole('tab')
  for (let i = 0; i < await tabs.count(); i++) {
    const t = tabs.nth(i); if (!(await t.isVisible())) continue
    await t.click().catch(() => {}); await page.waitForTimeout(250)
    const name = (await t.innerText()).trim()
    found.push(...(await leaks(page)).map(x => `${where} [${name}] ${x}`))
  }
}

test('la interfaz no muestra null, undefined ni NaN', async ({ page }) => {
  test.setTimeout(120_000)
  const errs = collectErrors(page), found: string[] = []
  await register(page)
  const c = await importSample(page)
  const visit = async (url: string, tabs = true) => { await page.goto(url); await page.waitForTimeout(800); found.push(...(await leaks(page)).map(x => `${url} ${x}`)); if (tabs) await clickAllTabs(page, found, url) }
  await visit('/home.html')
  await visit(`/campaign.html?id=${c.id}&notour=1`)
  await visit(`/index.html?campaign=${c.id}`)
  await visit(`/pilots.html?campaign=${c.id}`)
  // Character Manager: abrir el primer piloto y recorrer sus pestañas (incluye el mecha)
  const open = page.locator('button, a').filter({ hasText: /^(Abrir|Editar)$/ }).first()
  if (await open.count()) { await open.click(); await page.waitForTimeout(800); await clickAllTabs(page, found, 'piloto') }
  await visit(`/compendium.html?q=everest`)
  await visit('/account.html')
  const combatId = await firstCombat(page, c.id)
  await visit(`/combat.html?id=${combatId}&notour=1`)
  // seleccionar cada combatiente y mirar ficha y dock
  const rows = page.locator('.trow')
  for (let i = 0; i < Math.min(await rows.count(), 12); i++) {
    await rows.nth(i).click(); await page.waitForTimeout(200)
    found.push(...(await leaks(page)).map(x => `combate fila ${i} ${x}`))
    const dock = page.locator('#dock [role=tab], .dock-tabs button')
    for (let j = 0; j < await dock.count(); j++) { await dock.nth(j).click().catch(() => {}); await page.waitForTimeout(100); found.push(...(await leaks(page)).map(x => `combate fila ${i} dock ${j} ${x}`)) }
  }
  // fichas (clic derecho → Ver ficha) de cada combatiente
  for (let i = 0; i < Math.min(await rows.count(), 12); i++) {
    await rows.nth(i).click({ button: 'right' }); const item = page.getByRole('menuitem', { name: /Ver ficha/ })
    if (!(await item.count())) { await page.keyboard.press('Escape'); continue }
    await item.first().click(); await page.waitForTimeout(400)
    found.push(...(await leaks(page)).map(x => `ficha ${i} ${x}`))
    await page.keyboard.press('Escape')
  }
  // mapas de la campaña
  const maps = await page.evaluate(async (id) => (await fetch(`/api/campaigns/${id}/maps`)).json(), c.id)
  for (const m of (Array.isArray(maps) ? maps : maps.maps ?? []).slice(0, 2)) await visit(`/maps.html?id=${m.id}`)
  // vista de un jugador (sin números de los NPC sin escanear)
  const other = await (await page.context().browser()!.newContext()).newPage(), errs2 = collectErrors(other)
  await register(other, 'jug')
  await other.evaluate(async (code) => fetch('/api/campaigns/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) }), c.joinCode)
  await other.goto(`/combat.html?id=${combatId}&notour=1`); await other.waitForTimeout(800)
  const prow = other.locator('.trow')
  for (let i = 0; i < Math.min(await prow.count(), 12); i++) { await prow.nth(i).click(); await other.waitForTimeout(150); found.push(...(await leaks(other)).map(x => `jugador fila ${i} ${x}`)) }
  expect([...new Set(found)]).toEqual([])
  expect(errs).toEqual([])
  expect(errs2).toEqual([])
})
