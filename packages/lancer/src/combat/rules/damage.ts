/** Motor de combate de Lancer — parte `damage` (separado de engine.ts; ver engine.ts para la API). */
import type { CombatContext, CombatViewer } from '@vtt/core'
import { d3, die, parseDice, rollAccuracy, rollCheck, rollDamage, diceBarrier, type Rng } from '../dice'
import { ARMAMENT_REDUNDANCY, buildDeployed, buildSection, tagOf } from '../build'
import { automationFor } from '../automations'
import { Tactical, alive, cellOf, parse, type Cover } from '../geo'
import { CONDITIONS, STATUSES, type Combatant, type CombatState, type ConditionId, type DamagePacket, type DamagePart, type DamageType, type Pending, type Side, type StatusId, type SystemState, type TurnState, type WeaponState } from '../types'
import { Run, addCond, addStatus, check, dangerZone, delStatus, hasCond, hasStatus, isMech, rooted } from './core'
import { flyingNotice } from './grapple'
import { prunePins } from './pins'
import { suppressDamaged } from './suppress'
import { ferroreactive } from './white-witch'

// ============================================================ daño, calor, structure y stress (p. 67, 80–81)
export const KEX: DamageType[] = ['Kinetic', 'Explosive', 'Energy']
export const resists = (c: Combatant, type: string) => (type === 'Kinetic' && rooted(c)) || c.resist.some(x => { const v = x.toLowerCase(); return v === type.toLowerCase() || v === 'all' || v === 'all damage' })
export const immuneTo = (c: Combatant, type: string) => c.immune.some(x => x.toLowerCase() === type.toLowerCase() || x.toLowerCase() === 'damage')
export const halfUp = (n: number) => Math.ceil(n / 2)  // regla de oro II: redondear hacia arriba (p. 12)

/**
 * Orden del daño (p. 67): 1) tirada y aumentos (EXPOSED duplica), 2) ARMOR, 3) RESISTANCE y otras reducciones, 4) HP.
 * - AP y burn ignoran ARMOR; SHREDDED anula ARMOR y RESISTANCE (p. 78).
 * - BRACE: RESISTANCE a todo el daño, calor y burn del ataque (p. 73).
 * - Calor: no es daño, ignora ARMOR; sin HEAT CAP se recibe como daño de energía (p. 67).
 * - OVERSHIELD absorbe antes que el HP (p. 105).
 */
export function applyPacket(r: Run, c: Combatant, packet: DamagePacket, opts: { brace?: boolean; noMark?: boolean } = {}) {
  if (!alive(c)) return { hp: 0, heat: 0, burn: 0 }
  const shred = hasCond(c, 'shredded'), exposed = hasStatus(c, 'exposed')
  let parts: DamagePart[] = packet.parts.map(p => ({ ...p }))
  if (!isMech(c)) parts = parts.map(p => (p.type === 'Heat' ? { ...p, type: 'Energy' as DamageType, ap: true } : p))
  const notes: string[] = []
  // 1) EXPOSED
  if (exposed) for (const p of parts) if (KEX.includes(p.type)) p.amount *= 2
  if (exposed && parts.some(p => KEX.includes(p.type))) notes.push('EXPOSED ×2')
  // 2) ARMOR, una vez por fuente sobre el daño cinético/explosivo/energía no AP
  let armor = shred ? 0 : c.stats.armor
  if (armor > 0) for (const p of parts) { if (!KEX.includes(p.type) || p.ap || armor <= 0) continue; const a = Math.min(armor, p.amount); p.amount -= a; armor -= a }
  if (c.stats.armor && !shred && packet.parts.some(p => KEX.includes(p.type) && !p.ap)) notes.push(`ARMOR ${c.stats.armor}`)
  if (shred) notes.push('SHREDDED')
  // 3) RESISTANCE / BRACE / inmunidad
  // STRENGTH IN NUMBERS (SQUAD, p. 323): resistencia a todo el daño de ataques que no son LINE, CONE, BURST ni BLAST
  const squadResist = !!c.squad && packet.area === false
  if (squadResist) notes.push('STRENGTH IN NUMBERS')
  for (const p of parts) {
    if (immuneTo(c, p.type)) { p.amount = 0; notes.push(`inmune a ${p.type}`); continue }
    if (!shred && (opts.brace || squadResist || resists(c, p.type)) && p.amount > 0) { p.amount = halfUp(p.amount); notes.push(opts.brace ? 'BRACE (resistencia)' : `resiste ${p.type}`) }
  }
  const hpDmg = parts.filter(p => p.type !== 'Heat').reduce((a, p) => a + p.amount, 0)
  const heat = parts.filter(p => p.type === 'Heat').reduce((a, p) => a + p.amount, 0)
  const burn = parts.filter(p => p.type === 'Burn').reduce((a, p) => a + p.amount, 0)
  const desc = parts.filter(p => p.amount > 0).map(p => `${p.amount} ${p.type}${p.ap ? ' AP' : ''}`).join(' + ') || '0'
  r.log('damage', `${c.name} recibe ${desc}${notes.length ? ` (${[...new Set(notes)].join(', ')})` : ''} — ${packet.source}`, { actorId: c.id })
  if (burn > 0 && !opts.noMark) { c.burn += burn; r.log('status', `${c.name} marca ${burn} de burn (total ${c.burn}).`, { actorId: c.id }) }
  if (hpDmg > 0) { takeHp(r, c, hpDmg); suppressDamaged(r, c, packet.attackerId) }
  if (heat > 0 && alive(c)) addHeat(r, c, heat, packet.source)
  ferroreactive(r, c, packet)
  return { hp: hpDmg, heat, burn }
}


/** Resta HP; a 0 HP: 1 de structure, chequeo, HP al máximo y se aplica el excedente (p. 80). NPC de 1 structure: destruido (p. 281). */
export function takeHp(r: Run, c: Combatant, amount: number) {
  if (c.kind === 'pilot') return pilotHp(r, c, amount)
  let left = amount
  if (c.overshield > 0) { const a = Math.min(c.overshield, left); c.overshield -= a; left -= a; if (a) r.log('info', `OVERSHIELD absorbe ${a}.`, { actorId: c.id }) }
  while (left > 0 && alive(c)) {
    if (left < c.hp) { c.hp -= left; left = 0; break }
    left -= c.hp; c.hp = 0
    c.structure -= 1
    if (c.structure <= 0) { c.structure = 0; destroy(r, c, 'llega a 0 STRUCTURE'); break }
    r.log('structure', `${c.name} pierde 1 STRUCTURE (quedan ${c.structure}).`, { actorId: c.id })
    structureCheck(r, c)
    if (!alive(c)) break
    c.hp = c.stats.hp
  }
}

/** Piloto a pie a 0 HP (p. 49): 1d6 — 6 vuelve a 1 HP; 2–5 DOWN AND OUT (STUNNED, EVASION 5); 1 muere. Más daño estando DOWN AND OUT: muere. */
export function pilotHp(r: Run, c: Combatant, amount: number) {
  if (hasStatus(c, 'down_and_out')) return destroy(r, c, 'recibe daño estando DOWN AND OUT: muere')
  c.hp -= amount; if (c.hp > 0) return
  c.hp = 0
  const n = die(r.rng, 6, `${c.name}: piloto a 0 HP (6 = 1 HP, 2–5 Down and Out, 1 muere)`)
  if (n === 6) { c.hp = 1; return r.log('structure', `${c.name} [${n}]: se salva por poco, queda con 1 HP.`, { actorId: c.id }) }
  if (n === 1) return destroy(r, c, `[${n}] el piloto muere`)
  addStatus(c, 'down_and_out'); addCond(r, c, 'stunned', 'manual', 'down and out')
  r.log('structure', `${c.name} [${n}]: DOWN AND OUT — inconsciente y STUNNED; si recibe más daño, muere.`, { actorId: c.id })
}

export function destroy(r: Run, c: Combatant, why: string, annihilate = false) {
  addStatus(c, 'destroyed'); delStatus(c, 'hidden'); delStatus(c, 'braced')
  c.hp = 0
  r.s.grapples = (r.s.grapples ?? []).filter(g => g.attackerId !== c.id && g.defenderId !== c.id)
  prunePins(r)
  if (c.section) {
    const breach = { id: c.id, name: c.name, cells: [...c.section.cells], height: c.section.breach }
    r.s.breaches = [...(r.s.breaches ?? []).filter(b => b.id !== c.id), breach]; c.cell = null
    return r.log('destroyed', `${c.name} queda destruida: ${breach.height ? `se abre un hueco de H${breach.height} desde el suelo (por debajo se pasa y se ve; arriba sigue la estructura)` : 'esa parte de la estructura desaparece'}.`, { actorId: c.id })
  }
  if (c.kind === 'drone' || c.kind === 'object' || c.kind === 'pilot') { c.cell = null; return r.log('destroyed', `${c.name} queda fuera de combate (${why}).`, { actorId: c.id }) }
  const pilot = c.linkId ? r.s.combatants.find(x => x.id === c.linkId && x.kind === 'pilot') : undefined
  if (annihilate) {
    c.cell = null
    if (pilot && pilot.mounted) { addStatus(pilot, 'destroyed'); r.log('destroyed', `${pilot.name} estaba adentro: muere en la fusión (p. 81).`, { actorId: pilot.id }) }
  } else if (pilot && pilot.mounted) r.log('info', `${pilot.name} puede salir del mecha destruido (DISMOUNT o EJECT, p. 80).`, { actorId: c.id })
  r.log('destroyed', `${c.name} queda DESTRUIDO (${why}).${annihilate ? ' No quedan restos.' : ' Los restos dan cobertura dura y son terreno difícil (p. 82).'}`, { actorId: c.id })
}

/**
 * Tirada de las tablas de STRUCTURE y de sobrecalentamiento: 1d6 por cada marca, vale el más bajo (p. 80–81).
 * LEGENDARY (template VETERAN, Core): "rolls all structure damage and overheating checks twice and chooses either result".
 * INFERENCIA del proyecto: la app elige el resultado más favorable (menos dobles 1 y, si no, el más alto).
 */
function tableRoll(r: Run, c: Combatant, marked: number, label: string) {
  const once = () => { const dice = Array.from({ length: Math.max(1, marked) }, () => die(r.rng, 6, `${c.name}: ${label}`)); return { dice, low: Math.min(...dice), ones: dice.filter(x => x === 1).length } }
  const a = once()
  if (!c.systems.some(s => s.id === 'npcf_legendary_veteran')) return { ...a, roll: `[${a.dice.join(', ')}] → ${a.low}` }
  const b = once(), score = (x: typeof a) => (x.ones >= 2 ? -1 : x.low)
  const best = score(b) > score(a) ? b : a
  return { ...best, roll: `[${a.dice.join(', ')}] / [${b.dice.join(', ')}] → ${best.low} (LEGENDARY: tira dos veces y elige)` }
}

/** Tabla de daño de STRUCTURE (p. 80): 1d6 por cada structure marcado, vale el más bajo. */
export function structureCheck(r: Run, c: Combatant) {
  const marked = c.stats.structure - c.structure
  diceBarrier(r.rng)   // primero se conocen los dados previos (daño), después la tabla
  const { dice, low, ones, roll } = tableRoll(r, c, marked, 'tabla de STRUCTURE')
  diceBarrier(r.rng)   // System Trauma o el chequeo de HULL se piden solo si el resultado de la tabla los requiere
  flyingNotice(r, c, 'STRUCTURE')
  if (ones >= 2) return destroy(r, c, `Crushing Hit ${roll}`)
  if (low >= 5) { addCond(r, c, 'impaired'); return r.log('structure', `Glancing Blow ${roll}: ${c.name} queda IMPAIRED hasta el fin de su próximo turno.`, { actorId: c.id }) }
  if (low >= 2) return systemTrauma(r, c, roll)
  directHit(r, c, roll)
}
export function directHit(r: Run, c: Combatant, roll: string) {
  if (c.structure >= 3) { addCond(r, c, 'stunned'); return r.log('structure', `Direct Hit ${roll}: ${c.name} queda STUNNED hasta el fin de su próximo turno.`, { actorId: c.id }) }
  if (c.structure === 2) {
    const ok = check(r, c, 'hull', 10, { label: 'Direct Hit: chequeo de HULL' }).success
    if (ok) { addCond(r, c, 'stunned'); return r.log('structure', `Direct Hit ${roll}: supera el HULL; queda STUNNED hasta el fin de su próximo turno.`, { actorId: c.id }) }
    return destroy(r, c, `Direct Hit ${roll}, falló el HULL`)
  }
  destroy(r, c, `Direct Hit ${roll} con 1 STRUCTURE`)
}
/** ARMAMENT REDUNDANCY (Dustgrave p. 72): ignora la destrucción de armas de un System Trauma, una vez por FULL REPAIR. */
export const armamentRedundancy = (c: Combatant) => c.systems.find(s => s.id === ARMAMENT_REDUNDANCY && !s.destroyed && s.uses !== 0)
/** Sistemas que System Trauma puede destruir (p. 80); los Indestructible no son objetivo válido (tag del Core). */
export const traumaSystem = (s: SystemState) => !s.destroyed && (s.kind === 'system' || s.kind === 'tech') && !s.integrated && !tagOf(s.tags, 'tg_indestructible')
export function systemTrauma(r: Run, c: Combatant, roll: string) {
  const mounts = [...new Set(c.weapons.filter(w => !w.destroyed && !w.integrated && !(w.uses === 0)).map(w => w.mount))]
  const systems = c.systems.filter(s => traumaSystem(s) && !(s.uses === 0))
  let kind: 'trauma_mount' | 'trauma_system' = d3Like(r) <= 3 ? 'trauma_mount' : 'trauma_system'
  if (kind === 'trauma_mount' && !mounts.length) kind = 'trauma_system'
  if (kind === 'trauma_system' && !systems.length) kind = 'trauma_mount'
  if ((kind === 'trauma_mount' && !mounts.length) || (kind === 'trauma_system' && !systems.length)) return directHit(r, c, `${roll} (System Trauma sin armas ni sistemas válidos)`)
  const note = kind === 'trauma_mount' ? 'Elegí un montaje: se destruyen todas sus armas.' : 'Elegí un sistema: queda destruido.'
  c.pendingChoices.push({ id: `pc${r.s.logSeq + 1}`, kind, note })
  r.log('structure', `System Trauma ${roll}: ${c.name} — ${note} (p. 80)`, { actorId: c.id })
}
export const d3Like = (r: Run) => die(r.rng, 6, 'System Trauma: 1–3 montaje, 4–6 sistema')

/** Calor (p. 81). Pasar el HEAT CAP: 1 stress, chequeo, se limpia el calor y se aplica el excedente. NPC de 1 stress: EXPOSED (p. 281). */
export function addHeat(r: Run, c: Combatant, amount: number, source: string) {
  // FAQ (p. 281): un Grunt que recibe calor externo queda destruido, sin fusión del reactor
  if (c.kind === 'npc' && (c.ref.templateIds ?? []).includes('npct_grunt') && amount > 0 && !/OVERCHARGE|SELF|OVERKILL/.test(source)) return destroy(r, c, `Grunt que recibe calor (${source}); FAQ p. 281`)
  if (!isMech(c)) return applyPacket(r, c, { parts: [{ type: 'Energy', amount, ap: true }], source: `${source} (calor como energía)` })
  if (hasStatus(c, 'shut_down')) { r.log('info', `${c.name} está SHUT DOWN: el calor se descarta (p. 72).`, { actorId: c.id }) }
  const before = dangerZone(c)
  c.heat += amount
  r.log('heat', `${c.name} toma ${amount} de calor (${c.heat}/${c.stats.heatcap}) — ${source}`, { actorId: c.id })
  while (c.heat > c.stats.heatcap && alive(c)) {
    c.heat -= c.stats.heatcap + 1
    if (c.kind === 'npc' && c.stats.stress <= 1) {
      addStatus(c, 'exposed')
      r.log('stress', `${c.name} supera su HEAT CAP: queda EXPOSED (NPC con 1 stress, p. 281).`, { actorId: c.id })
      continue
    }
    c.stress -= 1
    r.log('stress', `${c.name} pierde 1 STRESS (quedan ${Math.max(0, c.stress)}).`, { actorId: c.id })
    if (c.stress <= 0) { c.stress = 0; c.meltdownAtTurn = c.turnCount + 1; r.log('stress', `${c.name} llega a 0 STRESS: fusión del reactor al final de su próximo turno (p. 81).`, { actorId: c.id }); break }
    overheatCheck(r, c)
  }
  if (!before && dangerZone(c) && alive(c)) r.log('status', `${c.name} entra en la DANGER ZONE.`, { actorId: c.id })
}
export function overheatCheck(r: Run, c: Combatant) {
  const marked = c.stats.stress - c.stress
  diceBarrier(r.rng)
  const { low, ones, roll } = tableRoll(r, c, marked, 'tabla de sobrecalentamiento')
  diceBarrier(r.rng)   // el chequeo de ENGINEERING y el 1d6 de la fusión se piden solo si la tabla los requiere
  flyingNotice(r, c, 'STRESS')
  if (ones >= 2) { c.meltdownAtTurn = c.turnCount + 1; return r.log('stress', `Irreversible Meltdown ${roll}: el reactor de ${c.name} explota al final de su próximo turno.`, { actorId: c.id }) }
  if (low >= 5) { addCond(r, c, 'impaired'); return r.log('stress', `Emergency Shunt ${roll}: ${c.name} queda IMPAIRED hasta el fin de su próximo turno.`, { actorId: c.id }) }
  if (low >= 2) { addStatus(c, 'exposed'); return r.log('stress', `Destabilized Power Plant ${roll}: ${c.name} queda EXPOSED.`, { actorId: c.id }) }
  if (c.stress >= 3) { addStatus(c, 'exposed'); return r.log('stress', `Meltdown ${roll}: con ${c.stress} STRESS, ${c.name} queda EXPOSED.`, { actorId: c.id }) }
  if (c.stress === 2) {
    if (check(r, c, 'eng', 10, { label: 'Meltdown: chequeo de ENGINEERING' }).success) { addStatus(c, 'exposed'); return r.log('stress', `Meltdown ${roll}: supera el ENGINEERING; queda EXPOSED.`, { actorId: c.id }) }
    const n = die(r.rng, 6, `${c.name}: turnos hasta la fusión (1d6, la tira el GM)`); c.meltdownAtTurn = c.turnCount + n
    return r.log('stress', `Meltdown ${roll}: falla el ENGINEERING; el reactor explota en ${n} turnos suyos (1d6). Errata: se puede evitar repitiendo el chequeo de ENGINEERING como acción completa (p. 81).`, { actorId: c.id, gmOnly: true })
  }
  c.meltdownAtTurn = c.turnCount + 1
  r.log('stress', `Meltdown ${roll}: con 1 STRESS, el reactor de ${c.name} explota al final de su próximo turno.`, { actorId: c.id })
}

/** Fusión del reactor (p. 81) y SELF-DESTRUCT (p. 72): BURST 2, 4d6 explosivo, AGILITY save para la mitad. */
export function meltdown(r: Run, c: Combatant) {
  const here = cellOf(c)
  const roll = rollDamage(r.rng, '4d6', {})
  r.log('destroyed', `¡El reactor de ${c.name} explota! BURST 2, ${roll.total} explosivo (4d6: ${roll.dice.join(', ')}).`, { actorId: c.id, gmOnly: false })
  const victims = here && r.t.hasMap ? r.s.combatants.filter(o => o.id !== c.id && alive(o) && o.cell && (r.t.between(c, o) ?? 99) <= 2) : []
  destroy(r, c, 'fusión del reactor', true)
  for (const v of victims) {
    // REGLA DE LA MESA: el manual pide un AGILITY save sin número (p. 81); acá se tira un AGILITY check contra 10 (p. 13).
    const ok = r.s.settings.autoMeltdownSaves ? check(r, v, 'agi', 10, { label: 'AGILITY check (explosión del reactor)' }).success : false
    applyPacket(r, v, { parts: [{ type: 'Explosive', amount: ok ? halfUp(roll.total) : roll.total, ap: false }], source: `explosión de ${c.name}` })
  }
  if (!r.t.hasMap) r.log('info', 'Sin mapa: el GM aplica el daño de la explosión a quienes estén a 2 casillas.')
}
