/**
 * Subir de License Level (Core Rulebook p. 18):
 * - +2 a un trigger existente o uno nuevo a +2; +1 a un mech skill; +1 rango de talento; +1 rango de licencia.
 * - En LL 3, 6, 9 y 12, un core bonus nuevo.
 * - Opcional, uno solo: reasignar todos los rangos de un talento a otro, de una licencia a otra, o cambiar un core bonus.
 *   Si al mover una licencia el piloto deja de calificar para un core bonus, hay que reemplazarlo (lo marca validatePilot).
 * Lo que el plan no elige queda pendiente en la validación: nada se elige solo.
 */
import type { PcCatalog } from './catalog'
import { normalizePilot } from './normalize'
import type { PilotData } from './types'

export interface LevelUpPlan {
  trigger?: { id?: string; custom?: string }
  mechSkill?: 'hull' | 'agi' | 'sys' | 'eng'
  talent?: string
  license?: string
  coreBonus?: string
  realloc?: { kind: 'talent' | 'license' | 'core_bonus'; from: string; to: string }
}

export function levelUp(src: PilotData, plan: LevelUpPlan, cat: PcCatalog) {
  const p: PilotData = structuredClone(src)
  const notes: string[] = []
  if (p.licenseLevel >= 12) throw Object.assign(new Error('El LL máximo es 12 (p. 18)'), { statusCode: 400 })
  p.licenseLevel++
  // trigger
  if (plan.trigger?.custom) {
    const name = plan.trigger.custom.trim().slice(0, 80)
    const ex = p.skills.find(s => s.custom?.name.toLowerCase() === name.toLowerCase())
    if (ex) ex.rank = Math.min(3, ex.rank + 1); else p.skills.push({ id: 'custom', rank: 1, custom: { name, description: '' } })
    notes.push(`Trigger: ${name}`)
  } else if (plan.trigger?.id) {
    const ex = p.skills.find(s => s.id === plan.trigger!.id)
    if (ex && ex.rank >= 3) throw Object.assign(new Error('Ese trigger ya está en +6'), { statusCode: 400 })
    if (ex) ex.rank++; else p.skills.push({ id: plan.trigger.id, rank: 1 })
    notes.push(`Trigger: ${cat.skill(plan.trigger.id)?.name ?? plan.trigger.id} +${2 * (ex?.rank ?? 1)}`)
  }
  // mech skill
  if (plan.mechSkill) {
    if (p.mechSkills[plan.mechSkill] >= 6) throw Object.assign(new Error('Los mech skills llegan hasta +6'), { statusCode: 400 })
    p.mechSkills[plan.mechSkill]++; notes.push(`${plan.mechSkill.toUpperCase()} +1`)
  }
  const rankUp = (list: { id: string; rank: number }[], id: string, max: number, label: string) => {
    const ex = list.find(x => x.id === id)
    if (ex && ex.rank >= max) throw Object.assign(new Error(`${label} ya está en el rango máximo`), { statusCode: 400 })
    if (ex) ex.rank++; else list.push({ id, rank: 1 })
    return ex?.rank ?? 1
  }
  if (plan.talent) { const t = cat.talent(plan.talent); const n = rankUp(p.talents, plan.talent, Math.min(3, t?.ranks?.length ?? 3), t?.name ?? plan.talent); notes.push(`Talento: ${t?.name ?? plan.talent} ${'I'.repeat(n)}`) }
  if (plan.license) { const l = cat.license(plan.license); const n = rankUp(p.licenses, plan.license, 3, l?.name ?? plan.license); notes.push(`Licencia: ${l?.name ?? plan.license} ${'I'.repeat(n)}`) }
  if (plan.coreBonus) {
    if (p.licenseLevel % 3 !== 0) throw Object.assign(new Error(`En LL${p.licenseLevel} no se gana core bonus (solo en 3, 6, 9 y 12)`), { statusCode: 400 })
    if (!p.coreBonuses.includes(plan.coreBonus)) p.coreBonuses.push(plan.coreBonus)
    notes.push(`Core bonus: ${cat.coreBonus(plan.coreBonus)?.name ?? plan.coreBonus}`)
  }
  // reasignación opcional (una)
  const r = plan.realloc
  if (r && r.from && r.to && r.from !== r.to) {
    if (r.kind === 'core_bonus') {
      const i = p.coreBonuses.indexOf(r.from); if (i < 0) throw Object.assign(new Error('Ese core bonus no está elegido'), { statusCode: 400 })
      p.coreBonuses[i] = r.to; notes.push(`Cambia core bonus: ${cat.coreBonus(r.from)?.name ?? r.from} → ${cat.coreBonus(r.to)?.name ?? r.to}`)
    } else {
      const list = r.kind === 'talent' ? p.talents : p.licenses
      const from = list.find(x => x.id === r.from); if (!from) throw Object.assign(new Error('No tiene rangos para reasignar ahí'), { statusCode: 400 })
      const max = r.kind === 'talent' ? Math.min(3, cat.talent(r.to)?.ranks?.length ?? 3) : 3
      const to = list.find(x => x.id === r.to)
      const total = from.rank + (to?.rank ?? 0)
      if (total > max) throw Object.assign(new Error(`No entran: ${total} rangos y el máximo es ${max}. Elegí otro destino.`), { statusCode: 400 })
      list.splice(list.indexOf(from), 1)
      if (to) to.rank = total; else list.push({ id: r.to, rank: from.rank })
      const name = (id: string) => (r.kind === 'talent' ? cat.talent(id)?.name : cat.license(id)?.name) ?? id
      notes.push(`Reasigna ${from.rank} rango(s): ${name(r.from)} → ${name(r.to)}`)
    }
  }
  return { pilot: normalizePilot(p), notes }
}
