import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { validateEncounterExport, validateNpcExport } from '../src'

const fx = (n: string) => JSON.parse(readFileSync(new URL(`../fixtures/${n}`, import.meta.url), 'utf8'))

describe('esquemas derivados de los ejemplos del usuario', () => {
  it('el ejemplo de encuentro es válido', () => expect(validateEncounterExport(fx('encounter.example.json'))).toEqual({ valid: true, errors: [] }))
  it('el ejemplo de NPC es válido', () => expect(validateNpcExport(fx('npc.example.json'))).toEqual({ valid: true, errors: [] }))
  it('los campos de cada combatiente se validan con el esquema de NPC', () => {
    const e = fx('encounter.example.json'); delete e.combatants[0].actor.tier
    const r = validateEncounterExport(e); expect(r.valid).toBe(false); expect(r.errors.join(' ')).toMatch(/tier/)
  })
  it('rechaza un encuentro sin campos obligatorios', () => {
    const e = fx('encounter.example.json'); delete e.sitrep; delete e.name
    expect(validateEncounterExport(e).valid).toBe(false)
  })
  it('acepta la extensión vtt y la rechaza si está mal formada', () => {
    const e = fx('encounter.example.json')
    e.vtt = { version: 1, rulesetId: 'lancer', licenseLevel: 3, playerCount: 4 }
    expect(validateEncounterExport(e).valid).toBe(true)
    e.vtt.licenseLevel = 99
    expect(validateEncounterExport(e).valid).toBe(false)
  })
})
