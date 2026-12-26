import { $, h, api, requireUser, mountUserBadge, t } from './session.js'
import { connectCampaign, mountChat, mountJournal, showEntry } from './table.js'
import { runTour, tourSeen } from './tour.js'
const user = await requireUser()
mountUserBadge(user)
const q = new URLSearchParams(location.search), main = $('#main')
const toast = (m, bad = false) => { const t = $('#toast'); t.textContent = m; t.style.background = bad ? 'var(--bad)' : ''; t.showPopover?.(); setTimeout(() => t.hidePopover?.(), 1800) }
const fail = (e) => main.replaceChildren(h('p', { class: 'form-err' }, e.message), h('a', { href: 'home.html' }, 'Volver al inicio'))

// ---------- Crear: 1) ruleset, 2) nombre
async function createFlow() {
  document.title = 'VTT · Nueva campaña'
  $('#title').replaceChildren('Nueva campaña')
  const rulesets = await api('/api/rulesets')
  let picked = rulesets.length === 1 ? rulesets[0].id : null
  const render = () => {
    main.replaceChildren(
      h('p', { class: 'step' }, 'Paso 1 de 2'), h('h2', { class: 'lead' }, '¿Con qué sistema vas a jugar?'),
      h('div', { class: 'choices', role: 'radiogroup' }, ...rulesets.map(r => h('button', {
        class: 'choice' + (picked === r.id ? ' on' : ''), role: 'radio', 'aria-checked': String(picked === r.id), onclick: () => { picked = r.id; render() }
      }, h('strong', {}, r.name), h('span', {}, 'Ruleset ' + r.id)))),
      picked ? h('form', { class: 'stack panel', onsubmit: submit, novalidate: true },
        h('p', { class: 'step' }, 'Paso 2 de 2'),
        h('label', {}, 'Nombre de la campaña', h('input', { id: 'name', maxlength: '80', required: true, autofocus: true, placeholder: 'p. ej. Operación Cielo Roto' })),
        h('p', { id: 'err', class: 'form-err', role: 'alert' }),
        h('button', { class: 'primary big', id: 'go' }, 'Crear campaña')) : null)
    $('#name')?.focus()
  }
  async function submit(e) {
    e.preventDefault()
    const name = $('#name').value.trim(); if (!name) return ($('#err').textContent = 'Poné un nombre')
    $('#go').disabled = true
    try { const c = await api('/api/campaigns', { method: 'POST', body: { name, rulesetId: picked } }); location.replace('campaign.html?id=' + c.id + '&created=1') }
    catch (err) { $('#err').textContent = err.message; $('#go').disabled = false }
  }
  render()
}

// ---------- Ver campaña
async function viewFlow(id) {
  const c = await api('/api/campaigns/' + encodeURIComponent(id))
  const r = c.ruleset, gm = c.role === 'gm', cq = 'campaign=' + encodeURIComponent(c.id)
  document.title = 'VTT · ' + c.name
  $('#title').replaceChildren(c.name, h('small', {}, r?.name ?? c.rulesetId))

  const codeBox = gm ? h('div', { class: 'codebox panel' },
    h('div', {}, h('div', { class: 'muted small' }, 'Código para que se unan los jugadores'), h('span', { class: 'code', id: 'code' }, c.joinCode)),
    h('button', { onclick: async () => { await navigator.clipboard?.writeText($('#code').textContent); toast('Código copiado') } }, 'Copiar'),
    h('button', { title: 'Mostrar las direcciones de la red local y un QR para entrar desde el teléfono', onclick: () => showLan(c.joinCode) }, 'QR de la red local')) : null

  // Enlace de voz de la mesa: el GM lo carga; todos lo ven
  const voiceBox = (gm || c.voiceUrl) ? h('div', { class: 'voicebox panel' },
    h('div', { class: 'muted small' }, 'Voz de la mesa'),
    c.voiceUrl ? h('a', { href: c.voiceUrl, target: '_blank', rel: 'noopener noreferrer', class: 'btn' }, '🎧 Entrar al canal de voz') : h('span', { class: 'muted' }, 'Sin enlace'),
    gm ? h('button', { class: 'mini', onclick: async () => {
      const v = prompt('Enlace del canal de voz (Discord, Jitsi…). Vacío para quitarlo.', c.voiceUrl ?? '')
      if (v === null) return
      try { const r = await api(`/api/campaigns/${c.id}/voice`, { method: 'PUT', body: { url: v } }); c.voiceUrl = r.voiceUrl; toast(r.voiceUrl ? 'Enlace de voz guardado' : 'Enlace de voz quitado'); viewFlow(id) } catch (e) { toast(e.message, true) }
    } }, c.voiceUrl ? 'Cambiar' : 'Agregar enlace') : null) : null

  // tiempo real de la mesa: chat, cambios del journal y handouts que muestra el GM
  let chatCtl = null, journalCtl = null
  const W = /** @type {any} */ (window)
  if (!W.__tableStream) W.__tableStream = connectCampaign(c.id, {
    chat: (m) => { if (chatCtl) chatCtl.push(m); else if (m.userId !== user.id) toast(`${m.displayName}: ${m.kind === 'roll' ? 'tiró ' + m.data.total : m.text}`.slice(0, 90)) },
    journal: () => journalCtl?.refresh(),
    handout: (x) => showEntry(x.id, { by: x.by })
  })
  const tabs = gm
    ? [['enc', 'Encuentros'], ['maps', 'Mapas'], ['combats', 'Combates'], ['party', 'Personajes del grupo'], ['journal', 'Journal'], ['chat', 'Chat'], ['members', 'Miembros']]
    : [['mine', 'Mis personajes'], ['combats', 'Combates'], ['maps', 'Mapas'], ['journal', 'Journal'], ['chat', 'Chat'], ['members', 'Miembros']]
  let tab = q.get('choose') ? 'mine' : q.get('tab') && tabs.some(t => t[0] === q.get('tab')) ? q.get('tab') : tabs[0][0]
  const body = h('section', { id: 'tab-body' })
  const bar = h('div', { class: 'tabs', role: 'tablist' })
  const renderBar = () => bar.replaceChildren(...tabs.map(([k, label]) => h('button', { role: 'tab', 'aria-selected': String(k === tab), onclick: () => { tab = k; renderBar(); renderTab() } }, label)))

  /** Fila de una lista con acciones del GM a la derecha. */
  const gmRow = (link, ...acts) => gm ? h('div', { class: 'maprow' }, link, h('div', { class: 'rowacts' }, ...acts)) : link
  /** Acción del GM desde una lista: confirma, llama a la API y actualiza la pestaña. */
  const listAction = async (el, ask, run, done) => {
    const from = tab
    el.disabled = true
    try {
      if (confirm(ask.filter(Boolean).map(x => t(x)).join('\n\n'))) { await run(); toast(done); if (tab === from) return renderTab() }
    } catch (err) { toast(err.message, true) }
    el.disabled = false
  }
  const delBtn = (title, url, ask, done) => h('button', { class: 'mini danger', title, onclick: (e) => listAction(e.currentTarget, ask, () => api(url, { method: 'DELETE' }), done) }, 'Eliminar')

  const kickBtn = (m) => h('button', { class: 'mini danger', title: 'Quitar al jugador de la campaña', 'aria-label': `Quitar a ${m.displayName}`, onclick: (e) => listAction(e.currentTarget,
    [`¿Quitar a ${m.displayName} de la campaña? Sus personajes también salen, pero los conserva en su cuenta.`],
    async () => { await api(`/api/campaigns/${c.id}/members/${encodeURIComponent(m.userId)}`, { method: 'DELETE' }); c.members = c.members.filter(x => x !== m) }, 'Jugador fuera de la campaña') }, 'Quitar jugador')
  const leave = async (e) => {
    const btn = e.currentTarget
    if (!confirm(t(`¿Salir de la campaña "${c.name}"? Conservás tus personajes y mechas en tu cuenta. Para volver vas a necesitar el código.`))) return
    btn.disabled = true
    try { await api(`/api/campaigns/${c.id}/members/${encodeURIComponent(user.id)}`, { method: 'DELETE' }); location.replace('home.html?removed=1') }
    catch (err) { toast(err.message, true); btn.disabled = false }
  }

  async function renderTab() {
    chatCtl = null; journalCtl = null
    body.replaceChildren(h('p', { class: 'muted' }, 'Cargando…'))
    try {
      if (tab === 'enc') {
        const list = await api('/api/encounters?' + cq)
        body.replaceChildren(h('div', { class: 'actions' }, h('a', { class: 'btn primary', href: `${r.routes.encounters}?${cq}` }, 'Nuevo encuentro')),
          list.length ? h('div', { class: 'clist' }, ...list.map(e => gmRow(h('a', { class: 'crow', href: `${r.routes.encounters}?${cq}&open=${e.id}` },
            h('strong', {}, e.name), h('span', { class: 'muted' }, `LL${e.licenseLevel} · ${e.playerCount} PJ · ${e.units} NPC`), h('span', { class: 'muted small' }, new Date(e.updatedAt).toLocaleString())),
            delBtn('Eliminar encuentro', '/api/encounters/' + encodeURIComponent(e.id), [`¿Eliminar el encuentro "${e.name}"? No se puede deshacer.`], 'Encuentro eliminado'))))
            : h('p', { class: 'muted' }, 'Todavía no hay encuentros en esta campaña.'))
      } else if (tab === 'maps') {
        const list = await api(`/api/campaigns/${c.id}/maps`)
        const open = (id) => `maps.html?id=${encodeURIComponent(id)}`
        const remove = async (m, btn) => {
          btn.disabled = true
          try {
            // el combate no se borra con el mapa, pero se queda sin él: avisar antes
            const used = (await api(`/api/campaigns/${c.id}/combats`)).filter(x => x.mapId === m.id).map(x => x.name)
            const ask = [`¿Eliminar el mapa "${m.name}"? No se puede deshacer.`, used.length ? `Estos combates van a quedar sin mapa: ${used.join(', ')}` : ''].filter(Boolean)
            if (!confirm(ask.map(x => t(x)).join('\n\n'))) { btn.disabled = false; return }
            await api('/api/maps/' + encodeURIComponent(m.id), { method: 'DELETE' })
            toast('Mapa eliminado'); if (tab === 'maps') renderTab()
          } catch (err) { toast(err.message, true); btn.disabled = false }
        }
        const link = (m) => h('a', { class: 'crow', href: open(m.id) },
          h('strong', {}, m.name),
          h('span', { class: 'muted' }, `${m.grid.type === 'hex' ? 'Hex' : 'Cuadrada'} ${m.grid.cols}×${m.grid.rows}${m.hasBackground ? ' · con imagen' : ''}${m.encounter ? ' · ' + (m.encounter.name ?? 'encuentro') : ''}`),
          h('span', { class: 'muted small' }, new Date(m.updatedAt).toLocaleString()))
        // cambia en el lugar: volver a pedir la lista la reordena por fecha y la fila saltaría
        const visBtn = (m) => {
          const btn = h('button', { class: 'mini vis', onclick: async () => {
            btn.disabled = true
            try {
              const { map } = await api('/api/maps/' + encodeURIComponent(m.id), { method: 'PUT', body: { version: m.version, visibleToPlayers: !m.visibleToPlayers } })
              m.version = map.version; m.visibleToPlayers = map.visibleToPlayers; paint()
              toast(m.visibleToPlayers ? 'Los jugadores ya ven el mapa' : 'Mapa oculto para los jugadores')
            } catch (err) { toast(err.message, true); if (err.status === 409 && tab === 'maps') renderTab() }
            btn.disabled = false
          } })
          const paint = () => {
            btn.textContent = m.visibleToPlayers ? 'Visible' : 'Oculto'
            btn.title = m.visibleToPlayers ? 'Ocultar a los jugadores' : 'Mostrar a los jugadores'
            btn.classList.toggle('on', m.visibleToPlayers)
          }
          paint(); return btn
        }
        const row = (m) => gmRow(link(m), visBtn(m),
          h('button', { class: 'mini danger', title: 'Eliminar mapa', onclick: (e) => remove(m, e.currentTarget) }, 'Eliminar'))
        const create = async (e) => {
          e.preventDefault()
          const btn = e.target.querySelector('button'); btn.disabled = true
          try { const m = await api(`/api/campaigns/${c.id}/maps`, { method: 'POST', body: { name: e.target.querySelector('input').value } }); location.href = open(m.id) }
          catch (err) { toast(err.message); btn.disabled = false }
        }
        body.replaceChildren(...[
          gm ? h('form', { class: 'newmap', onsubmit: create }, h('input', { maxlength: '80', placeholder: 'Nombre del mapa nuevo', 'aria-label': 'Nombre del mapa nuevo' }), h('button', { class: 'primary' }, 'Nuevo mapa')) : null,
          list.length ? h('div', { class: 'clist' }, ...list.map(row))
            : h('p', { class: 'muted' }, gm ? 'Todavía no hay mapas. Creá uno, subí la imagen de fondo y ajustá la grilla.' : 'El GM todavía no compartió mapas.')].filter(Boolean))
      } else if (tab === 'combats') {
        const list = await api(`/api/campaigns/${c.id}/combats`)
        const open = (id) => `combat.html?id=${encodeURIComponent(id)}`
        const phase = { setup: 'Preparación', active: 'En curso', ended: 'Terminado' }
        const row = (x) => gmRow(h('a', { class: 'crow', href: open(x.id) },
          h('strong', {}, x.name, h('span', { class: 'tag' + (x.status === 'active' ? ' gm' : '') }, phase[x.status] ?? x.status)),
          h('span', { class: 'muted' }, [x.status !== 'setup' ? `Ronda ${x.round}` : '', `${x.combatants} combatientes`, x.encounter, x.map].filter(Boolean).join(' · ')),
          h('span', { class: 'muted small' }, new Date(x.updatedAt).toLocaleString())),
          delBtn('Eliminar combate', '/api/combats/' + encodeURIComponent(x.id), [
            x.status === 'active' ? 'ATENCIÓN: este combate está en curso. Se corta para todos y el daño no se guarda en las fichas.' : '',
            `¿Eliminar el combate "${x.name}"? No se puede deshacer.`], 'Combate eliminado'))
        const form = gm ? h('div', { class: 'actions' }, h('a', { class: 'btn primary', href: `play.html?campaign=${encodeURIComponent(c.id)}` }, 'Nuevo combate')) : null
        body.replaceChildren(...[form,
          list.length ? h('div', { class: 'clist' }, ...list.map(row)) : h('p', { class: 'muted' }, gm ? 'Todavía no hay combates. Elegí un encuentro y un mapa.' : 'El GM todavía no armó combates.')].filter(Boolean))
      } else if (tab === 'party') {
        const list = await api(`/api/campaigns/${c.id}/pilots`)
        const state = (p) => h('span', { class: p.valid ? (p.complete ? 'good' : 'warn') : 'bad' }, p.valid ? (p.complete ? 'Completo' : 'Pendiente') : 'Con errores')
        const targets = c.members.filter(m => m.role === 'player')
        const post = (path, body) => api(`/api/campaigns/${c.id}/${path}`, { method: 'POST', body })
        const assign = (p) => h('select', { 'aria-label': `Asignar ${p.name} a un jugador`, disabled: !targets.length, title: targets.length ? 'El jugador recibe su propia copia' : 'Todavía no hay jugadores en la campaña', onchange: async (e) => {
          const el = e.currentTarget, m = targets.find(x => x.userId === el.value); if (!m) return
          await listAction(el, [`¿Asignar "${p.name}" a ${m.displayName}? Recibe su propia copia.`], () => post('assign-pregen', { pilotId: p.id, userId: m.userId }), 'Pregenerado asignado')
          el.value = ''
        } }, h('option', { value: '' }, 'Asignar a…'), ...targets.map(m => h('option', { value: m.userId, translate: 'no' }, m.displayName)))
        const release = (p) => h('button', { class: 'mini', title: 'Volver a dejarlo disponible para asignar o tomar', onclick: (e) => listAction(e.currentTarget, [`¿Liberar "${p.name}"? Vuelve a estar disponible; la copia que ya tiene el jugador no cambia.`], () => post('release-pregen', { pilotId: p.id }), 'Pregenerado disponible') }, 'Liberar')
        // personaje propio del GM: ofrecerlo a los jugadores, o dejar de ofrecerlo para jugarlo él
        const setPregen = (p, pregen) => h('button', { class: 'mini', title: pregen ? 'Para asignarlo a un jugador o que lo tomen al entrar' : 'Deja de ofrecerse a los jugadores y lo podés usar vos en los combates',
          onclick: (e) => listAction(e.currentTarget, [pregen ? `¿Pasar "${p.name}" a pregenerado? Vas a poder asignarlo y los jugadores van a poder tomarlo.` : `¿Manejar vos a "${p.name}"? Los jugadores ya no van a poder tomarlo.`],
            () => post('set-pregen', { pilotId: p.id, pregen }), pregen ? 'Pregenerado disponible' : 'Ahora lo manejás vos') }, pregen ? 'Pasar a pregenerado' : 'Manejarlo yo')
        const remove = (p) => delBtn('Eliminar personaje', '/api/pilots/' + encodeURIComponent(p.id),
          [p.mine ? `¿Eliminar a "${p.name}"? No se puede deshacer.` : `¿Sacar a "${p.name}" de la campaña? ${p.player} lo conserva en su cuenta.`], p.mine ? 'Personaje eliminado' : 'Personaje fuera de la campaña')
        const row = (p) => gmRow(h('a', { class: 'crow', href: `${r.routes.characterCreation}?${cq}&${p.mine ? 'open' : 'view'}=${p.id}`, title: p.mine ? '' : 'Como GM podés editar su ficha' },
          h('strong', {}, p.name, p.pregenState ? h('span', { class: 'tag' + (p.pregenState === 'available' ? ' gm' : '') }, p.pregenState === 'available' ? 'Pregenerado' : 'Pregenerado tomado') : null),
          h('span', { class: 'muted' }, `${p.mine ? (p.pregenState ? 'GM' : 'lo manejás vos') : p.player} · LL${p.licenseLevel} · ${p.mechs} mecha(s)`), state(p)),
          p.pregenState === 'available' ? assign(p) : p.pregenState === 'claimed' ? release(p) : null,
          p.mine && p.pregenState !== 'claimed' ? setPregen(p, !p.pregenState) : null, remove(p))
        const players = list.filter(p => !p.pregenState), pregens = list.filter(p => p.pregenState)
        body.replaceChildren(
          h('h3', {}, 'Personajes de los jugadores'),
          players.length ? h('div', { class: 'clist' }, ...players.map(row)) : h('p', { class: 'muted' }, 'Los jugadores todavía no sumaron personajes. Pasales el código de la campaña.'),
          h('h3', {}, 'Pregenerados'),
          h('div', { class: 'actions' }, h('a', { class: 'btn primary', href: `${r.routes.characterCreation}?${cq}` }, 'Nuevo pregenerado')),
          pregens.length ? h('div', { class: 'clist' }, ...pregens.map(row)) : h('p', { class: 'muted' }, 'Cuando un jugador toma un pregenerado recibe su propia copia y el original queda desactivado.'))
      } else if (tab === 'mine') {
        const [list, free, pregens] = await Promise.all([api('/api/pilots?' + cq), api('/api/pilots?campaign=none'), api(`/api/campaigns/${c.id}/pregens`)])
        const go = (id) => { location.href = `${r.routes.characterCreation}?${cq}&open=${id}` }
        const act = async (url, pilotId) => { try { const x = await api(url, { method: 'POST', body: { pilotId } }); go(x.id) } catch (e) { toast(e.message) } }
        const info = (p) => h('span', { class: 'muted' }, `LL${p.licenseLevel} · ${p.mechs} mecha(s)`)
        body.replaceChildren(...[
          list.length ? h('div', {}, h('h3', {}, 'En esta campaña'), h('div', { class: 'clist' }, ...list.map(p => h('a', { class: 'crow', href: `${r.routes.characterCreation}?${cq}&open=${p.id}` }, h('strong', {}, p.name), info(p), h('span', {}))))) : null,
          h('h3', {}, list.length ? 'Sumar otro personaje' : 'Elegí tu personaje'),
          h('div', { class: 'actions' }, h('a', { class: 'btn primary', href: `${r.routes.characterCreation}?${cq}` }, 'Crear uno nuevo')),
          free.length ? h('div', {}, h('h3', {}, 'Usar uno tuyo (sin campaña)'), h('div', { class: 'clist' }, ...free.map(p => h('div', { class: 'crow' }, h('strong', {}, p.name), info(p),
            h('button', { class: 'mini', onclick: () => act(`/api/campaigns/${c.id}/assign-pilot`, p.id) }, 'Usar en esta campaña'))))) : null,
          pregens.length ? h('div', {}, h('h3', {}, 'Pregenerados del GM'), h('div', { class: 'clist' }, ...pregens.map(p => h('div', { class: 'crow' }, h('strong', {}, p.name), info(p),
            h('button', { class: 'mini', onclick: () => act(`/api/campaigns/${c.id}/claim-pregen`, p.id) }, 'Tomar'))))) : null].filter(Boolean))
      } else if (tab === 'chat') {
        chatCtl = mountChat(body, { campaignId: c.id, user, members: c.members })
      } else if (tab === 'journal') {
        journalCtl = mountJournal(body, { campaign: c, user, role: c.role, toast })
        if (q.get('entry')) journalCtl.open(q.get('entry'))
      } else if (tab === 'members') {
        body.replaceChildren(h('div', { class: 'clist' }, ...c.members.map(m => h('div', { class: 'crow' }, h('strong', {}, m.displayName), h('span', { class: 'muted' }, '@' + m.username), h('span', { class: 'row-end' }, h('span', { class: 'tag' + (m.role === 'gm' ? ' gm' : '') }, m.role === 'gm' ? 'GM' : 'Jugador'),
          gm && m.role === 'player' ? kickBtn(m) : null)))))
      }
    } catch (e) { body.replaceChildren(h('p', { class: 'form-err' }, e.message)) }
  }
  // Modo de juego: siempre a mano, arriba de todo
  const combats = await api(`/api/campaigns/${c.id}/combats`).catch(() => [])
  const running = combats.filter(x => x.status === 'active')
  const playBox = h('div', { class: 'play-hero' },
    h('a', { class: 'btn primary big', href: `play.html?campaign=${encodeURIComponent(c.id)}&auto=1` }, '▶ Jugar'),
    h('span', { class: 'muted' }, running.length ? `${running.length === 1 ? 'Hay un combate en curso' : `Hay ${running.length} combates en curso`}: ${running.map(x => x.name).join(', ')}` : gm ? 'Armá el combate en tres pasos: encuentro, mapa y personajes.' : 'Entrás al combate cuando el GM lo arme.'),
    gm ? h('a', { class: 'btn', href: `/api/campaigns/${encodeURIComponent(c.id)}/export`, download: '', title: 'Un archivo con personajes, encuentros, mapas (con imagen) y combates' }, 'Exportar campaña')
      : h('button', { class: 'danger', onclick: leave }, 'Salir de campaña'))
  if (!tourSeen('campaign') && !q.get('notour')) setTimeout(() => runTour('campaign', [
    { sel: '.play-hero', title: 'Jugar', text: 'Desde acá se entra al combate. El GM lo arma con un asistente de 3 pasos.' },
    { sel: '.codebox', title: 'Invitar', text: 'Pasá el código a tus jugadores, o mostrales el QR si están en la misma Wi-Fi.' },
    { sel: '.voicebox', title: 'Voz', text: 'Enlace al canal de voz de la mesa (Discord, Jitsi…).' },
    { sel: '.tabs', title: 'Secciones', text: 'Encuentros, mapas, combates, personajes, journal (notas y handouts) y chat con tiradas.' },
    { sel: 'a.mini-link[href="/account.html"]', title: 'Tu cuenta', text: 'Desde tu nombre activás la verificación en dos pasos.' }]), 500)
  main.replaceChildren(...[q.get('imported') ? h('div', { class: 'alert ok' }, 'Campaña importada. Tocá Jugar para arrancar un combate.') : q.get('created') ? h('div', { class: 'alert ok' }, 'Campaña creada. Pasá el código a tus jugadores y armá tus encuentros.') : null, playBox, codeBox, voiceBox, bar, body].filter(Boolean))
  renderBar(); renderTab()
}

try {
  if (q.get('new')) await createFlow()
  else if (q.get('id')) await viewFlow(q.get('id'))
  else location.replace('home.html')
} catch (e) { fail(e) }

/** Direcciones de la red local con QR (para unirse desde un teléfono o tablet en la misma Wi-Fi). */
async function showLan(code) {
  const dlg = h('dialog', { class: 'lan-dlg', 'aria-label': 'Entrar desde la red local' })
  document.body.append(dlg); dlg.addEventListener('close', () => dlg.remove())
  dlg.append(h('h2', {}, 'Entrar desde la red local'), h('p', { class: 'muted' }, 'Escaneá el QR con el teléfono (misma Wi-Fi). Si no conecta, revisá que el firewall permita el puerto del VTT.'))
  dlg.showModal()
  try {
    const r = await api('/api/server/lan?code=' + encodeURIComponent(code))
    dlg.append(r.addresses.length ? h('div', { class: 'lan-list' }, ...r.addresses.map(a => h('figure', {},
      h('img', { src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(a.qr), alt: 'QR para ' + a.url, width: 180, height: 180 }),
      h('figcaption', {}, h('code', {}, a.url)))))
      : h('p', { class: 'form-err' }, 'El servidor no encontró direcciones de red local.'))
  } catch (e) { dlg.append(h('p', { class: 'form-err' }, e.message)) }
  dlg.append(h('div', { class: 'actions' }, h('button', { onclick: () => dlg.close() }, 'Cerrar')))
}
