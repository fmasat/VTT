import { expect, test, type Page } from '@playwright/test'
import { collectErrors, firstCombat, importSample, register } from './helpers'

const SHOTS = process.env.SHOTS

test('combate: mantener el clic en un hex lo señala a toda la mesa', async ({ browser }) => {
  const gm = await (await browser.newContext()).newPage(), errs = collectErrors(gm)
  await register(gm, 'gm')
  const c = await importSample(gm), id = await firstCombat(gm, c.id)
  const player = await (await browser.newContext()).newPage(), playerErrs = collectErrors(player)
  await register(player, 'jug')
  await player.evaluate(async (code) => fetch('/api/campaigns/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) }), c.joinCode)
  // cada página anota los pings que recibe por el stream
  for (const p of [gm, player]) {
    await p.addInitScript(() => {
      const w = window as any, Native = w.EventSource; w.__pings = []
      w.EventSource = class extends Native { constructor(u: string) { super(u); (this as any).addEventListener('ping', (e: any) => w.__pings.push(JSON.parse(e.data))) } }
    })
    await p.goto(`/combat.html?id=${id}&notour=1`)
    await expect(p.locator('.trow').first()).toBeVisible()
  }
  await player.waitForTimeout(500)
  const pings = (p: Page) => p.evaluate(() => (window as any).__pings as { cell: string; gm: boolean }[])
  const at = (p: Page) => p.evaluate(() => (window as any).__cellToScreen(6, 6) as { x: number; y: number })
  const pixels = (p: Page) => p.evaluate(() => (document.querySelector('#canvas') as HTMLCanvasElement).toDataURL())
  const before = await pixels(gm)

  let pos = await at(player)
  await player.mouse.move(pos.x, pos.y); await player.mouse.down()
  await expect.poll(() => pings(gm)).toEqual([expect.objectContaining({ cell: '6,6', gm: false })])
  await expect.poll(() => pings(player)).toHaveLength(1)
  expect(await pixels(gm)).not.toBe(before)
  if (SHOTS) await gm.screenshot({ path: `${SHOTS}/ping-jugador.png` })
  await player.mouse.up()
  await gm.waitForTimeout(3300)
  expect(await pixels(gm)).toBe(before) // se borra sola

  // clic corto y arrastrar el mapa no señalan
  await player.mouse.click(pos.x, pos.y)
  await player.mouse.down(); await player.mouse.move(pos.x + 40, pos.y + 20, { steps: 4 }); await player.waitForTimeout(700); await player.mouse.up()
  expect(await pings(player)).toHaveLength(1)

  // con la regla: señalar no agrega un tramo; el GM también señala
  await gm.keyboard.press('m')
  pos = await at(gm)
  await gm.mouse.move(pos.x, pos.y); await gm.waitForTimeout(200)
  const ruler = await pixels(gm)
  await gm.mouse.down()
  await expect.poll(() => pings(player)).toHaveLength(2)
  expect((await pings(player))[1]).toMatchObject({ cell: '6,6', gm: true })
  if (SHOTS) await player.screenshot({ path: `${SHOTS}/ping-gm.png` })
  await gm.mouse.up()
  await gm.waitForTimeout(3300)
  expect(await pixels(gm)).toBe(ruler)
  expect([...errs, ...playerErrs]).toEqual([])
})
