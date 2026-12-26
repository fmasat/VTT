// Mesa de campaña: canal en tiempo real, chat con susurros y tiradas, journal y handouts.
// Se usa en la página de campaña y en la de combate. Todo el texto se arma con nodos (sin innerHTML).
import { h, api } from './session.js'

/** Conexión en tiempo real de la campaña. `on` = { chat, journal, handout }. */
export function connectCampaign(campaignId, on) {
  const es = new EventSource(`/api/campaigns/${encodeURIComponent(campaignId)}/stream`)
  for (const k of ['chat', 'journal', 'handout']) es.addEventListener(k, (ev) => { try { on[k]?.(JSON.parse(ev.data)) } catch { /* */ } })
  // el GM quitó a este jugador (o salió desde otra pestaña): acá ya no hay nada para ver
  es.addEventListener('removed', () => { es.close(); location.replace('home.html?removed=1') })
  return es
}

// ------------------------------------------------------------------ texto con formato mínimo
const LINK_RE = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g
function inline(text) {
  const out = []
  // enlaces [texto](https://…), **negrita**, *cursiva*
  const parts = String(text).split(/(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*]+\*\*|\*[^*]+\*)/g)
  for (const p of parts) {
    if (!p) continue
    LINK_RE.lastIndex = 0
    const m = LINK_RE.exec(p)
    if (m && m[0] === p) out.push(h('a', { href: m[2], target: '_blank', rel: 'noopener noreferrer' }, m[1]))
    else if (/^\*\*[^*]+\*\*$/.test(p)) out.push(h('strong', {}, p.slice(2, -2)))
    else if (/^\*[^*]+\*$/.test(p)) out.push(h('em', {}, p.slice(1, -1)))
    else out.push(p)
  }
  return out
}
/** Markdown mínimo y seguro: títulos (#, ##), listas (- ), párrafos, negrita, cursiva y enlaces http(s). */
export function renderText(text) {
  const blocks = [], lines = String(text ?? '').split(/\r?\n/)
  let list = null, para = []
  const flush = () => { if (para.length) { blocks.push(h('p', {}, ...para.flatMap((l, i) => (i ? [h('br'), ...inline(l)] : inline(l))))); para = [] } }
  for (const l of lines) {
    const hm = /^(#{1,3})\s+(.*)$/.exec(l), lm = /^\s*[-*]\s+(.*)$/.exec(l)
    if (hm) { flush(); list = null; blocks.push(h('h' + (hm[1].length + 2), {}, ...inline(hm[2]))) }
    else if (lm) { flush(); if (!list) { list = h('ul'); blocks.push(list) } list.append(h('li', {}, ...inline(lm[1]))) }
    else if (!l.trim()) { flush(); list = null }
    else { list = null; para.push(l) }
  }
  flush()
  return h('div', { class: 'rich' }, ...blocks)
}

// ------------------------------------------------------------------ chat
function rollView(r) {
  const parts = r.terms.map((t, i) => {
    const sign = t.sign < 0 ? '−' : i ? '+' : ''
    if (t.kind === 'flat') return h('span', { class: 'rt' }, `${sign}${t.value}`)
    const keptLeft = [...t.kept]
    return h('span', { class: 'rt' }, `${sign}${t.count}d${t.sides}${t.keep ? (t.keep.highest ? 'kh' : 'kl') + t.keep.n : ''} `,
      h('span', { class: 'dice' }, '[', ...t.rolls.flatMap((v, j) => { const k = keptLeft.indexOf(v); const kept = k >= 0; if (kept) keptLeft.splice(k, 1)
        return [j ? ' ' : '', h('b', { class: (kept ? '' : 'drop ') + (v === t.sides ? 'max' : v === 1 ? 'min' : '') }, String(v))] }), ']'))
  })
  return h('div', { class: 'roll' }, h('span', { class: 'roll-total', 'aria-label': `Total ${r.total}` }, String(r.total)), h('span', { class: 'roll-expr' }, ...parts))
}
function msgView(m, me) {
  const when = new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const whisper = m.toUserId ? h('span', { class: 'whisper' }, m.userId === me ? `→ ${m.toName ?? 'privado'}` : '(susurro)') : null
  if (m.kind === 'system') return h('div', { class: 'msg sys', 'data-seq': m.seq }, h('span', { class: 'muted small' }, when), ' ', m.text)
  return h('div', { class: 'msg' + (m.toUserId ? ' private' : '') + (m.userId === me ? ' mine' : ''), 'data-seq': m.seq },
    h('div', { class: 'msg-h' }, h('strong', { translate: 'no' }, m.displayName), whisper, h('span', { class: 'muted small' }, when)),
    m.kind === 'roll' ? rollView(m.data) : null,
    m.text ? h('div', { class: 'msg-t', translate: 'no' }, ...inline(m.text)) : null)
}

/** Panel de chat. `members`: [{ userId, displayName, role }]. Devuelve `push(msg)` para el tiempo real. */
export function mountChat(el, { campaignId, user, members = [], compact = false }) {
  let last = 0
  const list = h('div', { class: 'chat-list', role: 'log', 'aria-live': 'polite', 'aria-label': 'Mensajes del chat' })
  const others = members.filter(m => m.userId !== user.id)
  const to = h('select', { 'aria-label': 'Destinatario' }, h('option', { value: '' }, 'A la mesa'),
    ...(others.some(m => m.role === 'gm') ? [h('option', { value: 'gm' }, 'Susurro al GM')] : []),
    ...others.filter(m => m.role !== 'gm').map(m => h('option', { value: m.userId }, `Susurro a ${m.displayName}`)))
  const input = h('input', { placeholder: 'Mensaje · /r 2d6+3 para tirar · /gm para susurrar al GM', maxlength: 2000, 'aria-label': 'Mensaje' })
  const err = h('p', { class: 'form-err small', role: 'alert' })
  const push = (m) => {
    if (m.seq <= last) return; last = m.seq
    const stick = list.scrollTop + list.clientHeight >= list.scrollHeight - 30
    list.append(msgView(m, user.id)); while (list.childElementCount > 400) list.firstElementChild.remove()
    if (stick) list.scrollTop = list.scrollHeight
  }
  const send = async () => {
    const text = input.value.trim(); if (!text) return
    input.disabled = true; err.textContent = ''
    try { push(await api(`/api/campaigns/${campaignId}/chat`, { method: 'POST', body: { text, to: to.value || undefined } })); input.value = '' }
    catch (e) { err.textContent = e.message }
    finally { input.disabled = false; input.focus() }
  }
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send() } })
  el.replaceChildren(h('div', { class: 'chat' + (compact ? ' compact' : '') }, list,
    h('div', { class: 'chat-in' }, to, input, h('button', { class: 'primary mini', onclick: send }, 'Enviar')), err,
    h('p', { class: 'muted small' }, 'Tiradas: 2d6+3, d20-1, 4d6kh3 (conserva los 3 más altos), 2d20kl1.')))
  api(`/api/campaigns/${campaignId}/chat?limit=200`).then(ms => { for (const m of ms) push(m); list.scrollTop = list.scrollHeight }).catch(e => { err.textContent = e.message })
  return { push, catchUp: () => api(`/api/campaigns/${campaignId}/chat?after=${last}`).then(ms => ms.forEach(push)).catch(() => {}) }
}

// ------------------------------------------------------------------ handouts
/** Ventana con una entrada del journal (la usa el handout que muestra el GM). */
/** @param {string} id @param {{ by?: string }} [opts] */
export async function showEntry(id, { by = undefined } = {}) {
  document.querySelector(`dialog.handout-dlg[data-id="${id}"]`)?.remove()
  let e
  try { e = await api(`/api/journal/${encodeURIComponent(id)}`) } catch { return }
  const dlg = h('dialog', { class: 'handout-dlg', 'data-id': id, 'aria-label': e.title },
    h('div', { class: 'ho-h' }, h('h2', {}, e.title), by ? h('span', { class: 'muted small' }, `Lo muestra ${by}`) : null),
    e.image ? h('img', { class: 'ho-img', src: `/api/journal/${e.id}/image?v=${encodeURIComponent(e.image.updatedAt)}`, alt: e.title }) : null,
    e.body ? h('div', { translate: 'no' }, renderText(e.body)) : null,
    h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => dlg.close() }, 'Cerrar')))
  dlg.addEventListener('close', () => dlg.remove())
  document.body.append(dlg); dlg.showModal()
}

// ------------------------------------------------------------------ journal
const VIS_LABEL = { gm: 'Solo GM', all: 'Toda la mesa', owner: 'Solo yo' }
/** Journal de la campaña: lista por carpetas y editor. */
export function mountJournal(el, { campaign, user, role, toast = (_m, _bad = false) => {} }) {
  const gm = role === 'gm'
  let entries = [], openId = null
  const listEl = h('div', { class: 'jr-list' }), editor = h('div', { class: 'jr-editor' })
  async function refresh() {
    entries = await api(`/api/campaigns/${campaign.id}/journal`)
    const folders = new Map()
    for (const e of entries) { const f = e.folder || 'General'; if (!folders.has(f)) folders.set(f, []); folders.get(f).push(e) }
    listEl.replaceChildren(
      h('div', { class: 'actions' }, h('button', { class: 'primary mini', onclick: create }, gm ? 'Nueva entrada' : 'Nueva nota')),
      ...(entries.length ? [...folders].map(([f, list]) => h('div', { class: 'jr-folder' }, h('h3', {}, f),
        ...list.map(e => h('button', { class: 'jr-item' + (e.id === openId ? ' on' : ''), onclick: () => open(e.id) },
          h('span', {}, e.title), h('span', { class: 'tag' + (e.visibility === 'all' ? ' ok' : '') }, VIS_LABEL[e.visibility]), e.hasImage ? h('span', { class: 'tag' }, 'imagen') : null))))
        : [h('p', { class: 'muted' }, gm ? 'Todavía no hay entradas. Las notas de misión, los PNJ y los handouts van acá.' : 'Todavía no hay entradas para vos.')]))
  }
  async function create() {
    try { const e = await api(`/api/campaigns/${campaign.id}/journal`, { method: 'POST', body: { title: gm ? 'Nueva entrada' : 'Nota', visibility: gm ? 'gm' : 'owner' } }); openId = e.id; await refresh(); open(e.id, true) }
    catch (e) { toast(e.message, true) }
  }
  async function open(id, edit = false) {
    openId = id; refresh()
    let e; try { e = await api(`/api/journal/${id}`) } catch (err) { editor.replaceChildren(h('p', { class: 'form-err' }, err.message)); return }
    const canEdit = e.ownerId === user.id || (gm && e.visibility !== 'owner')
    const img = e.image ? h('img', { class: 'jr-img', src: `/api/journal/${e.id}/image?v=${encodeURIComponent(e.image.updatedAt)}`, alt: e.title }) : null
    if (!edit || !canEdit) {
      editor.replaceChildren(h('div', { class: 'jr-view' },
        h('div', { class: 'jr-head' }, h('h2', {}, e.title), h('span', { class: 'tag' }, VIS_LABEL[e.visibility]),
          canEdit ? h('button', { class: 'mini', onclick: () => open(id, true) }, 'Editar') : null,
          gm ? h('button', { class: 'mini primary', title: 'La muestra en la pantalla de todos y la vuelve visible para la mesa', onclick: async () => { try { await api(`/api/journal/${id}/show`, { method: 'POST' }); toast('Handout mostrado a la mesa'); open(id) } catch (err) { toast(err.message, true) } } }, 'Mostrar a la mesa') : null),
        img, e.body ? h('div', { translate: 'no' }, renderText(e.body)) : h('p', { class: 'muted' }, 'Sin texto.')))
      return
    }
    const title = h('input', { value: e.title, maxlength: 160, 'aria-label': 'Título' })
    const folder = h('input', { value: e.folder, maxlength: 80, placeholder: 'Carpeta (p. ej. Misión 1, PNJ)', 'aria-label': 'Carpeta' })
    const vis = h('select', { 'aria-label': 'Quién la ve' }, ...(gm ? ['gm', 'all'] : ['owner', 'all']).map(v => h('option', { value: v, selected: e.visibility === v }, VIS_LABEL[v])))
    const body = h('textarea', { rows: 14, 'aria-label': 'Texto', placeholder: '# Título\n- lista\n**negrita** *cursiva* [enlace](https://…)' }, e.body)
    const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', 'aria-label': 'Imagen' })
    file.onchange = async () => {
      const f = file.files?.[0]; if (!f) return
      const r = await fetch(`/api/journal/${id}/image`, { method: 'PUT', headers: { 'content-type': f.type }, body: f })
      if (!r.ok) return toast((await r.json().catch(() => ({}))).error ?? 'No se pudo subir', true)
      toast('Imagen subida'); open(id, true)
    }
    editor.replaceChildren(h('div', { class: 'jr-form' },
      h('label', {}, 'Título', title), h('div', { class: 'line' }, h('label', { class: 'grow' }, 'Carpeta', folder), h('label', {}, 'La ve', vis)),
      h('label', {}, 'Texto', body),
      h('div', { class: 'line' }, h('label', { class: 'grow' }, 'Imagen (handout)', file), e.image ? h('button', { class: 'mini', onclick: async () => { await api(`/api/journal/${id}/image`, { method: 'DELETE' }); open(id, true) } }, 'Quitar imagen') : null),
      img,
      h('div', { class: 'actions' },
        h('button', { class: 'primary', onclick: async () => { try { await api(`/api/journal/${id}`, { method: 'PUT', body: { title: title.value, folder: folder.value, visibility: vis.value, body: body.value } }); toast('Guardado'); open(id) } catch (err) { toast(err.message, true) } } }, 'Guardar'),
        h('button', { onclick: () => open(id) }, 'Cancelar'),
        h('button', { class: 'danger', onclick: async () => { if (!confirm('¿Borrar esta entrada?')) return; await api(`/api/journal/${id}`, { method: 'DELETE' }); openId = null; editor.replaceChildren(); refresh() } }, 'Borrar'))))
  }
  el.replaceChildren(h('div', { class: 'journal' }, listEl, editor))
  refresh().catch(e => listEl.replaceChildren(h('p', { class: 'form-err' }, e.message)))
  return { refresh, open }
}
