import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { buildApp, DEFAULT_DATASET_DIR } from '../src/app'
import { login } from './helpers'

describe('ajustes del usuario e idioma de juego', async () => {
  const built = await buildApp({ storage: createSqliteStorage(':memory:') })
  const a = await login(built.app, 'ana'), b = await login(built.app, 'beto')
  it('por defecto: tema oscuro y todo en español; se guarda por usuario y valida', async () => {
    expect((await a.inject('/api/me/settings')).json()).toEqual({ theme: 'dark', ui: 'es', game: 'es', saved: false })
    const r = await a.inject({ method: 'PUT', url: '/api/me/settings', payload: { theme: 'light', ui: 'en' } })
    expect(r.json()).toEqual({ theme: 'light', ui: 'en', game: 'es' })
    expect((await a.inject('/api/me/settings')).json().saved).toBe(true)
    expect((await b.inject('/api/me/settings')).json().theme).toBe('dark')
    expect((await a.inject({ method: 'PUT', url: '/api/me/settings', payload: { ui: 'fr' } })).statusCode).toBe(400)
  })
  it('contenido: español (traducción propia) o inglés original según el idioma de juego', async () => {
    const tr = JSON.parse(readFileSync(`${DEFAULT_DATASET_DIR}/i18n/es/core_rulebook/environmental_effects.json`, 'utf8'))
    const src = JSON.parse(readFileSync(`${DEFAULT_DATASET_DIR}/core_rulebook/environmental_effects.json`, 'utf8'))
    const env = (src.effects as any[]).find((e: any) => tr[e.special_rules ?? e.effect ?? ''])
    expect(env, 'hay al menos un entorno traducido').toBeTruthy()
    const original = env.special_rules ?? env.effect
    await a.inject({ method: 'PUT', url: '/api/me/settings', payload: { game: 'es' } })
    await b.inject({ method: 'PUT', url: '/api/me/settings', payload: { game: 'en' } })
    const es = JSON.stringify((await a.inject(`/api/lancer/environments/${env.id}`)).json())
    const en = JSON.stringify((await b.inject(`/api/lancer/environments/${env.id}`)).json())
    expect(es).toContain(JSON.stringify(tr[original]).slice(1, 40))
    expect(en).toContain(JSON.stringify(original).slice(1, 40))
    expect(es).toContain(`"${env.id}"`) // los ids no se traducen
  })
})
