/**
 * Exportación de fichas de PJ a PDF (carta, como las hojas de COMP/CON): piloto en la primera parte y mecha en la segunda.
 * Mismo orden de bloques que COMP/CON, con la estética de la plataforma (bandas grafito con esquina recortada, acentos naranja y cian).
 * Usa las fuentes estándar de PDF (Helvetica): no hace falta embeber archivos de fuente.
 */
import PDFDocument from 'pdfkit'
import type { MechSheet, PilotSheet, SheetAction, SheetItem } from '@vtt/lancer'

const C = { ink: '#14181d', graphite: '#1b2027', line: '#b9c0c8', faint: '#e9ecef', muted: '#5f6873', acc: '#e07a14', cy: '#1a9fb0', bad: '#c8383d', white: '#ffffff' }
const M = 36, W = 612 - 2 * M, BOTTOM = 792 - M

// Helvetica estándar = WinAnsi: lo que no entra ahí se reemplaza para no imprimir basura.
const WIN = new Set([...'€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'])
const MAP: Record<string, string> = { '−': '-', '→': '->', '←': '<-', '×': 'x', '≥': '>=', '≤': '<=', '✓': 'v', '✕': 'x', '…': '...', ' ': ' ' }
export const pdfSafe = (s: any) => [...String(s ?? '')].map(ch => MAP[ch] ?? (ch.charCodeAt(0) < 256 || WIN.has(ch) ? ch : (ch.normalize('NFKD').replace(/[^\x20-\xff]/g, '') || '?'))).join('')

type Doc = InstanceType<typeof PDFDocument>

class Sheet {
  y = M
  constructor(public doc: Doc) {}
  page() { this.doc.addPage(); this.y = M }
  ensure(h: number) { if (this.y + h > BOTTOM) this.page() }
  font(bold = false, size = 9, color = C.ink) { this.doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color); return this.doc }
  h(text: string, width: number, bold = false, size = 9) { this.font(bold, size); return this.doc.heightOfString(pdfSafe(text), { width }) }
  text(text: string, x: number, y: number, o: { width?: number; bold?: boolean; size?: number; color?: string; align?: 'left' | 'center' | 'right'; spacing?: number } = {}) {
    this.font(o.bold, o.size ?? 9, o.color ?? C.ink).text(pdfSafe(text), x, y, { width: o.width, align: o.align ?? 'left', characterSpacing: o.spacing ?? 0, lineBreak: o.width !== undefined })
  }
  /** Banda de sección grafito con la esquina recortada (como los paneles de la app). */
  band(title: string, right = '') {
    this.ensure(80) // que la banda no quede sola al pie de la página
    const d = this.doc, y = this.y, cut = 6
    d.save().moveTo(M, y).lineTo(M + W - cut, y).lineTo(M + W, y + cut).lineTo(M + W, y + 16).lineTo(M + cut, y + 16).lineTo(M, y + 16 - cut).closePath().fill(C.graphite).restore()
    d.save().rect(M, y, 3, 16).fill(C.acc).restore()
    this.text(title.toUpperCase(), M + 10, y + 4.5, { bold: true, size: 8.5, color: C.white, spacing: 1.2 })
    if (right) this.text(right, M, y + 4.5, { width: W - 10, size: 8, color: '#aeb7c1', align: 'right' })
    this.y = y + 22
  }
  /** Caja de stat: rótulo arriba, valor grande. */
  stat(x: number, y: number, w: number, label: string, value: string, accent = C.ink) {
    const d = this.doc
    d.save().lineWidth(0.6).rect(x, y, w, 34).stroke(C.line).restore()
    d.save().rect(x, y, w, 2).fill(C.cy).restore()
    this.text(label.toUpperCase(), x, y + 5, { width: w, size: 6.5, bold: true, color: C.muted, align: 'center', spacing: 0.6 })
    this.text(value, x, y + 15, { width: w, size: 14, bold: true, color: accent, align: 'center' })
  }
  statRow(items: [string, string][], h = 40) {
    this.ensure(h)
    const gap = 6, w = (W - gap * (items.length - 1)) / items.length
    items.forEach(([l, v], i) => this.stat(M + i * (w + gap), this.y, w, l, v))
    this.y += h
  }
  /** Caja para anotar a mano: valor actual (si hay) arriba y el máximo abajo. */
  track(x: number, y: number, w: number, label: string, current: string, maxLabel: string, max: string) {
    const d = this.doc
    d.save().lineWidth(0.6).rect(x, y, w, 52).stroke(C.line).restore()
    d.save().rect(x, y, w, 2).fill(C.acc).restore()
    this.text(label.toUpperCase(), x, y + 5, { width: w, size: 6.5, bold: true, color: C.muted, align: 'center', spacing: 0.6 })
    this.text(current, x, y + 15, { width: w, size: 13, bold: true, color: C.ink, align: 'center' })
    d.save().lineWidth(0.4).moveTo(x + 8, y + 32).lineTo(x + w - 8, y + 32).stroke(C.line).restore()
    if (maxLabel) {
      this.text(maxLabel.toUpperCase(), x, y + 34, { width: w, size: 5.5, color: C.muted, align: 'center', spacing: 0.4 })
      this.text(max, x, y + 41, { width: w, size: 9, bold: true, align: 'center' })
    }
  }
  /** Etiquetas como chips alineadas a la derecha. Devuelve el alto usado. */
  chips(tags: string[], y: number, dry = false) {
    if (!tags.length) return 0
    this.font(true, 6.5)
    let x = M + W - 4, row = 0
    for (const t of [...tags].reverse()) {
      const s = pdfSafe(t.toUpperCase()), w = this.doc.widthOfString(s) + 8
      if (x - w < M + 40) { x = M + W - 4; row++ }
      x -= w
      if (!dry) {
        this.doc.save().lineWidth(0.5).rect(x, y + row * 12, w, 10).stroke(C.muted).restore()
        this.text(s, x + 4, y + row * 12 + 2, { size: 6.5, bold: true, color: C.muted })
      }
      x -= 4
    }
    return (row + 1) * 12
  }
  lines(n: number, gap = 14) {
    this.ensure(n * gap)
    for (let i = 0; i < n; i++) { this.y += gap; this.doc.save().lineWidth(0.4).moveTo(M, this.y).lineTo(M + W, this.y).stroke(C.line).restore() }
    this.y += 6
  }
  para(text: string, o: { indent?: number; size?: number; color?: string; bold?: boolean } = {}) {
    if (!text) return
    const x = M + (o.indent ?? 0), w = W - (o.indent ?? 0)
    const h = this.h(text, w, o.bold, o.size ?? 8.5)
    if (h > BOTTOM - M) { this.text(text, x, this.y, { width: w, size: o.size ?? 8.5, color: o.color, bold: o.bold }); this.y = this.doc.y + 3; return } // muy largo: que pdfkit lo corte
    this.ensure(h + 3)
    this.text(text, x, this.y, { width: w, size: o.size ?? 8.5, color: o.color, bold: o.bold })
    this.y += h + 3
  }
  actions(list: SheetAction[], indent = 12) {
    for (const a of list) {
      this.para(`${a.name}${a.activation ? ` (${a.activation})` : ''}${a.frequency ? ` · ${a.frequency}` : ''}`, { indent, bold: true, size: 8, color: C.cy })
      if (a.trigger) this.para(`Trigger: ${a.trigger}`, { indent: indent + 8, size: 8 })
      if (a.detail) this.para(`${a.trigger ? 'Effect: ' : ''}${a.detail}`, { indent: indent + 8, size: 8 })
    }
  }
  /** Tarjeta de un ítem (arma, sistema, equipo): nombre, rótulo, perfil, texto, acciones y tags. */
  item(it: SheetItem) {
    const inner = W - 16
    const est = 16 + (it.profile ? this.h(it.profile, inner, true, 8.5) + 3 : 0) + (it.text ? this.h(it.text, inner, false, 8.5) + 3 : 0) + (it.onHit ? this.h(it.onHit, inner, false, 8.5) + 3 : 0) + this.chips(it.tags, 0, true) + 8
    this.ensure(Math.min(est, 260))
    const top = this.y
    this.doc.save().rect(M, top, 2, 12).fill(C.acc).restore()
    this.text(it.name.toUpperCase(), M + 8, top + 1, { bold: true, size: 9.5, spacing: 0.4 })
    this.font(true, 9.5); const nw = this.doc.widthOfString(pdfSafe(it.name.toUpperCase())) + 0.4 * it.name.length
    if (it.kind) this.text(`// ${it.kind.toUpperCase()}`, M + 14 + nw, top + 2.5, { size: 7, color: C.muted, spacing: 0.6 })
    this.y = top + 16
    if (it.profile) this.para(it.profile, { indent: 8, bold: true })
    if (it.text) this.para(it.text, { indent: 8 })
    if (it.onHit) this.para(`On hit: ${it.onHit}`, { indent: 8 })
    this.actions(it.actions)
    for (const d of it.deployables) { this.para(`${d.name}${d.stats ? ` — ${d.stats}` : ''}`, { indent: 12, bold: true, size: 8, color: C.cy }); if (d.detail) this.para(d.detail, { indent: 20, size: 8 }) }
    if (it.tags.length) { this.ensure(this.chips(it.tags, 0, true) + 2); this.y += this.chips(it.tags, this.y) + 2 }
    this.doc.save().lineWidth(0.4).moveTo(M, this.y + 2).lineTo(M + W, this.y + 2).stroke(C.faint).restore()
    this.y += 8
  }
}

/** Arma el PDF y devuelve los bytes. `parts`: qué hojas incluir. */
export function renderPcPdf(pilot: PilotSheet, mech: MechSheet | null, parts: { pilot: boolean; mech: boolean } = { pilot: true, mech: true }): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'LETTER', margin: M, autoFirstPage: true, bufferPages: true, info: { Title: pdfSafe(`${pilot.callsign || pilot.name} — ficha`), Creator: 'VTT · Lancer' } })
  const chunks: Buffer[] = []
  doc.on('data', (b: Buffer) => chunks.push(b))
  const done = new Promise<Buffer>(res => doc.on('end', () => res(Buffer.concat(chunks))))
  const s = new Sheet(doc)
  if (parts.pilot) pilotPages(s, pilot)
  if (parts.mech && mech) { if (parts.pilot) s.page(); mechPages(s, mech, pilot) }
  // pie con número de página
  const range = doc.bufferedPageRange()
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i); doc.page.margins.bottom = 0 // el pie va fuera del margen: sin esto pdfkit agrega una página
    s.text(`${pilot.callsign || pilot.name} · ${i - range.start + 1}/${range.count}`, M, 792 - 26, { width: W, size: 7, color: C.muted, align: 'right' })
  }
  doc.end()
  return done
}

function header(s: Sheet, smallL: string, big: string, sub: string, rightLabel: string, rightBig: string, rightSub = '') {
  const y = s.y
  s.text(smallL.toUpperCase(), M, y, { size: 7, bold: true, color: C.acc, spacing: 1 })
  s.text(big.toUpperCase(), M, y + 9, { size: 20, bold: true, spacing: 0.5, width: W - 130 })
  if (sub) s.text(sub.toUpperCase(), M, y + 32, { size: 8, bold: true, color: C.muted, spacing: 1, width: W - 130 })
  s.text(rightLabel.toUpperCase(), M, y, { width: W, size: 7, bold: true, color: C.acc, align: 'right', spacing: 1 })
  s.text(rightBig, M, y + 8, { width: W, size: 26, bold: true, align: 'right' })
  if (rightSub) s.text(rightSub, M, y + 38, { width: W, size: 7, color: C.muted, align: 'right' })
  s.y = y + 50
  s.doc.save().lineWidth(1).moveTo(M, s.y).lineTo(M + W, s.y).stroke(C.graphite).restore()
  s.y += 8
}

function pilotPages(s: Sheet, p: PilotSheet) {
  header(s, `Callsign // Pilot`, `${p.callsign || '—'} // ${p.name || '—'}`, p.background, `License Level ${p.licenseLevel} · Grit`, `+${p.grit}`)
  // HP del piloto para anotar + defensas
  const gap = 6, w = (W - gap * 4) / 5
  s.ensure(58)
  s.track(M, s.y, w, 'Pilot HP', p.currentHp !== null ? String(p.currentHp) : '', 'Max HP', String(p.hp))
  ;([['Armor', p.armor], ['E-Defense', p.edef], ['Evasion', p.evasion], ['Speed', p.speed]] as [string, number][]).forEach(([l, v], i) => s.stat(M + (i + 1) * (w + gap), s.y + 9, w, l, String(v)))
  s.y += 58
  s.statRow([['Hull', String(p.mechSkills.hull)], ['Agility', String(p.mechSkills.agi)], ['Systems', String(p.mechSkills.sys)], ['Engineering', String(p.mechSkills.eng)]])
  s.band('Skill Triggers')
  if (p.skills.length) {
    s.font(true, 8.5); let x = M, row = s.y
    for (const k of p.skills) {
      const t = `+${k.bonus}  ${k.name}`, w2 = s.doc.widthOfString(pdfSafe(t)) + 14
      if (x + w2 > M + W) { x = M; row += 18; s.ensure(18) }
      s.doc.save().lineWidth(0.6).rect(x, row, w2, 14).stroke(C.ink).restore()
      s.text(t, x + 7, row + 3.5, { size: 8.5, bold: true })
      x += w2 + 6
    }
    s.y = row + 22
  } else s.para('—', { color: C.muted })
  s.band('Biography'); s.para(p.biography || '—', { color: p.biography ? C.ink : C.muted })
  if (p.appearance) { s.band('Appearance'); s.para(p.appearance) }
  s.band('Notes'); if (p.notes) s.para(p.notes); s.lines(p.notes ? 2 : 5)
  s.band('Talents')
  for (const t of p.talents) {
    s.ensure(30)
    s.para(`${t.name.toUpperCase()}  ${'I'.repeat(Math.min(3, t.rank))}`, { bold: true, size: 9.5 })
    for (const r of t.ranks) { s.para(r.name, { indent: 8, bold: true, size: 8, color: C.cy }); s.para(r.text, { indent: 16 }); s.actions(r.actions, 16) }
    s.y += 3
  }
  if (!p.talents.length) s.para('—', { color: C.muted })
  if (p.coreBonuses.length) { s.band('Core Bonuses'); for (const c of p.coreBonuses) { s.para(c.name.toUpperCase(), { bold: true }); s.para(c.text, { indent: 8 }) } }
  if (p.licenses.length) { s.band('Licenses'); s.para(p.licenses.map(l => `${l.name} ${'I'.repeat(Math.min(3, l.rank))}`).join('   ·   ')) }
  if (p.reserves.length) { s.band('Reserves'); for (const r of p.reserves) { s.para(r.name.toUpperCase(), { bold: true }); if (r.text) s.para(r.text, { indent: 8 }) } }
  s.band('Pilot Loadout')
  for (const it of p.loadout) s.item(it)
  if (!p.loadout.length) s.para('—', { color: C.muted })
  if (p.bond) {
    const b = p.bond
    s.band(`Bond: ${b.name}`)
    s.para(`XP ${b.xp}/8   ·   Stress ${b.stress}/${b.maxStress}${b.isBroken ? '   ·   BROKEN' : ''}`, { bold: true })
    s.para('Ideales mayores: ' + b.majorIdeals.join(' / '))
    if (b.minorIdeal) s.para('Ideal menor: ' + b.minorIdeal)
    for (const a of b.answers) if (a.answer) s.para(`${a.question} ${a.answer}`)
    for (const x of b.powers) { s.ensure(24); s.para(x.name.toUpperCase() + (x.tag || x.frequency ? `  (${[x.tag, x.frequency].filter(Boolean).join(' · ')})` : ''), { bold: true }); s.para(x.text, { indent: 8 }) }
    if (b.burdens.length) s.para('Burdens: ' + b.burdens.map(c => `${c.title} ${c.progress}/${c.segments}`).join('   ·   '))
    if (b.clocks.length) s.para('Relojes: ' + b.clocks.map(c => `${c.title} ${c.progress}/${c.segments}`).join('   ·   '))
  }
}

function mechPages(s: Sheet, m: MechSheet, p: PilotSheet) {
  header(s, `Mech · ${p.callsign || p.name}`, m.name || m.frame, `${m.manufacturer} ${m.frame}${m.roles.length ? ' · ' + m.roles.join(' / ') : ''}`, 'Size', m.size === 0.5 ? '½' : String(m.size), `Overcharge: ${m.overcharge.join('  ')}`)
  s.statRow([['Hull', String(m.hull)], ['Agility', String(m.agi)], ['Systems', String(m.sys)], ['Engineering', String(m.eng)]])
  const cur = m.current, gap = 6
  s.ensure(118)
  const w3 = (W - gap * 2) / 3
  s.track(M, s.y, w3, 'HP', cur ? String(cur.hp) : '', 'Max HP', String(m.hp))
  s.track(M + w3 + gap, s.y, w3, 'Structure', cur ? String(cur.structure) : '', 'Max Structure', String(m.structure))
  s.track(M + 2 * (w3 + gap), s.y, w3, 'Overshield', cur?.overshield ? String(cur.overshield) : '', '', '')
  s.y += 58
  const w4 = (W - gap * 3) / 4
  s.track(M, s.y, w4, 'Heat', cur ? String(cur.heat) : '', 'Heat Capacity', String(m.heatcap))
  s.track(M + w4 + gap, s.y, w4, 'Stress', cur ? String(cur.stress) : '', 'Max Stress', String(m.stress))
  s.track(M + 2 * (w4 + gap), s.y, w4, 'Repairs', cur ? String(cur.repairs) : '', 'Repair Capacity', String(m.repcap))
  s.track(M + 3 * (w4 + gap), s.y, w4, 'Core Power', cur ? (cur.cp ? 'DISPONIBLE' : 'USADO') : '', '', '')
  s.y += 60
  s.statRow([['Armor', String(m.armor)], ['Attack Bonus', `+${m.attackBonus}`], ['Tech Attack', `${m.techAttack >= 0 ? '+' : ''}${m.techAttack}`], ['Save', String(m.save)], ['Speed', String(m.speed)]])
  s.statRow([['E-Defense', String(m.edef)], ['Evasion', String(m.evasion)], ['Sensor Range', String(m.sensors)], ['Limited Bonus', `+${m.limitedBonus}`]])
  s.band('Frame Traits')
  for (const t of m.traits) { s.para(t.name.toUpperCase(), { bold: true }); s.para(t.text, { indent: 8 }); s.actions(t.actions) }
  if (m.core) {
    s.band('Core System')
    s.para(m.core.name.toUpperCase(), { bold: true, size: 10 })
    if (m.core.text) s.para(m.core.text, { indent: 8, color: C.muted })
    if (m.core.passiveName || m.core.passiveText) { s.para(`${m.core.passiveName || 'Passive'} (Passive)`.toUpperCase(), { bold: true, indent: 8 }); s.para(m.core.passiveText, { indent: 16 }) }
    if (m.core.activeName) { s.para(`${m.core.activeName} (Active${m.core.activation ? ' · ' + m.core.activation : ''})`.toUpperCase(), { bold: true, indent: 8 }); s.para(m.core.activeText, { indent: 16 }) }
    s.actions(m.core.actions, 16)
  }
  s.band('Loadout')
  for (const mt of m.mounts) {
    s.ensure(40)
    s.para(mt.label.toUpperCase(), { bold: true, size: 8, color: C.muted })
    for (const w of mt.weapons) s.item(w)
    if (!mt.weapons.length) s.para('— vacío —', { indent: 8, color: C.muted })
  }
  s.band('Systems')
  for (const it of m.systems) s.item(it)
  if (!m.systems.length) s.para('—', { color: C.muted })
  if (m.notes) { s.band('Notes'); s.para(m.notes) }
}
