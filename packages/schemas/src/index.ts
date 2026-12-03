import { readFileSync } from 'node:fs'
import Ajv from 'ajv'

const load = (f: string) => JSON.parse(readFileSync(new URL(`../schemas/${f}`, import.meta.url), 'utf8'))

export const npcSchema = load('npc.schema.json')
export const encounterSchema = load('encounter.schema.json')
export const pilotSchema = load('pilot.schema.json')
export const campaignBundleSchema = load('campaign-bundle.schema.json')

const ajv = new Ajv({ allErrors: true, strict: false })
ajv.addSchema(npcSchema)
ajv.addSchema(encounterSchema)
ajv.addSchema(pilotSchema)
ajv.addSchema(campaignBundleSchema)

export interface ValidationResult { valid: boolean; errors: string[] }

function run(id: string, data: unknown): ValidationResult {
  const v = ajv.getSchema(id)!
  const valid = v(data) as boolean
  const errors = valid ? [] : (v.errors ?? []).slice(0, 25).map(e => `${e.instancePath || '/'} ${e.message}`)
  return { valid, errors }
}

export const validateNpcExport = (data: unknown) => run(npcSchema.$id, data)
export const validateEncounterExport = (data: unknown) => run(encounterSchema.$id, data)
export const validatePilotExport = (data: unknown) => run(pilotSchema.$id, data)

/** Estructura del archivo de campaña (vtt-campaign). El contenido de cada documento lo revisa el Ruleset. */
export const validateCampaignBundle = (data: unknown) => run(campaignBundleSchema.$id, data)
