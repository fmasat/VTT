import { $, h, api, requireUser, mountUserBadge } from './session.js'
const user = await requireUser()
mountUserBadge(user)
$('#hello').textContent = `Hola, ${user.displayName}. ¿Qué querés hacer?`

$('#removed').hidden = !new URLSearchParams(location.search).get('removed')

$('#btn-join').onclick = () => { $('#char').hidden = true; $('#join').hidden = false; $('#code').focus() }
$('#btn-char').onclick = async () => {
  $('#join').hidden = true; $('#char').hidden = false
  const rs = await api('/api/rulesets')
  $('#char-rulesets').replaceChildren(...rs.map(r => h('a', { class: 'choice', href: r.routes.characterCreation }, h('strong', {}, r.name), h('span', {}, 'Creación de personajes'))))
}
$('#code').oninput = (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) }
// Enlace o QR de invitación: /home.html?join=ABC234 abre el formulario con el código cargado
{ const pre = (new URLSearchParams(location.search).get('join') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
  if (pre) { $('#char').hidden = true; $('#join').hidden = false; $('#code').value = pre; $('#join-go').focus() } }
$('#join').onsubmit = async (e) => {
  e.preventDefault()
  const code = $('#code').value
  if (code.length !== 6) return ($('#join-err').textContent = 'El código tiene 6 caracteres')
  $('#join-go').disabled = true; $('#join-err').textContent = ''
  try { const r = await api('/api/campaigns/join', { method: 'POST', body: { code } }); location.href = r.redirect }
  catch (err) { $('#join-err').textContent = err.message; $('#join-go').disabled = false }
}

// ---- importar campaña: primero se revisa el archivo, después se confirma
$('#file-import').onchange = async (e) => {
  const f = e.target.files?.[0]; e.target.value = ''; if (!f) return
  const dlg = $('#dlg-import'), body = $('#imp-body')
  let bundle
  try { bundle = JSON.parse(await f.text()) } catch { return alert('El archivo no es JSON') }
  body.replaceChildren(h('p', { class: 'muted' }, 'Revisando…')); dlg.showModal()
  try {
    const info = await api('/api/campaigns/import?dryRun=1', { method: 'POST', body: { bundle } })
    const name = h('input', { value: info.name, maxlength: '80' })
    const asGm = h('input', { type: 'checkbox', checked: !(info.pilotRoles.player > 0) })
    const combats = h('input', { type: 'checkbox', checked: true })
    const go = h('button', { class: 'primary' }, 'Importar')
    go.onclick = async () => {
      go.disabled = true
      try { const r = await api('/api/campaigns/import', { method: 'POST', body: { bundle, name: name.value, playerPilots: asGm.checked ? 'gm' : 'pregen', includeCombats: combats.checked } }); location.href = 'campaign.html?id=' + r.campaign.id + '&imported=1' }
      catch (err) { alert(err.message); go.disabled = false }
    }
    body.replaceChildren(...[
      h('label', { class: 'field' }, 'Nombre', name),
      h('p', {}, `${info.counts.pilots} personajes · ${info.counts.encounters} encuentros · ${info.counts.maps} mapas · ${info.counts.combats} combates`),
      info.pilotRoles.player ? h('label', { class: 'chk' }, asGm, `Manejar yo los ${info.pilotRoles.player} personajes de jugadores (si no, quedan como pregenerados para que los tomen)`) : null,
      info.counts.combats ? h('label', { class: 'chk' }, combats, 'Incluir los combates (quedan controlados por vos)') : null,
      info.warnings.length ? h('details', { class: 'alert' }, h('summary', {}, `${info.warnings.length} avisos: contenido que no existe o no valida en este servidor`), h('ul', {}, ...info.warnings.slice(0, 50).map(w => h('li', {}, w)))) : h('p', { class: 'good' }, 'Todo el contenido existe en este servidor.'),
      h('div', { class: 'actions' }, go, h('button', { onclick: () => dlg.close() }, 'Cancelar'))].filter(Boolean))
  } catch (err) { body.replaceChildren(h('p', { class: 'form-err' }, err.message), h('button', { onclick: () => dlg.close() }, 'Cerrar')) }
}
// ---- eliminar campaña (solo GM), con confirmación
function askDelete(c, row) {
  const dlg = $('#dlg-delete'), go = $('#del-go')
  $('#del-q').textContent = `¿Estás seguro de que deseas eliminar la campaña "${c.name}"?`
  $('#del-err').textContent = ''; go.disabled = false
  $('#del-cancel').onclick = () => dlg.close()
  go.onclick = async () => {
    go.disabled = true
    try {
      await api('/api/campaigns/' + encodeURIComponent(c.id), { method: 'DELETE' })
      dlg.close(); row.remove()
      if (!$('#list').children.length) $('#mine').hidden = true
    } catch (err) { $('#del-err').textContent = err.message; go.disabled = false }
  }
  dlg.showModal()
}
// ---- salir de una campaña (jugador), con confirmación
function askLeave(c, row) {
  const dlg = $('#dlg-leave'), go = $('#leave-go')
  $('#leave-q').textContent = `¿Salir de la campaña "${c.name}"?`
  $('#leave-err').textContent = ''; go.disabled = false
  $('#leave-cancel').onclick = () => dlg.close()
  go.onclick = async () => {
    go.disabled = true
    try {
      await api(`/api/campaigns/${encodeURIComponent(c.id)}/members/${encodeURIComponent(user.id)}`, { method: 'DELETE' })
      dlg.close(); row.remove()
      if (!$('#list').children.length) $('#mine').hidden = true
    } catch (err) { $('#leave-err').textContent = err.message; go.disabled = false }
  }
  dlg.showModal()
}
const list = await api('/api/campaigns')
if (list.length) {
  $('#mine').hidden = false
  $('#list').append(...list.map(c => { const row = h('div', { class: 'crow' },
    h('a', { href: 'campaign.html?id=' + c.id }, h('strong', {}, c.name)), h('span', { class: 'muted' }, c.ruleset?.name ?? c.rulesetId),
    h('span', { class: 'row-end' }, h('span', { class: 'tag' + (c.role === 'gm' ? ' gm' : '') }, c.role === 'gm' ? 'GM' : 'Jugador'), h('a', { class: 'btn primary mini', href: `play.html?campaign=${encodeURIComponent(c.id)}&auto=1` }, '▶ Jugar'),
      c.role === 'gm' ? h('button', { class: 'danger mini', title: 'Eliminar campaña', 'aria-label': `Eliminar la campaña ${c.name}`, onclick: () => askDelete(c, row) }, '✕ Eliminar')
        : h('button', { class: 'danger mini', title: 'Salir de la campaña', 'aria-label': `Salir de la campaña ${c.name}`, onclick: () => askLeave(c, row) }, 'Salir de campaña')))
    return row }))
}
