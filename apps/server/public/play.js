import { $, h, api, requireUser, mountUserBadge } from './session.js'
const user = await requireUser()
mountUserBadge(user)
const q = new URLSearchParams(location.search), cid = q.get('campaign'), main = $('#main')
const toast = (m) => { const t = $('#toast'); t.textContent = m; t.showPopover?.(); setTimeout(() => t.hidePopover?.(), 2200) }
if (!cid) location.replace('home.html')
const c = await api('/api/campaigns/' + encodeURIComponent(cid)).catch(e => { main.replaceChildren(h('p', { class: 'form-err' }, e.message)); throw e })
const gm = c.role === 'gm'
document.title = 'VTT · Jugar · ' + c.name
$('#title').replaceChildren(c.name, h('small', {}, gm ? 'Modo de juego · GM' : 'Modo de juego'))
$('#back').href = 'campaign.html?id=' + encodeURIComponent(c.id)
const enter = (id) => { location.href = 'combat.html?id=' + encodeURIComponent(id) }
const PHASE = { setup: 'En preparación', active: 'En curso', ended: 'Terminado' }

// ---------- combates en juego
async function liveSection() {
  const list = await api(`/api/campaigns/${c.id}/combats`)
  const live = list.filter(x => x.status !== 'ended'), ended = list.filter(x => x.status === 'ended')
  const card = (x) => h('div', { class: 'live-card' + (x.status === 'active' ? ' on' : '') },
    h('div', {}, h('strong', {}, x.name), h('div', { class: 'muted small' }, [PHASE[x.status], x.status === 'active' ? `ronda ${x.round}` : '', `${x.combatants} combatientes`, x.map].filter(Boolean).join(' · '))),
    h('button', { class: 'primary big', onclick: () => enter(x.id) }, x.status === 'active' ? 'Entrar al combate' : gm ? 'Abrir y preparar' : 'Entrar'))
  return { live, el: h('section', {},
    live.length ? h('div', { class: 'stack' }, ...live.map(card))
      : h('div', { class: 'panel waiting' }, gm ? h('p', {}, 'No hay combates en juego. Armá uno abajo en tres pasos.') : h('p', {}, 'Esperando a que el GM arme el combate… Esta pantalla se actualiza sola.')),
    ended.length ? h('details', { class: 'small' }, h('summary', {}, `Combates terminados (${ended.length})`), h('div', { class: 'clist' }, ...ended.map(x => h('a', { class: 'crow', href: 'combat.html?id=' + x.id }, h('strong', {}, x.name), h('span', { class: 'muted' }, `ronda ${x.round}`), h('span', { class: 'muted small' }, new Date(x.updatedAt).toLocaleString()))))) : null) }
}

// ---------- asistente del GM: encuentro → mapa → personajes
function wizard(o) {
  const st = { step: 1, enc: null, map: null, pilots: new Set(o.pilots.map(p => p.id)), auto: true, reveal: true, start: true, name: '' }
  const box = h('section', { class: 'panel wizard' })
  const steps = ['Encuentro', 'Mapa', 'Personajes']
  const stepBar = () => h('ol', { class: 'wsteps' }, ...steps.map((s, i) => h('li', { class: i + 1 === st.step ? 'on' : i + 1 < st.step ? 'done' : '' }, h('button', { onclick: () => { if (i + 1 < st.step) { st.step = i + 1; render() } } }, `${i + 1}. ${s}`))))
  const choice = (on, onclick, title, sub) => h('button', { class: 'choice' + (on ? ' on' : ''), onclick }, h('strong', {}, title), h('span', {}, sub))
  const nav = (canNext, nextLabel = 'Siguiente') => h('div', { class: 'actions' }, st.step > 1 ? h('button', { onclick: () => { st.step--; render() } }, 'Atrás') : '',
    h('button', { class: 'primary', disabled: !canNext, onclick: () => { st.step++; render() } }, nextLabel))
  function render() {
    const body = []
    if (st.step === 1) {
      body.push(h('h3', {}, '¿Qué encuentro se juega?'),
        h('div', { class: 'choices' }, ...o.encounters.map(e => choice(st.enc === e.id, () => { st.enc = e.id; const m = o.maps.find(x => x.encounterId === e.id); if (m) st.map = m.id; render() }, e.name,
          `LL${e.licenseLevel ?? '?'} · ${e.hostiles} hostiles${e.allies ? ` · ${e.allies} aliados` : ''}${e.reinforcements ? ` · ${e.reinforcements} refuerzos` : ''}`)),
          choice(st.enc === '', () => { st.enc = ''; render() }, 'Sin encuentro', 'Sumás los NPC durante el combate')),
        o.encounters.length ? null : h('p', { class: 'muted small' }, 'No hay encuentros: armalos en la pestaña Encuentros de la campaña o sumá NPC durante el combate.'),
        nav(st.enc !== null))
    } else if (st.step === 2) {
      body.push(h('h3', {}, '¿En qué mapa?'),
        h('div', { class: 'choices' }, ...o.maps.map(m => choice(st.map === m.id, () => { st.map = m.id; render() }, m.name,
          `${m.grid.cols}×${m.grid.rows}${m.hasBackground ? ' · con imagen' : ''}${m.zones.includes('adz') && m.zones.includes('edz') ? ' · ADZ/EDZ' : ' · sin zonas de despliegue'}${m.encounterId && m.encounterId === st.enc ? ' · de este encuentro' : ''}`)),
          choice(st.map === '', () => { st.map = ''; render() }, 'Sin mapa', 'Combate solo con el tracker')),
        nav(st.map !== null))
    } else {
      const enc = o.encounters.find(e => e.id === st.enc)
      const row = (p) => {
        const cnd = p.mech?.condition, cb = h('input', { type: 'checkbox', checked: st.pilots.has(p.id), onchange: (e) => { e.target.checked ? st.pilots.add(p.id) : st.pilots.delete(p.id); render() } })
        return h('label', { class: 'crow chk' }, cb, h('strong', {}, p.name), h('span', { class: 'muted' }, `${p.mine ? 'lo manejás vos' : p.player} · ${p.mech ? p.mech.name : 'sin mecha'}`),
          cnd ? h('span', { class: 'warn small', title: 'Quedó del último combate; se borra con FULL REPAIR en su ficha' }, `${cnd.hp} HP · STR ${cnd.structure} · STRESS ${cnd.stress}${cnd.destroyed ? ' · destruido' : ''}`) : h('span', { class: 'good small' }, 'entero'))
      }
      body.push(h('h3', {}, '¿Quiénes juegan?'),
        o.pilots.length ? h('div', { class: 'clist' }, ...o.pilots.map(row)) : h('p', { class: 'muted' }, 'Todavía no hay personajes en la campaña: se pueden sumar después.'),
        enc && enc.playerCount && st.pilots.size !== enc.playerCount ? h('p', { class: 'warn small' }, `El encuentro está balanceado para ${enc.playerCount} PJ y elegiste ${st.pilots.size}.`) : null,
        h('label', { class: 'field' }, 'Nombre del combate', h('input', { maxlength: '80', value: st.name, placeholder: enc?.name ?? 'Combate', oninput: (e) => { st.name = e.target.value } })),
        st.map ? h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: st.auto, onchange: (e) => { st.auto = e.target.checked } }), 'Colocar a cada bando en su zona de despliegue (ADZ / EDZ)') : null,
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: st.reveal, onchange: (e) => { st.reveal = e.target.checked } }), 'Mostrar a los jugadores los NPC desplegados (los refuerzos siguen ocultos)'),
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: st.start, onchange: (e) => { st.start = e.target.checked } }), 'Empezar la ronda 1 ya (si no, queda en preparación para acomodar tokens)'),
        h('div', { class: 'actions' }, h('button', { onclick: () => { st.step--; render() } }, 'Atrás'), h('button', { class: 'primary big', id: 'go', onclick: create }, st.start ? 'Crear y empezar' : 'Crear y entrar')))
    }
    box.replaceChildren(h('h2', {}, 'Nuevo combate'), stepBar(), ...body.filter(Boolean))
  }
  async function create() {
    $('#go').disabled = true
    try {
      const r = await api(`/api/campaigns/${c.id}/combats`, { method: 'POST', body: { name: st.name, encounterId: st.enc || null, mapId: st.map || null, pilotIds: [...st.pilots], autoPlace: st.auto } })
      if (r.warnings?.length) alert('Avisos:\n' + r.warnings.join('\n'))
      let cur = await api(`/api/combats/${r.id}`)
      const send = async (action) => { cur = await api(`/api/combats/${r.id}/actions`, { method: 'POST', body: { version: cur.combat.version, action } }) }
      if (st.reveal) for (const x of cur.view.combatants.filter(x => x.kind === 'npc' && x.deployed && !x.revealed)) await send({ type: 'reveal', id: x.id, revealed: true })
      if (st.start) await send({ type: 'start' })
      enter(r.id)
    } catch (e) { toast(e.message); $('#go').disabled = false }
  }
  render(); return box
}

async function render() {
  const { live, el } = await liveSection()
  const parts = [el]
  if (gm) parts.push(wizard(await api(`/api/campaigns/${c.id}/combat-options`)))
  else {
    const mine = await api('/api/pilots?campaign=' + encodeURIComponent(c.id))
    if (!mine.length) parts.push(h('div', { class: 'alert' }, 'Todavía no tenés personaje en esta campaña. ', h('a', { href: `campaign.html?id=${c.id}&choose=1` }, 'Elegir o crear uno')))
  }
  main.replaceChildren(...parts)
  // Atajo: si hay un único combate en curso y venís de "Jugar", el jugador entra directo
  if (!gm && q.get('auto') && live.filter(x => x.status === 'active').length === 1) enter(live.find(x => x.status === 'active').id)
  return live
}
let live = await render()
if (!gm) setInterval(async () => { const list = await api(`/api/campaigns/${c.id}/combats`).catch(() => null); if (list && list.filter(x => x.status !== 'ended').map(x => x.id + x.status).join() !== live.map(x => x.id + x.status).join()) live = await render() }, 5000)
