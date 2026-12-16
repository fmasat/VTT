/**
 * Auditoría de habilidades: matriz de cobertura de frames de PJ, sistemas de PJ, clases y templates de NPC.
 *
 * Para cada habilidad: de dónde viene (dato oficial), si existe en combate, la acción que declara el dato (costo,
 * frecuencia, usos, recarga, calor propio) y qué nivel de mecánica tiene en el motor:
 *   automatizada  código propio (automations.ts o reglas con su id)
 *   arma          ataque resuelto por el motor (daño, tags, alcance)
 *   tech          ataque/acción de tech resuelto por el motor
 *   activable     el motor cobra la acción, frecuencia, usos, recarga y calor; el efecto se aplica con "Efectos…"
 *   pasiva-motor  pasiva que el motor aplica por dato (resistencias, inmunidades, bonos de stats)
 *   pasiva-texto  pasiva que se muestra como texto y aplica la mesa
 * Y banderas del texto que el motor no cubre (moverse + atacar sin automatización, etc.).
 *
 * Uso: npx tsx tools/audit-habilidades.ts   → escribe docs/auditoria/
 */
import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LancerCatalog, PASSIVE_DEFENSES, PcCatalog, buildNpcCombatants, buildPcCombatant, emptyPilot, loadDataset, normalizePilot, type Combatant, type MechData } from '../packages/lancer/src'
import { automationFor } from '../packages/lancer/src/combat/automations'
import type { AbilityAction } from '../packages/lancer/src/combat/abilities'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const storage = createSqliteStorage(':memory:')
storage.content.upsertMany(loadDataset(join(ROOT, 'data/lancer')))
const pcat = new PcCatalog(storage.content), ncat = new LancerCatalog(storage.content)
const list = (k: string) => storage.content.list('lancer', k).map(r => ({ ...(r.data as any), _source: r.source }))

// ids con código propio en el motor (fuera de los datos)
const srcFiles: string[] = []
const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|js)$/.test(f) && !/abilities\.ts$/.test(f)) srcFiles.push(p) } }
walk(join(ROOT, 'packages/lancer/src/combat')); walk(join(ROOT, 'packages/lancer/src/pc'))
const code = srcFiles.map(f => readFileSync(f, 'utf8')).join('\n') + readFileSync(join(ROOT, 'apps/server/public/combat.js'), 'utf8')
const coded = (id: string) => !!automationFor(id) || code.includes(`'${id}'`) || code.includes(`"${id}"`)

const COST: Record<string, string> = { quick: 'rápida', full: 'completa', free: 'libre', protocol: 'protocolo', reaction: 'reacción', none: 'pasiva', quick_tech: 'quick tech', full_tech: 'full tech', invade: 'invade' }
const fmtActs = (acts?: AbilityAction[]) => (acts ?? []).map(a => `${a.name !== undefined ? '' : ''}${COST[a.cost]}${a.freq ? ` ${a.freq.n}/${a.freq.per === 'round' ? 'round' : a.freq.per === 'turn' ? 'turn' : 'scene'}` : ''}${a.coreActive ? ' (core activo)' : ''}`).join(' + ') || '—'

/** Banderas: lo que el texto pide y el motor no hace solo. */
function flags(text: string, id: string, acts: AbilityAction[] | undefined): string[] {
  const t = text.toLowerCase(), out: string[] = []
  const moves = /\b(moves?|boosts?|teleports?|flies|fly)\b/.test(t) && !/can'?t move|cannot move|immobilized/.test(t)
  const attacks = /\b(attacks?|skirmish|barrage)\b/.test(t)
  if (moves && attacks && !automationFor(id) && (acts ?? []).some(a => a.cost !== 'none')) out.push('mueve y ataca: el movimiento no está automatizado (se hace con mover/BOOST normal y el ataque con Ataque libre)')
  else if (moves && !automationFor(id) && (acts ?? []).some(a => a.cost !== 'none') && /\b(moves? (up to )?\d+|teleports?|flies \d+)/.test(t)) out.push('movimiento propio sin automatizar (reposicionar a mano)')
  return out
}

/** Palabras que indican un efecto mecánico (no solo descriptivo). */
const MECH_WORDS = /\b(resistance|immun|accuracy|difficulty|\+\d|damage|heat|save|teleport|invisible|hidden|hover|fly|flies|boost|move|engag|cover|reaction|structure|stress|evasion|armor|e-defense|range|threat|knockback|prone|slowed|immobilized|impaired|jammed|stunned|shredded|exposed|lock on|overshield|burn)\b/i

type Row = { grupo: string; fuente: string; unidad: string; habilidad: string; id: string; tipo: string; acciones: string; extra: string; combate: string; mecanica: string; estado: string; nota: string }
const rows: Row[] = []

// ---------------- frames
const pilot = (m: Partial<MechData>) => normalizePilot({ ...emptyPilot(), name: 'A', callsign: 'A', licenseLevel: 12, mechSkills: { hull: 2, agi: 2, sys: 2, eng: 2 }, mechs: [{ id: 'm', name: 'M', frameId: 'mf_standard_pattern_i_everest', notes: '', weapons: [], systems: [], ...m } as MechData] })
for (const f of list('frame')) {
  const c = buildPcCombatant('p', pilot({ frameId: f.id }), pcat, 'u')
  const add = (habilidad: string, id: string, tipo: string, s: Combatant['systems'][number] | undefined, estado: string, nota: string, mecanica?: string) => {
    const mec = mecanica ?? (!s ? '—' : coded(s.id) || coded(id) ? 'automatizada' : (s.actions ?? []).some(a => a.cost !== 'none') ? 'activable' : 'pasiva-texto')
    const pend = mec === 'pasiva-texto' && estado === 'OK' && MECH_WORDS.test(s?.effect ?? '')
    rows.push({ grupo: 'Frame', fuente: f._source, unidad: f.name, habilidad, id, tipo, acciones: fmtActs(s?.actions), extra: s?.maxUses ? `${s.maxUses}/escena` : '', combate: s ? 'sí' : 'NO', mecanica: mec, estado: !s || pend ? 'pendiente' : estado, nota: [nota, pend ? 'Pasiva con efecto mecánico que el motor no aplica solo: la resuelve la mesa.' : '', ...flags(s?.effect ?? '', s?.id ?? id, s?.actions)].filter(Boolean).join(' · ') })
  }
  for (const t of f.traits ?? []) {
    const s = c.systems.find(x => x.kind === 'trait' && x.name === t.name)
    const hasActs = (t.actions ?? []).length > 0
    const engine = (t.bonuses ?? []).length > 0 || (t.add_resist ?? []).some((x: any) => x.immunity)
    add(t.name, s?.id ?? '', 'Rasgo', s, hasActs ? 'corregido' : t.name === 'Insulated' ? 'corregido' : 'OK', hasActs ? 'Antes no se usaba la acción del dato (costo/frecuencia); ahora sí.' : t.name === 'Insulated' ? 'Inmunidad a Burn del dato ahora se aplica en combate.' : engine ? 'Bonos del dato aplicados por el Character Manager.' : '', engine && !hasActs ? 'pasiva-motor' : undefined)
  }
  const cs = f.core_system, core = c.systems.find(x => x.kind === 'core')
  const coreFix = String(cs.activation).toLowerCase() !== 'quick' || cs.use || (cs.active_actions ?? []).length || cs.deactivation
  add(`${cs.name}: ${cs.active_name ?? ''}`.trim(), core?.id ?? '', 'Core (activo)', core, coreFix || cs.efficient ? 'corregido' : 'OK',
    [String(cs.activation).toLowerCase() !== 'quick' ? `Antes se cobraba como rápida; el dato dice ${cs.activation}.` : '', cs.use ? `Duración: ${cs.use}.` : '', (cs.active_actions ?? []).length && cs.use ? `Acciones con el core activo: ${cs.active_actions.map((a: any) => a.name).join(', ')}.` : '', cs.deactivation ? `Se puede desactivar (${cs.deactivation}).` : '', cs.efficient ? 'EFFICIENT: recupera 1 CP al final de la escena en que se usó.' : ''].filter(Boolean).join(' '),
    coded(f.id) ? 'automatizada' : 'activable')
  if (cs.passive_name || cs.passive_effect || (cs.passive_actions ?? []).length) {
    const s = c.systems.find(x => x.key === 'core:passive')
    add(cs.passive_name ?? `${cs.name} (pasivo)`, s?.id ?? '', 'Core (pasivo)', s, cs.active_effect ? 'agregado' : 'OK', cs.active_effect ? 'Antes el texto pasivo se perdía cuando el core tenía parte activa.' : '', coded(f.id) && f.id === 'mf_white_witch' ? 'automatizada' : undefined)
  }
  for (const id of cs.integrated ?? []) {
    const w = c.weapons.find(x => x.id === id), sy = pcat.system(id)
    rows.push({ grupo: 'Frame', fuente: f._source, unidad: f.name, habilidad: w?.name ?? sy?.name ?? id, id, tipo: 'Integrada del core', acciones: w ? 'arma' : '—', extra: '', combate: w || sy ? 'sí' : 'NO', mecanica: w ? 'arma' : 'activable', estado: w || sy ? 'OK' : 'pendiente', nota: '' })
  }
}

// ---------------- sistemas de PJ
for (const sd of list('mech_system')) {
  const c = buildPcCombatant('p', pilot({ systems: [sd.id] }), pcat, 'u')
  const s = c.systems.find(x => x.id === sd.id)
  const acts = s?.actions ?? []
  const fixed = acts.some(a => a.cost !== 'quick' && a.cost !== 'none') || acts.length > 1 || !!s?.heatSelf || acts.some(a => a.freq)
  const tech = acts.some(a => ['quick_tech', 'full_tech', 'invade'].includes(a.cost))
  rows.push({ grupo: 'Sistema PJ', fuente: sd._source, unidad: sd.license ? `${sd.license} ${sd.license_level ?? ''}`.trim() : 'GMS', habilidad: sd.name, id: sd.id, tipo: sd.type ?? 'System', acciones: fmtActs(acts), extra: [s?.maxUses ? `Limited ${s.maxUses}` : '', s?.heatSelf ? `Heat ${s.heatSelf} self` : ''].filter(Boolean).join(', '), combate: s ? 'sí' : 'NO',
    mecanica: coded(sd.id) ? 'automatizada' : tech ? 'tech' : acts.some(a => a.cost !== 'none') ? 'activable' : 'pasiva-texto', estado: !s ? 'pendiente' : fixed ? 'corregido' : !coded(sd.id) && !acts.some(a => a.cost !== 'none') && MECH_WORDS.test(s.effect) ? 'pendiente' : 'OK',
    nota: [fixed ? `Antes se cobraba todo como rápida${s?.heatSelf ? ' y sin calor propio' : ''}${tech ? '; las acciones de tech no aparecían en Tech' : ''}.` : '', ...flags(s?.effect ?? '', sd.id, acts)].filter(Boolean).join(' · ') })
}

// ---------------- NPC
const npcRows = (grupo: string, unidad: string, source: string, c: Combatant, ids: string[], opt: Set<string>) => {
  for (const id of ids) {
    const f = ncat.getFeature(id)
    if (!f) { rows.push({ grupo, fuente: source, unidad, habilidad: id, id, tipo: '?', acciones: '—', extra: '', combate: 'NO', mecanica: '—', estado: 'pendiente', nota: 'La feature referenciada no existe en los datos.' }); continue }
    const w = c.weapons.find(x => x.id === id), s = c.systems.find(x => x.id === id)
    const tags = (f.tags ?? []).map((t: any) => t.id)
    const passiveEngine = !!(f.resistance?.length || f.immunity?.length || f.bonus || f.override)
    const acts = s?.actions
    let estado = w || s ? 'OK' : 'pendiente', nota = ''
    if (f.type === 'Reaction' && !tags.includes('tg_reaction')) { estado = 'corregido'; nota = 'Reacción sin tag en el LCP: antes la interfaz la cobraba como rápida.' }
    if (tags.includes('tg_turn')) { estado = 'corregido'; nota = 'Tag 1/turn del LCP ahora se controla.' }
    if (/^\s*(1\s*\/\s*round|once per round)/i.test(f.effect ?? '') && !tags.includes('tg_round')) { estado = 'corregido'; nota = '"1/round" del texto ahora se controla.' }
    if (id === 'npcf_lay_mines_seeder' || id === 'npcf_tripwires_seeder') { estado = 'corregido'; nota = 'Con TRIPWIRES, LAY MINES gana RECHARGE 5+.' }
    if (PASSIVE_DEFENSES[id]) { estado = 'corregido'; nota = `Resistencia/inmunidad del texto ahora la aplica el motor (${[...(PASSIVE_DEFENSES[id].resist ?? []), ...(PASSIVE_DEFENSES[id].immune ?? [])].join(', ')}).` }
    if (id === 'npcf_legendary_veteran') { estado = 'corregido'; nota = 'Tablas de STRUCTURE y calor: tira dos veces y se queda con la más favorable (inferencia: la app elige por el GM).' }
    if (id === 'npcf_chaff_grunt') { estado = 'corregido'; nota = 'Al superar una salvación no recibe daño (ni la mitad).' }
    let mec = coded(id) ? 'automatizada' : w ? 'arma' : f.type === 'Tech' ? 'tech' : (acts ?? []).some(a => a.cost !== 'none') ? 'activable' : passiveEngine || PASSIVE_DEFENSES[id] ? 'pasiva-motor' : 'pasiva-texto'
    if (id === 'npcf_legendary_veteran' || id === 'npcf_chaff_grunt') mec = 'automatizada'
    if (mec === 'pasiva-texto' && estado === 'OK' && MECH_WORDS.test(String(f.effect ?? ''))) { estado = 'pendiente'; nota = [nota, 'Pasiva con efecto mecánico que el motor no aplica solo: la resuelve la mesa (GM/jugador).'].filter(Boolean).join(' ') }
    rows.push({ grupo, fuente: source, unidad, habilidad: f.name, id, tipo: `${f.type}${opt.has(id) ? ' (opcional)' : ''}`, acciones: w ? 'arma' : fmtActs(acts),
      extra: [s?.recharge ? `Recharge ${s.recharge}+` : w?.recharge ? `Recharge ${w.recharge}+` : '', (s ?? w)?.maxUses ? `Limited ${(s ?? w)!.maxUses}` : ''].filter(Boolean).join(', '),
      combate: w || s ? 'sí' : 'NO', mecanica: mec, estado, nota: [nota, ...flags(`${f.effect ?? ''} ${f.on_hit ?? ''}`, id, acts)].filter(Boolean).join(' · ') })
  }
}
let n = 0
const unit = (classId: string, o: any = {}) => ({ id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, classId, name: classId, tier: 1 as const, templateIds: [], optionalFeatureIds: [], reinforcement: false, side: 'enemy' as const, ...o })
for (const cls of list('npc_class')) {
  const c = buildNpcCombatants(unit(cls.id, { optionalFeatureIds: [...(cls.optional_features ?? [])] }), ncat, 4)[0]
  npcRows('Clase NPC', cls.name, cls._source, c, [...(cls.base_features ?? []), ...(cls.optional_features ?? [])], new Set(cls.optional_features ?? []))
}
for (const tp of list('npc_template')) {
  const c = buildNpcCombatants(unit(tp.id === 'npct_squad' ? 'npcc_squad' : 'npcc_assault', { templateIds: [tp.id], optionalFeatureIds: [...(tp.optional_features ?? [])] }), ncat, 4)[0]
  npcRows('Template NPC', tp.name, tp._source, c, [...(tp.base_features ?? []), ...(tp.optional_features ?? [])], new Set(tp.optional_features ?? []))
}

// ---------------- salida
const out = join(ROOT, 'docs/auditoria'); mkdirSync(out, { recursive: true })
const cols: (keyof Row)[] = ['grupo', 'fuente', 'unidad', 'habilidad', 'id', 'tipo', 'acciones', 'extra', 'combate', 'mecanica', 'estado', 'nota']
const csv = [cols.join(','), ...rows.map(r => cols.map(k => `"${String(r[k]).replace(/"/g, '""')}"`).join(','))].join('\n')
writeFileSync(join(out, 'cobertura.csv'), csv + '\n')
const count = (pred: (r: Row) => boolean) => rows.filter(pred).length
const groups = ['Frame', 'Sistema PJ', 'Clase NPC', 'Template NPC']
const summary = groups.map(g => {
  const rs = rows.filter(r => r.grupo === g)
  const by = (k: keyof Row, v: string) => rs.filter(r => r[k] === v).length
  return `| ${g} | ${new Set(rs.map(r => r.unidad)).size} | ${rs.length} | ${by('combate', 'sí')} | ${by('estado', 'OK')} | ${by('estado', 'corregido')} | ${by('estado', 'agregado')} | ${by('estado', 'pendiente')} | ${by('mecanica', 'automatizada')} | ${by('mecanica', 'arma')} | ${by('mecanica', 'tech')} | ${by('mecanica', 'activable')} | ${by('mecanica', 'pasiva-motor')} | ${by('mecanica', 'pasiva-texto')} | ${rs.filter(r => /mueve|movimiento/.test(r.nota)).length} |`
}).join('\n')
const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ')
const table = (g: string) => {
  const rs = rows.filter(r => r.grupo === g)
  return ['| Unidad | Habilidad | Tipo | Acción (dato) | Usos/recarga | Mecánica | Estado | Nota |', '|---|---|---|---|---|---|---|---|', ...rs.map(r => `| ${esc(r.unidad)} | ${esc(r.habilidad)} | ${esc(r.tipo)} | ${esc(r.acciones)} | ${esc(r.extra)} | ${r.mecanica} | ${r.estado} | ${esc(r.nota)} |`)].join('\n')
}
const md = `# Auditoría de habilidades — matriz de cobertura

Generado con \`npx tsx tools/audit-habilidades.ts\`. Fuente de comparación: los paquetes oficiales de Massif (frames y sistemas de PJ: \`@massif/lancer-data\` 4.0.12, \`long-rim-data\` 1.2.2, \`wallflower-data\` 2.1.0, \`ktb-data\` 1.2.4; idénticos byte a byte a los del repo), el LCP del Core y de Wallflower para NPC, y el texto del Core Rulebook (\`/mnt/project-files/knowledge\`) para los encabezados de las features de NPC del Core. Los suplementos de NPC sin LCP (Enhanced Combat, IngFlame, OWS, Siren's Song, Dustgrave) se comparan contra los datos ya extraídos y verificados del repo (ver \`data/lancer/INDEX.md\`).

**Mecánica:** automatizada = código propio · arma / tech = ataque resuelto por el motor · activable = el motor cobra la acción del dato, frecuencia, usos, recarga y calor, y el efecto se aplica con "Efectos…" · pasiva-motor = el motor la aplica por dato (resistencias, inmunidades, bonos) · pasiva-texto = texto que aplica la mesa.
**Estado:** OK · corregido (cambió en esta auditoría) · agregado (faltaba) · pendiente (no existe o no se puede verificar).

| Grupo | Unidades | Habilidades | En combate | OK | Corregido | Agregado | Pendiente | Automatizada | Arma | Tech | Activable | Pasiva-motor | Pasiva-texto | Banderas de movimiento |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
${summary}

Detalle por grupo: [frames](frames.md) · [sistemas de PJ](sistemas-pj.md) · [clases NPC](npc-clases.md) · [templates NPC](npc-templates.md) · [CSV completo](cobertura.csv).
`
writeFileSync(join(out, 'cobertura.md'), md)
writeFileSync(join(out, 'frames.md'), `# Frames de PJ\n\n${table('Frame')}\n`)
writeFileSync(join(out, 'sistemas-pj.md'), `# Sistemas de PJ\n\n${table('Sistema PJ')}\n`)
writeFileSync(join(out, 'npc-clases.md'), `# Clases de NPC\n\n${table('Clase NPC')}\n`)
writeFileSync(join(out, 'npc-templates.md'), `# Templates de NPC\n\n${table('Template NPC')}\n`)
console.log(`${rows.length} habilidades · OK ${count(r => r.estado === 'OK')} · corregido ${count(r => r.estado === 'corregido')} · agregado ${count(r => r.estado === 'agregado')} · pendiente ${count(r => r.estado === 'pendiente')}`)
