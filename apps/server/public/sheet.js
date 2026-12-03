// Fichas de lectura (piloto, mecha y NPC) con el orden de las hojas de COMP/CON y la estética de la plataforma.
// Los datos vienen resueltos del servidor (/sheet); acá solo se dibujan.
import { h, api } from './session.js'

const num = (v) => (v === null || v === undefined ? '—' : String(v))
const sg = (v) => (v >= 0 ? `+${v}` : String(v))
const size = (v) => (v === 0.5 ? '½' : String(v))

const stat = (label, value, cls = '') => h('div', { class: 'sh-stat ' + cls }, h('span', {}, label), h('b', {}, value))
/** Caja de recurso: actual / máximo (actual vacío si no hay dato, para anotar en papel). */
const track = (label, cur, max, maxLabel) => h('div', { class: 'sh-track' }, h('span', {}, label), h('b', {}, cur === null || cur === undefined ? '' : String(cur), max !== undefined && max !== null ? h('small', {}, ` / ${max}`) : null), maxLabel ? h('em', {}, maxLabel) : null)
const band = (title, right) => h('div', { class: 'sh-band' }, h('span', {}, title), right ? h('small', {}, right) : null)
const chips = (tags) => tags?.length ? h('div', { class: 'sh-chips' }, tags.map(t => h('span', {}, t))) : null
const txt = (s, cls = '') => s ? h('p', { class: 'sh-txt ' + cls }, s) : null

function actions(list) {
  return (list ?? []).map(a => h('div', { class: 'sh-act' },
    h('div', { class: 'sh-act-h' }, '⟶ ', a.name, a.activation ? h('small', {}, ` (${a.activation})`) : null, a.frequency ? h('small', {}, ` · ${a.frequency}`) : null),
    a.trigger ? h('p', { class: 'sh-txt' }, h('b', {}, 'Trigger: '), a.trigger) : null,
    a.detail ? h('p', { class: 'sh-txt' }, a.trigger ? h('b', {}, 'Effect: ') : null, a.detail) : null))
}
function item(it) {
  return h('article', { class: 'sh-item' },
    h('header', {}, h('strong', {}, it.name), it.kind ? h('small', {}, '// ' + it.kind) : null),
    it.profile ? h('div', { class: 'sh-prof' }, it.profile) : null,
    txt(it.text), it.onHit ? h('p', { class: 'sh-txt' }, h('b', {}, 'On hit: '), it.onHit) : null,
    actions(it.actions),
    (it.deployables ?? []).map(d => h('div', { class: 'sh-act' }, h('div', { class: 'sh-act-h' }, '◆ ', d.name, d.stats ? h('small', {}, ' — ' + d.stats) : null), txt(d.detail))),
    chips(it.tags))
}

export function renderPilot(p) {
  return h('div', { class: 'sheet' },
    h('div', { class: 'sh-head' },
      h('div', {}, h('small', {}, 'Callsign // Pilot'), h('h2', {}, `${p.callsign || '—'} // ${p.name || '—'}`), h('div', { class: 'sh-sub' }, p.background)),
      h('div', { class: 'sh-grit' }, h('small', {}, `License Level ${p.licenseLevel} · Grit`), h('b', {}, sg(p.grit)))),
    h('div', { class: 'sh-row' }, track('Pilot HP', p.currentHp, p.hp), stat('Armor', num(p.armor)), stat('E-Defense', num(p.edef)), stat('Evasion', num(p.evasion)), stat('Speed', num(p.speed))),
    h('div', { class: 'sh-row' }, stat('Hull', num(p.mechSkills.hull), 'skill'), stat('Agility', num(p.mechSkills.agi), 'skill'), stat('Systems', num(p.mechSkills.sys), 'skill'), stat('Engineering', num(p.mechSkills.eng), 'skill')),
    band('Skill Triggers'), h('div', { class: 'sh-skills' }, p.skills.length ? p.skills.map(s => h('span', {}, h('b', {}, `+${s.bonus}`), ' ', s.name)) : h('span', { class: 'muted' }, '—')),
    band('Biography'), txt(p.biography || '—'),
    p.appearance ? [band('Appearance'), txt(p.appearance)] : null,
    p.notes ? [band('Notes'), txt(p.notes)] : null,
    band('Talents'),
    p.talents.map(t => h('article', { class: 'sh-item' },
      h('header', {}, h('strong', {}, t.name), h('small', {}, '// rango ' + 'I'.repeat(Math.min(3, t.rank)))),
      t.ranks.map(r => h('div', { class: 'sh-rank' }, h('div', { class: 'sh-act-h' }, r.name), txt(r.text), actions(r.actions))))),
    p.coreBonuses.length ? [band('Core Bonuses'), p.coreBonuses.map(c => h('article', { class: 'sh-item' }, h('header', {}, h('strong', {}, c.name)), txt(c.text)))] : null,
    p.licenses.length ? [band('Licenses'), h('div', { class: 'sh-skills' }, p.licenses.map(l => h('span', {}, l.name, ' ', h('b', {}, 'I'.repeat(Math.min(3, l.rank))))))] : null,
    p.reserves.length ? [band('Reserves'), p.reserves.map(r => h('article', { class: 'sh-item' }, h('header', {}, h('strong', {}, r.name)), txt(r.text)))] : null,
    band('Pilot Loadout'), p.loadout.length ? p.loadout.map(item) : txt('—'),
    p.bond ? bondBlock(p.bond) : null)
}
const clk = (c) => h('span', {}, c.title || '—', ' ', h('b', {}, `${c.progress}/${c.segments}`))
function bondBlock(b) {
  return [band(`Bond: ${b.name}`),
    h('div', { class: 'sh-skills' }, h('span', {}, 'XP ', h('b', {}, `${b.xp}/8`)), h('span', {}, 'Stress ', h('b', {}, `${b.stress}/${b.maxStress}`)), b.isBroken ? h('span', {}, h('b', {}, 'BROKEN')) : null),
    txt('Ideales mayores: ' + b.majorIdeals.join(' / ')), b.minorIdeal ? txt('Ideal menor: ' + b.minorIdeal) : null,
    b.answers.filter(a => a.answer).map(a => txt(`${a.question} ${a.answer}`)),
    b.powers.map(x => h('article', { class: 'sh-item' }, h('header', {}, h('strong', {}, x.name), x.tag || x.frequency ? h('small', {}, '// ' + [x.tag, x.frequency].filter(Boolean).join(' · ')) : null), txt(x.text))),
    b.burdens.length ? [h('div', { class: 'sh-act-h' }, 'Burdens'), h('div', { class: 'sh-skills' }, b.burdens.map(clk))] : null,
    b.clocks.length ? [h('div', { class: 'sh-act-h' }, 'Relojes'), h('div', { class: 'sh-skills' }, b.clocks.map(clk))] : null]
}

export function renderMech(m, pilot) {
  if (!m) return h('div', { class: 'sheet' }, h('p', { class: 'muted' }, 'El piloto no tiene un mecha válido.'))
  const c = m.current
  return h('div', { class: 'sheet' },
    h('div', { class: 'sh-head' },
      h('div', {}, h('small', {}, `Mech · ${pilot?.callsign || pilot?.name || ''}`), h('h2', {}, m.name || m.frame), h('div', { class: 'sh-sub' }, `${m.manufacturer} ${m.frame}${m.roles.length ? ' · ' + m.roles.join(' / ') : ''}`)),
      h('div', { class: 'sh-grit' }, h('small', {}, 'Size'), h('b', {}, size(m.size)),
        h('div', { class: 'sh-oc' }, h('small', {}, 'Overcharge'), m.overcharge.map((x, i) => h('span', { class: c && i < c.overcharge ? 'on' : '' }, x))))),
    h('div', { class: 'sh-row' }, stat('Hull', num(m.hull), 'skill'), stat('Agility', num(m.agi), 'skill'), stat('Systems', num(m.sys), 'skill'), stat('Engineering', num(m.eng), 'skill')),
    h('div', { class: 'sh-row' }, track('HP', c?.hp, m.hp, 'Max HP'), track('Structure', c?.structure, m.structure, 'Max Structure'), track('Overshield', c?.overshield || null)),
    h('div', { class: 'sh-row' }, track('Heat', c?.heat, m.heatcap, 'Heat Capacity'), track('Stress', c?.stress, m.stress, 'Max Stress'), track('Repairs', c?.repairs, m.repcap, 'Repair Capacity'),
      h('div', { class: 'sh-track sh-cp' + (c && !c.cp ? ' used' : '') }, h('span', {}, 'Core Power'), h('b', {}, c ? (c.cp ? '▮ DISPONIBLE' : '▯ USADO') : ''))),
    c?.burn ? h('div', { class: 'sh-warn' }, `BURN ${c.burn}`) : null,
    h('div', { class: 'sh-row' }, stat('Armor', num(m.armor)), stat('Attack Bonus', sg(m.attackBonus)), stat('Tech Attack', sg(m.techAttack)), stat('Save', num(m.save)), stat('Speed', num(m.speed))),
    h('div', { class: 'sh-row' }, stat('E-Defense', num(m.edef)), stat('Evasion', num(m.evasion)), stat('Sensor Range', num(m.sensors)), stat('Limited Bonus', sg(m.limitedBonus))),
    band('Frame Traits'), h('div', { class: 'sh-cols' }, m.traits.map(t => h('article', { class: 'sh-item' }, h('header', {}, h('strong', {}, t.name)), txt(t.text), actions(t.actions)))),
    m.core ? [band('Core System'), h('article', { class: 'sh-item core' },
      h('header', {}, h('strong', {}, m.core.name)), txt(m.core.text, 'muted'),
      m.core.passiveName || m.core.passiveText ? [h('div', { class: 'sh-act-h' }, `${m.core.passiveName || 'Passive'} (Passive)`), txt(m.core.passiveText)] : null,
      m.core.activeName ? [h('div', { class: 'sh-act-h' }, `${m.core.activeName} (Active${m.core.activation ? ' · ' + m.core.activation : ''})`), txt(m.core.activeText)] : null,
      actions(m.core.actions))] : null,
    band('Loadout'),
    m.mounts.map(mt => h('section', { class: 'sh-mount' }, h('div', { class: 'sh-mount-h' }, mt.label), mt.weapons.length ? mt.weapons.map(item) : h('p', { class: 'muted' }, '— vacío —'))),
    band('Systems'), m.systems.length ? m.systems.map(item) : txt('—'),
    m.notes ? [band('Notes'), txt(m.notes)] : null)
}

/** Ficha de NPC (como la de COMP/CON, más reducida) con el orden y la estética de las de PJ. */
export function renderNpc(n) {
  const c = n.current, oc = n.kind === 'npc' && n.heatcap > 0
  return h('div', { class: 'sheet' },
    h('div', { class: 'sh-head' },
      h('div', {}, h('small', {}, [n.role, n.kind === 'npc' ? 'NPC' : null].filter(Boolean).join(' · ') || 'NPC'), h('h2', {}, n.name),
        h('div', { class: 'sh-sub' }, `${n.className}${n.tier ? ' · Tier ' + n.tier : ''}${n.templates.length ? ' · ' + n.templates.join(', ') : ''}`),
        n.pilotName ? h('div', { class: 'sh-pilot' }, h('span', {}, 'Piloto'), ' ', n.pilotName) : null),
      h('div', { class: 'sh-grit' }, h('small', {}, 'Size'), h('b', {}, size(n.size)))),
    h('div', { class: 'sh-row' }, stat('Hull', sg(n.hull), 'skill'), stat('Agility', sg(n.agi), 'skill'), stat('Systems', sg(n.sys), 'skill'), stat('Engineering', sg(n.eng), 'skill')),
    h('div', { class: 'sh-row' }, track('HP', c.hp, n.hp, 'Max HP'), track('Structure', c.structure, n.structure, 'Max Structure'), track('Overshield', c.overshield || null), track('Activations', null, n.activations)),
    h('div', { class: 'sh-row' }, track('Heat', n.heatcap ? c.heat : null, n.heatcap || '—', 'Heat Capacity'), track('Stress', c.stress, n.stress, 'Max Stress'), track('Burn', c.burn || null), oc ? track('Overcharge', c.overcharge || null) : null),
    h('div', { class: 'sh-row' }, stat('Armor', num(n.armor)), stat('Evasion', num(n.evasion)), stat('E-Defense', num(n.edef)), stat('Speed', num(n.speed)), stat('Sensor Range', num(n.sensors))),
    h('div', { class: 'sh-row' }, stat('Save Target', num(n.save)), stat('Grapple', sg(n.tierBonus)), stat('Ram', sg(n.tierBonus)), stat('Tier Bonus', sg(n.tierBonus))),
    n.resist.length || n.immune.length ? h('div', { class: 'sh-skills' }, n.resist.map(r => h('span', {}, h('b', {}, 'RES'), ' ', r)), n.immune.map(r => h('span', {}, h('b', {}, 'INMUNE'), ' ', r))) : null,
    band('Features'),
    n.features.length ? n.features.map(f => h('article', { class: 'sh-item' },
      h('header', {}, h('strong', {}, f.name), h('small', {}, '// ' + f.kind)),
      f.profile ? h('div', { class: 'sh-prof' }, f.profile) : null,
      f.trigger ? h('p', { class: 'sh-txt' }, h('b', {}, 'Trigger: '), f.trigger) : null,
      txt(f.text), f.onHit ? h('p', { class: 'sh-txt' }, h('b', {}, 'On hit: '), f.onHit) : null,
      chips(f.tags))) : txt('—'))
}

async function download(url, toast) {
  try {
    const r = await fetch(url)
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Error ${r.status}`)
    const name = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? 'ficha.pdf'
    const a = h('a', { href: URL.createObjectURL(await r.blob()), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000)
  } catch (e) { toast?.(e.message, true) }
}

/** Abre la ficha en una ventana. `url`: endpoint /sheet del servidor. */
/** @param {string} url @param {{ toast?: (m: string, bad?: boolean) => void }} [opts] */
export async function openSheet(url, { toast = undefined } = {}) {
  let data
  try { data = await api(url) } catch (e) { toast?.(e.message, true); return }
  const d = h('dialog', { class: 'sheet-dlg', 'data-lang': 'game' })
  const body = h('div', { class: 'dlg-body sheet-body' })
  let tab = data.tab ?? 'pilot'
  const title = data.type === 'pc' ? (data.pilot.callsign || data.pilot.name) : data.npc.name
  const tabs = h('div', { class: 'sh-tabs' })
  const pdfQ = (part) => data.pdf + (data.pdf.includes('?') ? '&' : '?') + new URLSearchParams({ ...(data.mechId ? { mech: data.mechId } : {}), ...(part ? { part } : {}) })
  function render() {
    if (data.type === 'npc') { body.replaceChildren(renderNpc(data.npc)); return }
    tabs.replaceChildren(...[
      h('button', { class: tab === 'pilot' ? 'on' : '', onclick: () => { tab = 'pilot'; body.scrollTop = 0; render() } }, 'Piloto'),
      h('button', { class: tab === 'mech' ? 'on' : '', onclick: () => { tab = 'mech'; body.scrollTop = 0; render() } }, 'Mecha'),
      data.mechs?.length > 1 && tab === 'mech' ? h('select', { onchange: async (e) => { try { const n = await api(url + (url.includes('?') ? '&' : '?') + 'mech=' + encodeURIComponent(e.target.value)); data = { ...n, mechId: e.target.value }; render() } catch (er) { toast?.(er.message, true) } } },
        data.mechs.map(m => h('option', { value: m.id, selected: m.id === (data.mechId ?? data.mechs.find(x => x.active)?.id) }, `${m.name || '—'} · ${m.frame}`))) : null,
      data.pdf ? h('span', { class: 'sh-pdf' },
        h('button', { class: 'primary', title: 'Piloto y mecha en un PDF (carta, como las hojas de COMP/CON)', onclick: () => download(pdfQ(''), toast) }, 'Exportar PDF'),
        h('button', { title: 'Solo la hoja de la pestaña actual', onclick: () => download(pdfQ(tab), toast) }, tab === 'pilot' ? 'PDF piloto' : 'PDF mecha')) : null].filter(Boolean))
    body.replaceChildren(tab === 'pilot' ? renderPilot(data.pilot) : renderMech(data.mech, data.pilot))
  }
  d.append(h('div', { class: 'dlg-head' }, h('h2', {}, 'FICHA · ', title), data.type === 'pc' ? tabs : null,
    h('button', { onclick: () => d.close() }, 'Cerrar')), body)
  d.addEventListener('close', () => d.remove())
  document.body.append(d); render(); d.showModal()
}
