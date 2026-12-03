import { expect, type Page } from '@playwright/test'
import { readFileSync, readdirSync } from 'node:fs'

let n = 0
/** Usuario nuevo con sesión en la página. */
export async function register(page: Page, prefix = 'e2e') {
  const username = `${prefix}${Date.now().toString(36)}${n++}`
  await page.goto('/login.html')
  const r = await page.evaluate(async (u) => (await fetch('/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: 'password123' }) })).status, username)
  expect(r).toBe(201)
  return username
}
/** Importa la campaña de prueba de samples/ y devuelve { id, joinCode }. */
export async function importSample(page: Page) {
  const file = readdirSync('samples').find(f => f.endsWith('.json'))!
  const bundle = JSON.parse(readFileSync(`samples/${file}`, 'utf8'))
  const res = await page.evaluate(async (b) => (await fetch('/api/campaigns/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bundle: b }) })).json(), bundle)
  return res.campaign as { id: string; joinCode: string }
}
/** Junta errores de la página (excepciones y errores de consola que no sean recursos faltantes esperados). */
export function collectErrors(page: Page) {
  const errs: string[] = []
  page.on('pageerror', e => errs.push(String(e)))
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()) })
  return errs
}
export async function firstCombat(page: Page, campaignId: string) {
  const list = await page.evaluate(async (id) => (await fetch(`/api/campaigns/${id}/combats`)).json(), campaignId)
  return (Array.isArray(list) ? list : list.combats)[0].id as string
}
