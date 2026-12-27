/**
 * Auditoría de habilidades — E2E por frame de PJ y por clase de NPC.
 * Para cada uno: se crea un combate de prueba con solo ese personaje, se abre la mesa, se comprueba que el dock de
 * Activaciones (y el de Ataques en NPC) muestre cada habilidad del dato con su costo, se usa el CORE POWER desde la
 * interfaz (PJ) y se activa cada habilidad por la misma API que usa la interfaz, verificando la respuesta y el registro.
 */
import { expect, test, type Page } from '@playwright/test'
import { readFileSync, readdirSync } from 'node:fs'
import { collectErrors, importSample, register } from './helpers'

const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'))
const frames: any[] = [
  ...['lancer_core', 'long_rim', 'wallflower', 'ktb', 'solstice_rain'].flatMap(d => json(`data/lancer/pc_content/${d}/frames.json`)),
  // frames variantes de Enhanced Combat: mismo armado que variantToFrame (importer.ts)
  ...json('data/lancer/pc_creation_content/variant_frames.json').frames.map((v: any) => {
    const entries = v.core_system?.entries ?? [], active = entries.find((e: any) => /Active/i.test(e.type_line ?? '')) ?? entries[entries.length - 1]
    const tl = String(active?.type_line ?? '')
    return { ...v, traits: v.traits ?? [], core_system: { passive_name: entries.filter((e: any) => e !== active).map((e: any) => e.name).filter(Boolean).join(' / ') || undefined, activation: /Protocol/i.test(tl) ? 'Protocol' : /Quick/i.test(tl) ? 'Quick' : /Full/i.test(tl) ? 'Full' : undefined } }
  })
]
const classFiles = ['core_rulebook', 'encounter_content/special_npcs', 'enhanced_combat', 'ingflame', 'no_room_for_a_wallflower', 'ows', 'sirens_song']
const classes: any[] = classFiles.flatMap(d => json(`data/lancer/${d}/npc_classes.json`))
const features = new Map<string, any>(readdirSync('data/lancer', { recursive: true } as any).map(String).filter(f => f.endsWith('npc_features.json') && !f.includes('i18n')).flatMap(f => json(`data/lancer/${f}`)).map((f: any) => [f.id, f]))
const COST: Record<string, string> = { quick: 'rápida', full: 'completa', free: 'libre', protocol: 'protocolo', reaction: 'reacción', none: 'pasivo' }

test.describe.configure({ mode: 'serial' })
let page: Page, errs: string[], campaignId = '', pilotId = ''

async function api(path: string, method = 'GET', body?: any) {
  return page.evaluate(async ([p, m, b]) => { const r = await fetch(p as string, { method: m as string, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => null) } }, [path, method, body] as const)
}
async function combatAction(id: string, action: any) {
  const v = await api(`/api/combats/${id}`)
  return api(`/api/combats/${id}/actions`, 'POST', { version: v.body.combat.version, autoDice: true, action })
}
/** Combate nuevo con el personaje indicado; arranca y le da el turno. */
async function openCombat(create: any, pickName: (c: any) => boolean) {
  const cb = await api(`/api/campaigns/${campaignId}/combats`, 'POST', { autoPlace: false, ...create })
  expect(cb.status, JSON.stringify(cb.body)).toBe(201)
  expect(cb.body.warnings ?? [], 'avisos al armar el combate').toEqual([])
  const id = cb.body.id
  expect((await combatAction(id, { type: 'start' })).status).toBe(200)
  const v = await api(`/api/combats/${id}`)
  const c = v.body.view.combatants.find(pickName)
  expect(c, 'combatiente').toBeTruthy()
  const st = await combatAction(id, { type: 'start_turn', id: c.id, force: true })
  expect(st.status, JSON.stringify(st.body)).toBe(200)
  await page.goto(`/combat.html?id=${id}&notour=1`)
  await page.locator('.trow', { hasText: c.name }).first().click()
  return { id, c }
}

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage()
  errs = collectErrors(page)
  await register(page, 'hab')
  const camp = await importSample(page)
  campaignId = camp.id
  const pilots = await api(`/api/campaigns/${campaignId}/pilots`)
  pilotId = (Array.isArray(pilots.body) ? pilots.body : pilots.body.pilots)[0].id
})
test.afterAll(async () => { expect(errs).toEqual([]); await page.close() })

for (const f of frames) {
  test(`frame ${f.name}: rasgos, core y activaciones`, async () => {
    const p = await api(`/api/pilots/${pilotId}`)
    const data = p.body.data ?? p.body
    const mech = data.mechs.find((m: any) => m.id === data.activeMechId) ?? data.mechs[0]
    Object.assign(mech, { frameId: f.id, weapons: [], systems: [], condition: undefined })
    data.licenseLevel = 12
    expect((await api(`/api/pilots/${pilotId}`, 'PUT', data)).status).toBeLessThan(300)
    const { id, c } = await openCombat({ pilotIds: [pilotId], name: `E2E ${f.name}` }, (x: any) => x.kind === 'pc')
    await page.getByRole('tab', { name: 'Activaciones' }).click()
    const dock = page.locator('#dock')
    // cada rasgo y su acción del dato
    for (const t of f.traits ?? []) {
      const acts = t.actions?.length ? t.actions : [{ name: t.name, activation: 'None' }]
      for (const a of acts) {
        if (/tech|invade/i.test(String(a.activation))) continue
        await expect(dock.locator('button.dk', { hasText: t.name }).first(), `${t.name}`).toBeVisible()
      }
    }
    const passiveTech = (f.core_system.passive_actions ?? []).length > 0 && f.core_system.passive_actions.every((a: any) => /tech|invade/i.test(String(a.activation)))
    if (f.core_system.passive_name && !passiveTech) await expect(dock.locator('button.dk', { hasText: f.core_system.passive_name }).first()).toBeVisible()
    if (passiveTech) {
      await page.getByRole('tab', { name: 'Tech' }).click()
      for (const a of f.core_system.passive_actions) await expect(dock.locator('button.dk', { hasText: a.name }).first(), a.name).toBeVisible()
      await page.getByRole('tab', { name: 'Activaciones' }).click()
    }
    // core: se usa desde la interfaz con el costo del dato
    const coreBtn = dock.locator('button.dk', { hasText: 'Core System' })
    const cost = COST[String(f.core_system.activation).toLowerCase()] ?? 'rápida'
    await expect(coreBtn).toContainText(cost)
    await coreBtn.click()
    await expect(page.locator('#dock button.dk', { hasText: 'Core System' })).toContainText(/activo|usado/)
    const after = await api(`/api/combats/${id}`)
    const me = after.body.view.combatants.find((x: any) => x.id === c.id)
    expect(me.cp).toBe(false)
    // cada acción de rasgo (forzada por el GM: se verifica que el servidor la acepte y la registre)
    for (const s of me.systems.filter((x: any) => x.kind === 'trait')) {
      for (const [i, a] of (s.actions ?? []).entries()) {
        if (['quick_tech', 'full_tech', 'invade'].includes(a.cost) || s.auto) continue
        const r = await combatAction(id, { type: 'activate', id: c.id, system: s.key, action: i, force: true })
        expect(r.status, `${s.name}: ${JSON.stringify(r.body)}`).toBe(200)
      }
    }
    const log = (await api(`/api/combats/${id}`)).body.view.log ?? (await api(`/api/combats/${id}`)).body.combat.state?.log ?? []
    expect(JSON.stringify(log)).toContain('CORE SYSTEM')
  })
}

for (const cls of classes) {
  test(`NPC ${cls.name}: features en el dock y activaciones`, async () => {
    const unit = { id: crypto.randomUUID(), classId: cls.id, name: `E2E ${cls.name}`, tier: 1, templateIds: [], optionalFeatureIds: [...(cls.optional_features ?? [])], reinforcement: false, side: 'ally' }
    const enc = await api(`/api/encounters?campaign=${campaignId}`, 'POST', { name: `E2E ${cls.name}`, licenseLevel: 0, playerCount: 4, units: [unit] })
    expect(enc.status, JSON.stringify(enc.body)).toBe(201)
    const { id, c } = await openCombat({ encounterId: enc.body.id, pilotIds: [], name: `E2E ${cls.name}` }, (x: any) => x.kind === 'npc')
    const ids = [...(cls.base_features ?? []), ...(cls.optional_features ?? [])]
    await page.getByRole('tab', { name: 'Ataques' }).click()
    for (const fid of ids) { const f = features.get(fid); if (f?.type === 'Weapon') await expect(page.locator('#dock button.dk.wpn', { hasText: f.name }).first(), f.name).toBeVisible() }
    await page.getByRole('tab', { name: 'Activaciones' }).click()
    for (const fid of ids) { const f = features.get(fid); if (f && f.type !== 'Weapon' && f.type !== 'Tech') await expect(page.locator('#dock button.dk', { hasText: f.name }).first(), f.name).toBeVisible() }
    await page.getByRole('tab', { name: 'Tech' }).click()
    for (const fid of ids) { const f = features.get(fid); if (f?.type === 'Tech') await expect(page.locator('#dock button.dk', { hasText: f.name }).first(), f.name).toBeVisible() }
    const v = await api(`/api/combats/${id}`)
    const me = v.body.view.combatants.find((x: any) => x.id === c.id)
    for (const s of me.systems) {
      for (const [i, a] of (s.actions ?? []).entries()) {
        if (['quick_tech', 'full_tech', 'invade'].includes(a.cost)) {
          const r = await combatAction(id, { type: 'tech', id: c.id, mode: a.cost === 'full_tech' ? 'full' : 'quick', options: [{ option: 'system', system: s.key }], force: true })
          expect(r.status, `${s.name}: ${JSON.stringify(r.body)}`).toBe(200)
          continue
        }
        if (s.auto) continue
        const r = await combatAction(id, { type: 'activate', id: c.id, system: s.key, action: i, force: true })
        expect([200, 400], `${s.name}: ${JSON.stringify(r.body)}`).toContain(r.status)
        if (r.status === 400) expect(String(r.body?.message ?? r.body?.error), s.name).toMatch(/Recharge|sin usos|LIMITED|\/round|\/turn/)
      }
    }
  })
}

test('protocolo olvidado: el GM lo activa después de actuar y con el turno terminado', async () => {
  const p = await api(`/api/pilots/${pilotId}`)
  const data = p.body.data ?? p.body
  const mech = data.mechs.find((m: any) => m.id === data.activeMechId) ?? data.mechs[0]
  Object.assign(mech, { frameId: 'mf_standard_pattern_i_everest', weapons: [], systems: ['ms_type_3_projected_shield'], condition: undefined })
  data.licenseLevel = 12
  expect((await api(`/api/pilots/${pilotId}`, 'PUT', data)).status).toBe(200)
  const { id, c } = await openCombat({ name: 'Protocolo olvidado', pilotIds: [pilotId] }, (x: any) => x.kind === 'pc')
  expect((await combatAction(id, { type: 'boost', id: c.id })).status).toBe(200)
  await page.reload()
  await page.locator('.trow', { hasText: c.name }).first().click()
  const dock = page.locator('#dock')
  await dock.getByRole('tab', { name: 'Activaciones' }).click()
  await dock.locator('button', { hasText: 'protocolo · retroactivo' }).filter({ hasNotText: 'CORE POWER' }).first().click()
  await expect.poll(async () => (await api(`/api/combats/${id}`)).body.view.combatants.find((x: any) => x.id === c.id).heat).toBeGreaterThan(0)
  await dock.getByRole('button', { name: 'Terminar turno' }).click()
  await expect(dock.getByRole('button', { name: 'Terminar turno' })).toHaveCount(0)
  await dock.getByRole('tab', { name: 'Activaciones' }).click()
  // fuera del turno solo quedan habilitados los protocolos retroactivos (y la reubicación del GM)
  const enabled = await dock.locator('.dk-body button:enabled').filter({ hasNotText: 'GM: reubicar token' }).allTextContents()
  expect(enabled.length).toBeGreaterThan(0)
  for (const l of enabled) expect(l).toContain('protocolo · retroactivo')
  await dock.locator('button', { hasText: 'CORE POWER · protocolo · retroactivo' }).click()
  await expect.poll(async () => !!(await api(`/api/combats/${id}`)).body.view.combatants.find((x: any) => x.id === c.id).coreActive).toBe(true)
})
