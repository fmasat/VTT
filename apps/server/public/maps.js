// Map Engine — editor (GM) y visor (jugador). Sin reglas de sistema: marcas y zonas vienen del perfil del ruleset.
import { $, h, api, requireUser, mountUserBadge } from './session.js'
import * as G from '/lib/map-geometry.js'
import { attachPinch } from './gestures.js'

const q = new URLSearchParams(location.search)
const mapId = q.get('id')
const canvas = $('#canvas'), stage = $('#stage'), ctx = canvas.getContext('2d')
const statusEl = $('#status')
const setStatus = (msg, err = false) => { statusEl.textContent = msg; statusEl.classList.toggle('err', err) }

const user = await requireUser()
mountUserBadge(user)

// ---------------- estado
let rec = null        // registro del servidor (sin data)
let data = null       // copia de trabajo de map.data
let profile = null, role = 'player', campaign = null, encounters = []
let dirty = false
const undo = [], redo = []
const view = { zoom: 1, x: 0, y: 0 }
let tool = 'select'
const brush = { mark: null, radius: 0, elevation: 1, structure: 1, zoneId: null, remove: false }
let selected = null   // celda {c,r}
let hover = null      // celda bajo el puntero
let measure = null    // { pts: [celda, …] } — Ctrl encadena tramos
let bgImg = null, bgKey = ''
const LAYER_NAMES = { background: 'Imagen de fondo', terrain: 'Terreno', zones: 'Zonas', notes: 'Notas' }

const gm = () => role === 'gm'
const markDef = (id) => profile.marks.find(m => m.id === id)
const zoneDef = (id) => profile.zoneTypes.find(z => z.id === id)
const key = (c) => G.cellKey(c.c, c.r)

// ---------------- carga
async function load() {
  if (!mapId) { location.replace('home.html'); return }
  const r = await api('/api/maps/' + encodeURIComponent(mapId))
  role = r.role; profile = r.profile
  const { data: d, ...meta } = r.map
  rec = meta; data = d
  if (!campaign) {
    side = gm() ? 'paint' : 'cell'
    campaign = await api('/api/campaigns/' + encodeURIComponent(rec.campaignId))
    const nav = $('.nav')
    nav.replaceChildren(h('a', { class: 'back', href: `campaign.html?id=${encodeURIComponent(campaign.id)}&tab=maps` }, '← ' + campaign.name))
    if (gm()) encounters = await api('/api/encounters?campaign=' + encodeURIComponent(campaign.id)).catch(() => [])
  }
  brush.mark ??= profile.marks[0]?.id ?? null
  undo.length = 0; redo.length = 0; setDirty(false)
  document.body.classList.toggle('readonly', !gm())
  for (const id of ['btn-undo', 'btn-redo', 'btn-save']) $('#' + id).hidden = !gm()
  if (!gm() && !['select', 'pan', 'measure'].includes(tool)) tool = 'select'
  title(); loadBackground(); renderTools(); renderSide(); fit()
}

function title() {
  document.title = 'VTT · ' + rec.name
  $('#title').replaceChildren(rec.name, h('small', {}, gm() ? (rec.visibleToPlayers ? 'visible para jugadores' : 'oculto para jugadores') : 'vista de jugador'),
    ...(gm() ? [h('button', { class: 'mini', id: 'btn-rename', title: 'Cambiar el nombre del mapa', onclick: rename }, 'Renombrar')] : []))
}
/** Edita el nombre en el título. Enter o salir del campo confirma, Escape cancela; se guarda con Guardar, como el resto. */
function rename() {
  let done = false
  const finish = (ok) => {
    if (done) return
    done = true
    const name = input.value.trim()
    if (ok && name && name !== rec.name) change(() => { rec.name = name })
    title()
  }
  const input = h('input', {
    id: 'map-name', value: rec.name, maxlength: '80', 'aria-label': 'Nombre del mapa', onblur: () => finish(true),
    onkeydown: (e) => {
      if (e.key === 'Enter' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) finish(true) // Ctrl+S sigue hasta la ventana y guarda
      else if (e.key === 'Escape') finish(false)
    }
  })
  $('#title').replaceChildren(input); input.focus(); input.select()
}

function loadBackground() {
  const bg = data.background
  const k = bg ? bg.updatedAt : ''
  if (k === bgKey) return
  bgKey = k; bgImg = null
  if (!bg) { draw(); return }
  const img = new Image()
  img.onload = () => { if (bgKey === k) { bgImg = img; draw() } }
  img.onerror = () => setStatus('No se pudo cargar la imagen de fondo', true)
  img.src = `/api/maps/${encodeURIComponent(mapId)}/background?v=${encodeURIComponent(k)}`
}

// ---------------- edición, deshacer y guardado
function setDirty(v) {
  dirty = v
  $('#btn-save').disabled = !v
  $('#btn-undo').disabled = !undo.length; $('#btn-redo').disabled = !redo.length
  if (gm()) setStatus(v ? 'Cambios sin guardar' : 'Guardado')
}
/** Toma una instantánea antes de un cambio (un trazo de pincel = una instantánea). */
function checkpoint() {
  undo.push(JSON.stringify({ data, name: rec.name, visibleToPlayers: rec.visibleToPlayers }))
  if (undo.length > 80) undo.shift()
  redo.length = 0
}
function restore(from, to) {
  if (!from.length) return
  to.push(JSON.stringify({ data, name: rec.name, visibleToPlayers: rec.visibleToPlayers }))
  const s = JSON.parse(from.pop())
  s.data.background = data.background // el fondo se guarda aparte: no se deshace
  data = s.data; rec.name = s.name; rec.visibleToPlayers = s.visibleToPlayers
  if (selected && !G.inBounds(data.grid, selected.c, selected.r)) selected = null
  setDirty(true); title(); renderSide(); draw()
}
/** Cambio puntual desde el panel: instantánea + aplicar + redibujar. */
function change(fn, { side = true } = {}) { checkpoint(); fn(); setDirty(true); if (side) renderSide(); draw() }

async function save() {
  if (!gm() || !dirty) return
  $('#btn-save').disabled = true; setStatus('Guardando…')
  try {
    const r = await api('/api/maps/' + encodeURIComponent(mapId), { method: 'PUT', body: { version: rec.version, name: rec.name, visibleToPlayers: rec.visibleToPlayers, data } })
    const { data: d, ...meta } = r.map
    rec = meta; data = d; setDirty(false); title(); renderSide(); draw()
  } catch (e) { setStatus(e.message, true); $('#btn-save').disabled = false }
}

// ---------------- vista
function resize() {
  const dpr = window.devicePixelRatio || 1, r = stage.getBoundingClientRect()
  canvas.width = Math.max(1, Math.round(r.width * dpr)); canvas.height = Math.max(1, Math.round(r.height * dpr))
  canvas.style.width = r.width + 'px'; canvas.style.height = r.height + 'px'
  draw()
}
function contentSize() {
  const s = G.gridPixelSize(data.grid)
  const w = Math.max(s.width + (data.grid.offsetX || 0), data.background?.width ?? 0), hgt = Math.max(s.height + (data.grid.offsetY || 0), data.background?.height ?? 0)
  return { width: w, height: hgt }
}
function fit() {
  const r = stage.getBoundingClientRect(), s = contentSize()
  view.zoom = Math.min(4, Math.max(0.05, Math.min((r.width - 40) / s.width, (r.height - 40) / s.height)))
  view.x = (r.width - s.width * view.zoom) / 2; view.y = (r.height - s.height * view.zoom) / 2
  draw()
}
const toMap = (ev) => { const r = canvas.getBoundingClientRect(); return { x: (ev.clientX - r.left - view.x) / view.zoom, y: (ev.clientY - r.top - view.y) / view.zoom } }
const cellFromEvent = (ev) => { const p = toMap(ev); const c = G.cellAt(data.grid, p.x, p.y); return G.inBounds(data.grid, c.c, c.r) ? c : null }

// ---------------- dibujo
let raf = 0
function draw() { if (!raf && data) raf = requestAnimationFrame(() => { raf = 0; paint() }) }

function poly(c, r) {
  const pts = G.cellPolygon(data.grid, c, r)
  ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y)
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
  ctx.closePath()
}
function visibleRange() {
  const r = stage.getBoundingClientRect(), g = data.grid, m = 2
  const pts = [[0, 0], [r.width, 0], [0, r.height], [r.width, r.height]].map(([x, y]) => G.cellAt(g, (x - view.x) / view.zoom, (y - view.y) / view.zoom))
  return {
    c0: Math.max(0, Math.min(...pts.map(p => p.c)) - m), c1: Math.min(g.cols - 1, Math.max(...pts.map(p => p.c)) + m),
    r0: Math.max(0, Math.min(...pts.map(p => p.r)) - m), r1: Math.min(g.rows - 1, Math.max(...pts.map(p => p.r)) + m)
  }
}
function hexA(color, a) { const n = parseInt(color.slice(1), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})` }

function paint() {
  const dpr = window.devicePixelRatio || 1, g = data.grid, L = data.layers
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#0b0c0e'; ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.setTransform(dpr * view.zoom, 0, 0, dpr * view.zoom, dpr * view.x, dpr * view.y)
  const px = 1 / view.zoom, cellPx = g.cellSize * view.zoom, range = visibleRange()
  const inRange = (c, r) => c >= range.c0 && c <= range.c1 && r >= range.r0 && r <= range.r1

  // área de la grilla
  const s = G.gridPixelSize(g)
  ctx.fillStyle = bgImg && L.background.visible ? '#1a1c20' : '#3b4048'; ctx.fillRect(g.offsetX, g.offsetY, s.width, s.height)
  if (L.background.visible && bgImg) ctx.drawImage(bgImg, 0, 0, data.background.width, data.background.height)

  // terreno
  if (L.terrain.visible) {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    for (const [k, t] of Object.entries(data.terrain)) {
      const p = G.parseKey(k); if (!p || !inRange(p.c, p.r)) continue
      const defs = t.marks.map(markDef).filter(Boolean), sd = profile.structure
      if (t.structure && sd) { // estructura: casi opaca, con borde marcado
        poly(p.c, p.r); ctx.fillStyle = hexA(sd.color, 0.88); ctx.fill(); ctx.strokeStyle = '#cbd5e0'; ctx.lineWidth = 1.5 * px; ctx.stroke()
      } else if (defs.length) { poly(p.c, p.r); ctx.fillStyle = hexA(defs[0].color, 0.5); ctx.fill() }
      if (defs.length > (t.structure ? 0 : 1)) { poly(p.c, p.r); ctx.strokeStyle = defs[t.structure ? 0 : 1].color; ctx.lineWidth = 3 * px; ctx.stroke() }
      // textos: estructura (■n) · marcas · altura del suelo (Hn), uno por línea
      const lines = []
      if (t.structure && sd) lines.push([structLabel(t.structure), '#e2e8f0'])
      if (defs.length) lines.push([defs.map(d => d.short).join(' '), '#fff'])
      if (t.elevation) lines.push([elevLabel(t.elevation), t.elevation > 0 ? '#ffd27a' : '#9cc7ff'])
      const ctr = G.cellCenter(g, p.c, p.r)
      if (cellPx >= 26 && lines.length) {
        const fs = Math.min(18, g.cellSize * (lines.length > 2 ? 0.24 : 0.3))
        ctx.font = `600 ${fs}px "Barlow Condensed", Bahnschrift, "Arial Narrow", sans-serif`; ctx.lineWidth = 3 * px; ctx.strokeStyle = '#000a'
        lines.forEach(([txt, col], i) => { const y = ctr.y + (i - (lines.length - 1) / 2) * fs * 1.1; ctx.fillStyle = col; ctx.strokeText(txt, ctr.x, y); ctx.fillText(txt, ctr.x, y) })
      } else if (t.elevation) { ctx.fillStyle = t.elevation > 0 ? '#ffd27a' : '#9cc7ff'; ctx.fillRect(ctr.x - 2 * px, ctr.y - 2 * px, 4 * px, 4 * px) }
    }
  }

  // zonas
  if (L.zones.visible) {
    for (const z of data.zones) {
      const active = gm() && z.id === brush.zoneId && tool === 'zone'
      ctx.fillStyle = hexA(z.color, active ? 0.42 : 0.28)
      for (const k of z.cells) { const p = G.parseKey(k); if (p && inRange(p.c, p.r)) { poly(p.c, p.r); ctx.fill() } }
      ctx.strokeStyle = z.color; ctx.lineWidth = (active ? 3 : 2) * px; ctx.setLineDash(z.gmOnly ? [6 * px, 4 * px] : [])
      for (const k of z.cells) { const p = G.parseKey(k); if (p && inRange(p.c, p.r)) { poly(p.c, p.r); ctx.stroke() } }
      ctx.setLineDash([])
      const first = z.cells.map(G.parseKey).filter(Boolean).sort((a, b) => a.r - b.r || a.c - b.c)[0]
      if (first) {
        const ctr = G.cellCenter(g, first.c, first.r), fs = Math.max(11 * px, Math.min(16, g.cellSize * 0.3))
        ctx.font = `700 ${fs}px "Barlow Condensed", Bahnschrift, "Arial Narrow", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
        ctx.lineWidth = 4 * px; ctx.strokeStyle = '#000c'; ctx.fillStyle = '#fff'; ctx.strokeText(z.label, ctr.x, ctr.y); ctx.fillText(z.label, ctr.x, ctr.y)
      }
    }
  }

  // grilla
  if (g.opacity > 0) {
    ctx.strokeStyle = hexA(g.color, g.opacity); ctx.lineWidth = Math.max(px, 1 * px)
    ctx.beginPath()
    for (let r = range.r0; r <= range.r1; r++) for (let c = range.c0; c <= range.c1; c++) {
      const pts = G.cellPolygon(g, c, r); ctx.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y); ctx.closePath()
    }
    ctx.stroke()
  }

  // notas
  if (L.notes.visible) {
    for (const n of data.notes) {
      const p = G.parseKey(n.cell); if (!p || !inRange(p.c, p.r)) continue
      const ctr = G.cellCenter(g, p.c, p.r), rad = Math.max(6 * px, g.cellSize * 0.14), x = ctr.x + g.cellSize * 0.28, y = ctr.y - g.cellSize * 0.28
      ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fillStyle = n.gmOnly ? '#2a2112' : '#f2a516'; ctx.fill()
      ctx.lineWidth = 1.5 * px; ctx.strokeStyle = '#f2a516'; ctx.setLineDash(n.gmOnly ? [3 * px, 2 * px] : []); ctx.stroke(); ctx.setLineDash([])
      ctx.fillStyle = n.gmOnly ? '#f2a516' : '#17130a'; ctx.font = `700 ${rad * 1.3}px "Barlow Condensed", Bahnschrift, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('i', x, y + px)
    }
  }

  // pincel / selección / medición
  if (hover && ['paint', 'erase', 'elevation', 'zone', 'structure'].includes(tool) && gm()) {
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * px
    for (const c of G.cellsInRadius(g, hover.c, hover.r, brush.radius)) { poly(c.c, c.r); ctx.stroke() }
  } else if (hover && tool !== 'pan') { poly(hover.c, hover.r); ctx.strokeStyle = '#ffffff88'; ctx.lineWidth = 1.5 * px; ctx.stroke() }
  if (selected) { poly(selected.c, selected.r); ctx.strokeStyle = '#f2a516'; ctx.lineWidth = 3 * px; ctx.stroke() }
  if (measure) {
    const pts = measure.pts.map(p => G.cellCenter(g, p.c, p.r))
    ctx.strokeStyle = '#f2a516'; ctx.lineWidth = 3 * px; ctx.setLineDash([8 * px, 5 * px])
    ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.stroke(); ctx.setLineDash([])
    for (const p of measure.pts) { poly(p.c, p.r); ctx.stroke() }
    ctx.font = `600 ${13 * px}px "Barlow Condensed", Bahnschrift, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.lineWidth = 4 * px; ctx.strokeStyle = '#000d'
    if (measure.pts.length > 2) for (let i = 1; i < measure.pts.length - 1; i++) { // parciales en los puntos intermedios
      const d = G.distance(g, measure.pts[i - 1], measure.pts[i]); ctx.fillStyle = '#ffd27a'; ctx.strokeText(String(d), pts[i].x, pts[i].y - 10 * px); ctx.fillText(String(d), pts[i].x, pts[i].y - 10 * px)
    }
    const end = pts[pts.length - 1], label = (measure.pts.length > 2 ? 'Total ' : '') + distLabel(measureTotal())
    ctx.font = `600 ${15 * px}px "Barlow Condensed", Bahnschrift, sans-serif`; ctx.fillStyle = '#fff'; ctx.strokeText(label, end.x, end.y - 12 * px); ctx.fillText(label, end.x, end.y - 12 * px)
  }
  hud()
}
const fmt = (n) => Number.isInteger(n) ? String(n) : n.toFixed(1)
const showScale = () => profile.grid.showScale !== false
/** "5 hex" o "5 casillas · 50 ft", según el perfil del ruleset. */
function distLabel(d) {
  const g = data.grid, base = g.type === 'hex' ? `${d} hex` : `${d} casilla${d === 1 ? '' : 's'}`
  return showScale() ? `${base} · ${fmt(d * g.scale.value)} ${g.scale.unit}` : base
}
const measureTotal = () => measure.pts.slice(1).reduce((t, p, i) => t + G.distance(data.grid, measure.pts[i], p), 0)
const elevLabel = (e) => `H${e}`
const structLabel = (n) => `${profile.structure?.short ?? 'E'}${n}`

function hud() {
  const bits = [`${Math.round(view.zoom * 100)}%`]
  if (hover) {
    bits.push(`celda ${hover.c},${hover.r}`)
    const t = data.terrain[key(hover)]
    if (t) bits.push([t.structure ? `${profile.structure?.name ?? 'Estructura'} ${structLabel(t.structure)}` : '', ...t.marks.map(m => markDef(m)?.name ?? m), t.elevation ? elevLabel(t.elevation) : ''].filter(Boolean).join(', '))
    const zs = data.zones.filter(z => z.cells.includes(key(hover))).map(z => z.label)
    if (zs.length) bits.push('zona ' + zs.join(', '))
  }
  if (measure) { const segs = measure.pts.slice(1).map((p, i) => G.distance(data.grid, measure.pts[i], p)); bits.push(`medición: ${segs.length > 1 ? segs.join(' + ') + ' = ' : ''}${distLabel(measureTotal())}`) }
  $('#hud').textContent = bits.join(' · ')
}

// ---------------- herramientas
const TOOLS = [
  { id: 'select', label: 'Inspeccionar', key: 'v', all: true, help: 'Clic en una celda para ver sus marcas, zonas y notas.' },
  { id: 'pan', label: 'Mover vista', key: 'h', all: true, help: 'Arrastrá para desplazar. También: botón central o barra espaciadora.' },
  { id: 'measure', label: 'Medir', key: 'm', all: true, help: 'Arrastrá de una celda a otra para medir. Con Ctrl, el nuevo tramo sigue desde el final del anterior y se suma.' },
  { id: 'paint', label: 'Terreno', key: 'b', help: 'Pinta la marca elegida o la altura del suelo (p. ej. un bloque de cobertura de altura 1). Modo Quitar, clic derecho o Mayús: la quita.' },
  { id: 'erase', label: 'Borrar', key: 'e', help: 'Quita todas las marcas y la altura de las celdas.' },
  { id: 'elevation', label: 'Altura', key: 'a', hidden: true, help: 'Asigna la altura elegida en el panel (+ y − la cambian). Modo Quitar, clic derecho o Mayús: la vuelve a 0.' },
  { id: 'structure', label: 'Estructura', key: 'w', help: 'Muros y edificios: pinta una estructura sólida con la altura elegida en el panel (+ y − la cambian). Modo Quitar, clic derecho o Mayús: la borra (p. ej. si la destruyen).' },
  { id: 'zone', label: 'Zonas', key: 'z', help: 'Agrega celdas a la zona activa. Modo Quitar, clic derecho o Mayús: saca celdas sueltas de la zona.' },
  { id: 'note', label: 'Nota', key: 'n', help: 'Clic en una celda para agregar una nota.' }
]
function setTool(id) {
  tool = id; if (id !== 'measure') measure = null
  if (gm() && ['paint', 'erase', 'elevation', 'zone', 'structure'].includes(id)) side = 'paint'
  canvas.dataset.tool = id
  renderTools(); renderSide(); draw()
}
function renderTools() {
  const list = TOOLS.filter(t => !t.hidden && (t.all || gm()) && (t.id !== 'structure' || profile.structure?.enabled))
  // La altura del suelo es un sub-modo de Terreno: ese botón queda marcado
  const isOn = (id) => tool === id || (id === 'paint' && tool === 'elevation')
  $('#tools').replaceChildren(...list.map(t => h('button', { class: isOn(t.id) ? 'on' : '', 'aria-pressed': String(isOn(t.id)), title: `${t.help} (${t.key.toUpperCase()})`, onclick: () => setTool(t.id) },
    t.label, h('kbd', {}, t.key.toUpperCase()))))
  canvas.dataset.tool = tool
}

/** Aplica el pincel a las celdas alrededor de `cell`. Devuelve true si cambió algo. */
function applyBrush(cell, remove) {
  const g = data.grid, cells = tool === 'note' ? [cell] : G.cellsInRadius(g, cell.c, cell.r, brush.radius)
  let changed = false
  for (const c of cells) {
    const k = key(c), t = data.terrain[k] ?? { marks: [] }
    if (tool === 'paint' && brush.mark) {
      const has = t.marks.includes(brush.mark)
      if (remove && has) { t.marks = t.marks.filter(m => m !== brush.mark); changed = true }
      if (!remove && !has) { t.marks = [...t.marks, brush.mark]; changed = true }
    } else if (tool === 'erase') {
      if (data.terrain[k]) { delete data.terrain[k]; changed = true }
      continue
    } else if (tool === 'elevation') {
      const v = remove ? undefined : brush.elevation || undefined
      if (t.elevation !== v) { if (v === undefined) delete t.elevation; else t.elevation = v; changed = true }
    } else if (tool === 'structure') {
      const v = remove ? undefined : brush.structure
      if (t.structure !== v) { if (v === undefined) delete t.structure; else t.structure = v; changed = true }
    } else if (tool === 'zone') {
      const z = data.zones.find(x => x.id === brush.zoneId)
      if (remove) { // saca la celda de la zona activa; sin zona activa, de todas las zonas que la contengan
        for (const zz of z ? [z] : data.zones) { const i = zz.cells.indexOf(k); if (i >= 0) { zz.cells.splice(i, 1); changed = true } }
        continue
      }
      if (!z) return false
      if (!z.cells.includes(k)) { z.cells.push(k); changed = true }
      continue
    }
    if (t.marks.length || t.elevation || t.structure) data.terrain[k] = t; else delete data.terrain[k]
  }
  return changed
}

// ---------------- puntero y teclado
let drag = null, spaceDown = false
attachPinch(canvas, view, { onStart: () => endDrag(), onChange: () => draw() })  // el trazo empezado con el primer dedo queda guardado (con deshacer)
canvas.addEventListener('pointerdown', (ev) => {
  /** @type {any} */ (document.activeElement)?.blur?.() // confirma lo que se estaba escribiendo en el panel (p. ej. la altura)
  ev.preventDefault()
  canvas.setPointerCapture(ev.pointerId)
  const panning = tool === 'pan' || ev.button === 1 || spaceDown
  if (panning) { drag = { kind: 'pan', sx: ev.clientX, sy: ev.clientY, vx: view.x, vy: view.y }; canvas.classList.add('grabbing'); return }
  if (ev.button !== 0 && ev.button !== 2) return
  const cell = cellFromEvent(ev); if (!cell) return
  if (tool === 'measure') {
    if (ev.button !== 0) return
    if ((ev.ctrlKey || ev.metaKey) && measure) measure.pts.push(cell) // tramo nuevo desde el final del anterior
    else measure = { pts: [cell, cell] }
    drag = { kind: 'measure' }; draw(); return
  }
  if (ev.button === 2 && !['paint', 'elevation', 'zone', 'structure', 'erase'].includes(tool)) return
  if (tool === 'select') { selected = cell; side = 'cell'; renderSide(); draw(); return }
  if (!gm()) return
  if (tool === 'note') {
    side = 'cell'
    change(() => { const id = 'n' + Date.now().toString(36); data.notes.push({ id, cell: key(cell), text: 'Nota nueva', gmOnly: true }); selected = cell; brush.noteFocus = id })
    return
  }
  const removing = brush.remove !== (ev.shiftKey || ev.button === 2)
  if (tool === 'zone' && !removing && !data.zones.some(z => z.id === brush.zoneId)) { setStatus('Creá o elegí una zona en el panel de la derecha', true); return }
  const snap = JSON.stringify({ data, name: rec.name, visibleToPlayers: rec.visibleToPlayers })
  drag = { kind: 'brush', remove: removing, snap, changed: false, last: null, lastPt: toMap(ev) }
  stroke(cell)
})
function stroke(cell) {
  if (drag.last && drag.last.c === cell.c && drag.last.r === cell.r) return
  drag.last = cell
  if (applyBrush(cell, drag.remove)) { drag.changed = true; draw() }
}
/** Arrastre rápido: recorre el segmento desde el último punto para no saltear celdas. */
function strokeTo(ev) {
  const to = toMap(ev), from = drag.lastPt ?? to, step = data.grid.cellSize / 3
  const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / step))
  for (let i = 1; i <= n; i++) {
    const c = G.cellAt(data.grid, from.x + (to.x - from.x) * i / n, from.y + (to.y - from.y) * i / n)
    if (G.inBounds(data.grid, c.c, c.r)) stroke(c)
  }
  drag.lastPt = to
}
canvas.addEventListener('pointermove', (ev) => {
  if (drag?.kind === 'pan') { view.x = drag.vx + ev.clientX - drag.sx; view.y = drag.vy + ev.clientY - drag.sy; draw(); return }
  const cell = cellFromEvent(ev)
  if ((cell?.c !== hover?.c) || (cell?.r !== hover?.r)) { hover = cell; draw() }
  if (drag?.kind === 'brush') strokeTo(ev)
  if (!cell) return
  if (drag?.kind === 'measure') { measure.pts[measure.pts.length - 1] = cell; draw() }
})
const endDrag = () => {
  if (drag?.kind === 'brush' && drag.changed) { undo.push(drag.snap); if (undo.length > 80) undo.shift(); redo.length = 0; setDirty(true); renderSide() }
  drag = null; canvas.classList.remove('grabbing')
}
canvas.addEventListener('pointerup', endDrag)
canvas.addEventListener('pointercancel', endDrag)
canvas.addEventListener('pointerleave', () => { if (!drag) { hover = null; draw() } })
canvas.addEventListener('wheel', (ev) => {
  ev.preventDefault()
  const r = canvas.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top
  const z = Math.min(6, Math.max(0.05, view.zoom * Math.exp(-ev.deltaY * 0.0015)))
  view.x = mx - (mx - view.x) * (z / view.zoom); view.y = my - (my - view.y) * (z / view.zoom); view.zoom = z
  draw()
}, { passive: false })
canvas.addEventListener('auxclick', (ev) => ev.preventDefault())
canvas.addEventListener('contextmenu', (ev) => ev.preventDefault())

window.addEventListener('keydown', (ev) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '')
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); save(); return }
  if (typing) return
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') { ev.preventDefault(); ev.shiftKey ? restore(redo, undo) : restore(undo, redo); return }
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') { ev.preventDefault(); restore(redo, undo); return }
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return
  if (ev.key === ' ') { spaceDown = true; canvas.classList.add('grab'); ev.preventDefault(); return }
  if (ev.key === '0') { fit(); return }
  if (ev.key === '[' || ev.key === ']') { brush.radius = Math.max(0, Math.min(5, brush.radius + (ev.key === ']' ? 1 : -1))); renderSide(); draw(); return }
  if ((ev.key === '+' || ev.key === '-') && gm()) { const d = ev.key === '+' ? 1 : -1; if (tool === 'structure') setStructure(brush.structure + d); else { stepElevation(d); if (tool !== 'elevation') { setTool('elevation'); return } } renderSide(); return }
  if (ev.key === 'Escape') { measure = null; selected = null; renderSide(); draw(); return }
  const t = TOOLS.find(x => !x.hidden && x.key === ev.key.toLowerCase() && (x.all || gm()) && (x.id !== 'structure' || profile.structure?.enabled))
  if (t) setTool(t.id)
})
window.addEventListener('keyup', (ev) => { if (ev.key === ' ') { spaceDown = false; canvas.classList.remove('grab') } })
window.addEventListener('beforeunload', (ev) => { if (dirty) { ev.preventDefault(); ev.returnValue = '' } })
new ResizeObserver(resize).observe(stage)

$('#btn-undo').onclick = () => restore(undo, redo)
$('#btn-redo').onclick = () => restore(redo, undo)
$('#btn-save').onclick = save
$('#btn-fit').onclick = fit
$('#btn-reload').onclick = async () => {
  if (dirty && !confirmDiscard()) return
  try { await load(); setStatus(gm() ? 'Guardado' : 'Actualizado') } catch (e) { setStatus(e.message, true) }
}
// Sin diálogos bloqueantes del navegador: el segundo clic confirma
let discardArmed = 0
function confirmDiscard() {
  if (Date.now() - discardArmed < 4000) return true
  discardArmed = Date.now(); setStatus('Tenés cambios sin guardar: volvé a hacer clic en Actualizar para descartarlos', true); return false
}

// ---------------- panel lateral
let side = 'cell'
function renderSide() {
  const tabs = gm() ? [['paint', 'Pinceles'], ['cell', 'Celda'], ['grid', 'Grilla'], ['layers', 'Capas'], ['map', 'Mapa']] : [['cell', 'Celda'], ['legend', 'Leyenda'], ['layers', 'Capas']]
  if (!tabs.some(t => t[0] === side)) side = tabs[0][0]
  $('#side-tabs').replaceChildren(...tabs.map(([k, l]) => h('button', { role: 'tab', class: k === side ? 'on' : '', 'aria-selected': String(k === side), onclick: () => { side = k; renderSide() } }, l)))
  const body = $('#side-body')
  const render = { paint: sidePaint, cell: sideCell, grid: sideGrid, layers: sideLayers, map: sideMap, legend: sideLegend }[side]
  body.replaceChildren(...render().filter(Boolean))
  if (brush.noteFocus) { const el = body.querySelector(`[data-note="${brush.noteFocus}"]`); brush.noteFocus = null; requestAnimationFrame(() => { el?.focus(); el?.select() }) }
}

const field = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, label), input, hint ? h('small', { class: 'muted' }, hint) : null)
const source = (s) => s ? h('p', { class: 'src' }, 'Fuente: ' + s) : null

function markButton(m, on, onclick) {
  return h('button', { class: 'mark' + (on ? ' on' : ''), 'aria-pressed': String(on), onclick, title: m.description },
    h('i', { style: `background:${m.color}` }), h('span', {}, m.name), h('small', {}, m.short))
}

/** Altura del pincel. 0 no es una altura (para eso está "Quitar altura"): se saltea. */
function setElevation(v) {
  const e = profile.elevation, n = Math.max(e.min, Math.min(e.max, Math.round(Number(v))))
  if (Number.isFinite(n) && n !== 0) brush.elevation = n
}
function stepElevation(dir) {
  let n = brush.elevation + dir; if (n === 0) n += dir
  setElevation(n)
}
function elevationBlock(active) {
  const e = profile.elevation
  return h('div', { class: 'panel sub' + (active ? ' hl' : '') },
    h('strong', {}, 'Altura a pintar'),
    h('div', { class: 'elevrow' },
      h('button', { 'aria-label': 'Bajar altura', onclick: () => { stepElevation(-1); if (tool !== 'elevation') setTool('elevation'); else renderSide() } }, '−'),
      h('input', { id: 'elev', type: 'number', min: String(e.min), max: String(e.max), step: '1', value: String(brush.elevation), 'aria-label': `Altura (${e.unit})`,
        oninput: (ev) => { if (ev.target.value !== '' && ev.target.value !== '-') setElevation(ev.target.value) }, onchange: () => { if (tool !== 'elevation') setTool('elevation'); else renderSide() } }),
      h('button', { 'aria-label': 'Subir altura', onclick: () => { stepElevation(1); if (tool !== 'elevation') setTool('elevation'); else renderSide() } }, '+'),
      h('span', { class: 'elevtag' }, elevLabel(brush.elevation))),
    h('small', { class: 'muted' }, `De ${e.min} a ${e.max} ${e.unit}. Teclas + y −.`), source(e.source))
}
function setStructure(v) { const n = Math.round(Number(v)); if (Number.isFinite(n)) brush.structure = Math.max(1, Math.min(profile.structure?.max ?? 20, n)) }
function structureBlock(active) {
  const sd = profile.structure, go = () => { if (tool !== 'structure') setTool('structure'); else renderSide() }
  return h('div', { class: 'panel sub' + (active ? ' hl' : '') },
    h('strong', {}, `${sd.name}: altura`),
    h('div', { class: 'elevrow' },
      h('button', { 'aria-label': 'Bajar altura de la estructura', onclick: () => { setStructure(brush.structure - 1); go() } }, '−'),
      h('input', { id: 'struct', type: 'number', min: '1', max: String(sd.max), step: '1', value: String(brush.structure), 'aria-label': 'Altura de la estructura (hexes)',
        oninput: (ev) => { if (ev.target.value !== '') setStructure(ev.target.value) }, onchange: go }),
      h('button', { 'aria-label': 'Subir altura de la estructura', onclick: () => { setStructure(brush.structure + 1); go() } }, '+'),
      h('span', { class: 'elevtag', style: 'color:#e2e8f0' }, structLabel(brush.structure))),
    h('small', { class: 'muted' }, `De 1 a ${sd.max} hexes. Teclas + y −.`),
    h('details', {}, h('summary', {}, 'Cómo funciona'), h('p', {}, sd.description), source(sd.source), sd.stats ? h('p', {}, h('strong', {}, 'Stats: '), sd.stats) : null, source(sd.statsSource)))
}
function modeSwitch() {
  const lbl = tool === 'zone' ? ['Agregar celdas', 'Quitar celdas'] : tool === 'structure' ? ['Poner estructura', 'Quitar estructura'] : tool === 'elevation' ? ['Poner altura', 'Quitar altura'] : ['Pintar', 'Quitar marca']
  return h('div', { class: 'seg', role: 'group', 'aria-label': 'Modo del pincel' },
    h('button', { class: brush.remove ? '' : 'on', 'aria-pressed': String(!brush.remove), onclick: () => { brush.remove = false; renderSide() } }, lbl[0]),
    h('button', { class: brush.remove ? 'on' : '', 'aria-pressed': String(brush.remove), onclick: () => { brush.remove = true; renderSide() } }, lbl[1]))
}

function sidePaint() {
  const zoneSel = data.zones.find(z => z.id === brush.zoneId)
  const isTerrain = tool === 'paint' || tool === 'elevation'
  const toolHint = { paint: 'Pincel: Terreno · marca', elevation: 'Pincel: Terreno · altura del suelo', zone: 'Pincel: Zonas', erase: 'Pincel: Borrar terreno', structure: `Pincel: ${profile.structure?.name ?? 'Estructura'}` }[tool]
  return [
    toolHint ? h('div', { class: 'toolhead' }, h('strong', {}, toolHint), tool !== 'erase' ? modeSwitch() : null,
      h('small', { class: 'muted' }, 'Clic derecho o Mayús hacen lo contrario del modo elegido.')) : null,
    !toolHint ? h('p', { class: 'muted' }, 'Elegí Terreno (B), Estructura (W) o Zonas (Z) en la barra de la izquierda.') : null,
    tool === 'structure' && profile.structure?.enabled ? structureBlock(true) : null,
    ...(isTerrain ? [
    h('h3', {}, 'Marcas de terreno'),
    h('div', { class: 'marks' }, ...profile.marks.map(m => markButton(m, brush.mark === m.id, () => { brush.mark = m.id; if (tool !== 'paint') setTool('paint'); else renderSide() }))),
    brush.mark ? h('details', {}, h('summary', {}, markDef(brush.mark).name), h('p', {}, markDef(brush.mark).description), source(markDef(brush.mark).source)) : null,
    profile.elevation.enabled ? h('div', {}, h('h3', {}, 'Altura del suelo'), elevationBlock(tool === 'elevation')) : null]
    : []),
    toolHint ? field(`Radio del pincel: ${brush.radius}`, h('input', { type: 'range', min: '0', max: '5', value: String(brush.radius), oninput: (e) => { brush.radius = Number(e.target.value); e.target.previousElementSibling.textContent = `Radio del pincel: ${brush.radius}`; draw() } }), 'Teclas [ y ] para cambiarlo.') : null,
    ...(tool === 'zone' ? [
    h('h3', {}, 'Zonas'),
    data.zones.length ? h('div', { class: 'zlist' }, ...data.zones.map(z => h('div', { class: 'zrow' + (z.id === brush.zoneId ? ' on' : '') },
      h('button', { class: 'zpick', 'aria-pressed': String(z.id === brush.zoneId), onclick: () => { brush.zoneId = z.id; if (tool !== 'zone') setTool('zone'); else { renderSide(); draw() } } },
        h('i', { style: `background:${z.color}` }), h('strong', {}, z.label), h('small', { class: 'muted' }, `${zoneDef(z.type)?.name ?? z.type} · ${z.cells.length} celdas${z.gmOnly ? ' · solo GM' : ''}`))))) : h('p', { class: 'muted' }, 'Sin zonas todavía.'),
    zoneSel ? h('div', { class: 'panel sub' },
      field('Nombre', h('input', { value: zoneSel.label, maxlength: '60', onchange: (e) => change(() => { zoneSel.label = e.target.value.trim() || zoneDef(zoneSel.type).short }) })),
      h('div', { class: 'grid2' },
        field('Color', h('input', { type: 'color', value: zoneSel.color, onchange: (e) => change(() => { zoneSel.color = e.target.value }) })),
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: zoneSel.gmOnly, onchange: (e) => change(() => { zoneSel.gmOnly = e.target.checked }) }), 'Solo GM')),
      h('button', { class: 'danger mini', onclick: () => change(() => { data.zones = data.zones.filter(z => z !== zoneSel); brush.zoneId = null }) }, 'Eliminar zona')) : null,
    h('div', { class: 'newzone' },
      h('select', { id: 'nz-type', 'aria-label': 'Tipo de zona nueva' }, ...profile.zoneTypes.map(z => h('option', { value: z.id, title: z.description }, `${z.short} · ${z.name}`))),
      h('button', { onclick: () => {
        const t = zoneDef($('#nz-type').value), n = data.zones.filter(z => z.type === t.id).length
        const id = 'z' + Date.now().toString(36)
        checkpoint(); data.zones.push({ id, type: t.id, label: n ? `${t.short} ${n + 1}` : t.short, color: t.color, gmOnly: false, cells: [] })
        brush.zoneId = id; setDirty(true); setTool('zone'); setStatus('Pintá las celdas de la zona nueva')
      } }, 'Nueva zona')),
    h('p', { class: 'muted small' }, 'Para sacar hexes sueltos de una zona: herramienta Zonas en modo "Quitar celdas" (o clic derecho). Sin zona activa, los saca de cualquier zona. Las zonas vacías no se guardan.'),
    h('details', {}, h('summary', {}, 'Tipos de zona del ruleset'), ...profile.zoneTypes.map(z => h('p', {}, h('strong', {}, `${z.short} · ${z.name}: `), z.description)), source(profile.zoneTypes[0]?.source))] : [])
  ]
}

function sideCell() {
  if (!selected) return [h('p', { class: 'muted' }, gm() ? 'Elegí la herramienta Inspeccionar (V) y hacé clic en una celda.' : 'Hacé clic en una celda para ver qué hay.')]
  const k = key(selected), t = data.terrain[k], zones = data.zones.filter(z => z.cells.includes(k)), notes = data.notes.filter(n => n.cell === k)
  return [
    h('h3', {}, `Celda ${selected.c},${selected.r}`),
    t?.marks.length ? h('div', {}, ...t.marks.map(id => { const m = markDef(id); return m ? h('details', {}, h('summary', {}, h('i', { class: 'sw', style: `background:${m.color}` }), m.name), h('p', {}, m.description), source(m.source)) : null })) : h('p', { class: 'muted' }, 'Sin marcas de terreno.'),
    t?.structure && profile.structure ? h('div', { class: 'panel sub' },
      h('strong', {}, `${profile.structure.name} ${structLabel(t.structure)} (altura ${t.structure})`),
      h('p', { class: 'small' }, profile.structure.description), profile.structure.stats ? h('p', { class: 'small' }, h('strong', {}, 'Stats: '), profile.structure.stats) : null, source(profile.structure.statsSource),
      gm() ? h('button', { class: 'danger mini', onclick: () => change(() => { delete t.structure; if (!t.marks.length && !t.elevation) delete data.terrain[k] }) }, 'Destruida: quitar de este hex') : null) : null,
    t?.elevation ? h('p', {}, `Altura del suelo: ${elevLabel(t.elevation)} (${t.elevation} ${profile.elevation.unit})`) : null,
    zones.length ? h('p', {}, 'Zonas: ', zones.map(z => `${z.label} (${zoneDef(z.type)?.name ?? z.type})`).join(', ')) : null,
    h('h3', {}, 'Notas'),
    notes.length ? h('div', {}, ...notes.map(n => gm()
      ? h('div', { class: 'panel sub' },
        h('textarea', { 'data-note': n.id, maxlength: '2000', 'aria-label': 'Texto de la nota', onchange: (e) => change(() => { n.text = e.target.value.trim() || n.text }) }, n.text),
        h('div', { class: 'opts' },
          h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: n.gmOnly, onchange: (e) => change(() => { n.gmOnly = e.target.checked }) }), 'Solo GM'),
          h('button', { class: 'danger mini', onclick: () => change(() => { data.notes = data.notes.filter(x => x !== n) }) }, 'Eliminar')))
      : h('p', { class: 'note' }, n.text))) : h('p', { class: 'muted' }, 'Sin notas.'),
    gm() ? h('button', { onclick: () => { change(() => { const id = 'n' + Date.now().toString(36); data.notes.push({ id, cell: k, text: 'Nota nueva', gmOnly: true }); brush.noteFocus = id }) } }, 'Agregar nota') : null
  ]
}

function sideLegend() {
  const used = new Set(Object.values(data.terrain).flatMap(t => t.marks))
  const marks = profile.marks.filter(m => used.has(m.id)), zt = new Set(data.zones.map(z => z.type))
  return [
    h('h3', {}, 'Terreno en este mapa'),
    marks.length ? h('div', {}, ...marks.map(m => h('details', {}, h('summary', {}, h('i', { class: 'sw', style: `background:${m.color}` }), `${m.short} · ${m.name}`), h('p', {}, m.description), source(m.source)))) : h('p', { class: 'muted' }, 'Sin marcas visibles.'),
    Object.values(data.terrain).some(t => t.structure) && profile.structure ? h('details', {}, h('summary', {}, h('i', { class: 'sw', style: `background:${profile.structure.color}` }), `${profile.structure.short}n · ${profile.structure.name}`), h('p', {}, profile.structure.description), source(profile.structure.source)) : null,
    h('h3', {}, 'Zonas'),
    zt.size ? h('div', {}, ...profile.zoneTypes.filter(z => zt.has(z.id)).map(z => h('details', {}, h('summary', {}, h('i', { class: 'sw', style: `background:${z.color}` }), `${z.short} · ${z.name}`), h('p', {}, z.description), source(z.source)))) : h('p', { class: 'muted' }, 'Sin zonas visibles.'),
    showScale() ? h('p', { class: 'muted small' }, `Cada casilla: ${fmt(data.grid.scale.value)} ${data.grid.scale.unit}.`) : null
  ]
}

function sideGrid() {
  const g = data.grid
  const set = (k, /** @type {(v: string) => any} */ parse = Number) => (e) => change(() => { g[k] = parse(e.target.value); clampGrid() })
  const num = (k, label, attrs = {}) => field(label, h('input', { type: 'number', value: String(g[k]), onchange: set(k), ...attrs }))
  const recMax = profile.grid.recommendedMaxSide, longest = Math.max(g.cols, g.rows)
  return [
    profile.grid.allowed.length < 2 ? null : field('Tipo', h('select', { onchange: set('type', String) }, ...profile.grid.allowed.map(t => h('option', { value: t, selected: g.type === t }, t === 'hex' ? 'Hexagonal' : 'Cuadrada')))),
    g.type === 'hex'
      ? field('Orientación', h('select', { onchange: set('orientation', String) }, h('option', { value: 'pointy', selected: g.orientation === 'pointy' }, 'Punta arriba'), h('option', { value: 'flat', selected: g.orientation === 'flat' }, 'Lado plano arriba')))
      : field('Diagonales', h('select', { onchange: set('metric', String) },
        ...[['chebyshev', 'Cuentan 1'], ['alternating', 'Alternan 1 y 2'], ['manhattan', 'Sin diagonales'], ['euclidean', 'Distancia real (redondeo arriba)']].map(([v, l]) => h('option', { value: v, selected: g.metric === v }, l))), profile.grid.metricNote),
    h('div', { class: 'grid2' }, num('cols', 'Columnas', { min: '1', max: '200' }), num('rows', 'Filas', { min: '1', max: '200' })),
    recMax && longest > recMax.cells ? h('div', { class: 'alert' }, `El lado más largo tiene ${longest} casillas; la recomendación es hasta ~${recMax.cells}.`, source(recMax.source)) : null,
    data.background ? h('div', { class: 'panel sub' },
      h('strong', {}, `Ajustar ${g.type === 'hex' ? 'hexágonos' : 'casillas'} a la imagen`),
      h('div', { class: 'fitrow' },
        h('input', { id: 'fit-count', type: 'number', min: '1', max: '200', step: '1', value: String(fitPref.count ?? (fitPref.axis === 'y' ? g.rows : g.cols)), 'aria-label': 'Cantidad', onchange: (e) => { fitPref.count = Number(e.target.value) } }),
        h('select', { id: 'fit-axis', 'aria-label': 'Eje', onchange: (e) => { fitPref.axis = e.target.value; fitPref.count = null; renderSide() } },
          h('option', { value: 'x', selected: fitPref.axis !== 'y' }, 'a lo ancho'), h('option', { value: 'y', selected: fitPref.axis === 'y' }, 'a lo alto')),
        h('button', { class: 'primary', onclick: () => {
          const n = Math.round(Number($('#fit-count').value))
          if (!(n >= 1 && n <= 200)) return setStatus('Poné una cantidad entre 1 y 200', true)
          change(() => { Object.assign(g, G.gridFromCount(g, data.background.width, data.background.height, n, fitPref.axis === 'y' ? 'y' : 'x'), { offsetX: 0, offsetY: 0 }); clampGrid() })
          setStatus(`Ajustado: ${g.cols} × ${g.rows}, celda de ${fmt(Math.round(g.cellSize * 100) / 100)} px`)
        } }, 'Ajustar')),
      h('small', { class: 'muted' }, `La imagen mide ${data.background.width} × ${data.background.height} px. El otro eje se completa solo hasta cubrir la imagen.`)) : null,
    field(`Tamaño de celda: ${fmt(Math.round(g.cellSize * 100) / 100)} px`, h('input', { type: 'range', min: '4', max: '300', step: '0.1', value: String(g.cellSize),
      oninput: (e) => { if (!sliding) { checkpoint(); sliding = true } g.cellSize = Number(e.target.value); e.target.previousElementSibling.textContent = `Tamaño de celda: ${fmt(Math.round(g.cellSize * 100) / 100)} px`; setDirty(true); draw() },
      onchange: () => { sliding = false; clampGrid(); renderSide() } }), 'Arrastrá para ajustar a ojo, o escribí el valor exacto abajo.'),
    num('cellSize', 'Tamaño de celda exacto (px de la imagen)', { min: '4', max: '300', step: 'any' }),
    h('div', { class: 'grid2' }, num('offsetX', 'Desfase X (px)', { step: 'any' }), num('offsetY', 'Desfase Y (px)', { step: 'any' })),
    data.background ? h('button', { onclick: () => change(() => { Object.assign(g, G.fitGridToImage(g, data.background.width, data.background.height)); clampGrid() }) }, 'Recalcular filas y columnas') : null,
    h('div', { class: 'grid2' },
      field('Color de líneas', h('input', { type: 'color', value: g.color, onchange: set('color', String) })),
      field(`Opacidad: ${Math.round(g.opacity * 100)}%`, h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(g.opacity), onchange: set('opacity') }))),
    !showScale() ? null : h('div', { class: 'grid2' },
      field('Escala por casilla', h('input', { type: 'number', min: '0.01', step: 'any', value: String(g.scale.value), onchange: (e) => change(() => { g.scale.value = Math.max(0.01, Number(e.target.value) || 1) }) })),
      field('Unidad', h('input', { value: g.scale.unit, maxlength: '20', onchange: (e) => change(() => { g.scale.unit = e.target.value.trim() || 'casilla' }) }))),
    source(profile.grid.source), ...(profile.notes ?? []).map(n => h('p', { class: 'src' }, n))
  ]
}
const fitPref = { axis: 'x', count: null }
let sliding = false
/** Mismos límites que el servidor; descarta lo que queda fuera al achicar la grilla. */
function clampGrid() {
  const g = data.grid, cl = (v, a, b, d) => Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d
  g.cols = Math.round(cl(g.cols, 1, 200, 20)); g.rows = Math.round(cl(g.rows, 1, 200, 15)); g.cellSize = cl(g.cellSize, 4, 300, 50)
  g.offsetX = cl(g.offsetX, -300, 300, 0); g.offsetY = cl(g.offsetY, -300, 300, 0); g.opacity = cl(g.opacity, 0, 1, 0.35)
  const ok = (k) => { const p = G.parseKey(k); return p && G.inBounds(g, p.c, p.r) }
  for (const k of Object.keys(data.terrain)) if (!ok(k)) delete data.terrain[k]
  for (const z of data.zones) z.cells = z.cells.filter(ok)
  data.notes = data.notes.filter(n => ok(n.cell))
  if (selected && !G.inBounds(g, selected.c, selected.r)) selected = null
}

function sideLayers() {
  return [
    h('p', { class: 'muted small' }, gm() ? '"Visible" afecta solo a tu pantalla. "Solo GM" oculta la capa a los jugadores.' : 'Mostrá u ocultá capas en tu pantalla.'),
    ...Object.entries(LAYER_NAMES).map(([id, name]) => {
      const l = data.layers[id]
      return h('div', { class: 'layer' }, h('strong', {}, name),
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: l.visible, onchange: (e) => { l.visible = e.target.checked; if (gm()) setDirty(true); draw() } }), 'Visible'),
        gm() ? h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: l.gmOnly, onchange: (e) => change(() => { l.gmOnly = e.target.checked }) }), 'Solo GM') : null)
    })
  ]
}

function sideMap() {
  return [
    field('Nombre', h('input', { value: rec.name, maxlength: '80', onchange: (e) => change(() => { rec.name = e.target.value.trim() || rec.name; title() }) })),
    h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: rec.visibleToPlayers, onchange: (e) => change(() => { rec.visibleToPlayers = e.target.checked; title() }) }), 'Visible para los jugadores'),
    h('p', { class: 'muted small' }, 'Los jugadores ven el mapa sin las capas, zonas y notas marcadas "solo GM".'),
    field('Encuentro asociado', h('select', { id: 'sel-encounter', onchange: (e) => change(() => { data.encounterId = e.target.value || null }) },
      h('option', { value: '' }, '— Ninguno —'), ...encounters.map(e => h('option', { value: e.id, selected: data.encounterId === e.id }, e.name)))),
    data.encounterId ? h('a', { href: `index.html?campaign=${encodeURIComponent(campaign.id)}&open=${encodeURIComponent(data.encounterId)}` }, 'Abrir el encuentro') : null,
    h('h3', {}, 'Imagen de fondo'),
    data.background ? h('p', { class: 'muted' }, `${data.background.width} × ${data.background.height} px`) : h('p', { class: 'muted' }, 'Sin imagen: se dibuja solo la grilla.'),
    h('div', { class: 'actions' },
      h('label', { class: 'filebtn btn' }, data.background ? 'Reemplazar imagen' : 'Subir imagen', h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', hidden: true, onchange: (e) => uploadBg(e.target.files[0]) })),
      data.background ? h('button', { class: 'danger', onclick: removeBg }, 'Quitar') : null),
    h('p', { class: 'muted small' }, 'PNG, JPEG, WebP o GIF de hasta 20 MB. Después ajustá el tamaño de celda y el desfase en Grilla.'),
    h('h3', {}, 'Zona de peligro'),
    h('button', { class: 'danger', id: 'btn-del', onclick: delMap }, 'Eliminar mapa')
  ]
}

async function uploadBg(file) {
  if (!file) return
  if (file.size > 20 * 1024 * 1024) return setStatus('La imagen supera los 20 MB', true)
  setStatus('Subiendo imagen…')
  try {
    const res = await fetch(`/api/maps/${encodeURIComponent(mapId)}/background`, { method: 'PUT', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file })
    const j = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(j.error || `Error ${res.status}`)
    const first = !data.background
    rec.version = j.map.version; data.background = j.map.data.background
    // Primera imagen: si la grilla sigue como vino por defecto, ajustarla a la imagen
    if (first) { checkpoint(); Object.assign(data.grid, G.fitGridToImage(data.grid, data.background.width, data.background.height)); clampGrid(); setDirty(true) }
    else setDirty(dirty)
    setStatus(first ? 'Imagen subida. Ajustá el tamaño de celda en Grilla y guardá.' : 'Imagen reemplazada')
    loadBackground(); renderSide(); fit()
  } catch (e) { setStatus(e.message, true) }
}
async function removeBg() {
  try { const j = await api(`/api/maps/${encodeURIComponent(mapId)}/background`, { method: 'DELETE' }); rec.version = j.map.version; data.background = null; loadBackground(); renderSide(); setStatus('Imagen quitada') }
  catch (e) { setStatus(e.message, true) }
}
let delArmed = 0
async function delMap() {
  if (Date.now() - delArmed > 4000) { delArmed = Date.now(); $('#btn-del').textContent = 'Clic de nuevo para confirmar'; return }
  try { await api('/api/maps/' + encodeURIComponent(mapId), { method: 'DELETE' }); dirty = false; location.href = `campaign.html?id=${encodeURIComponent(campaign.id)}&tab=maps` }
  catch (e) { setStatus(e.message, true) }
}

try { await load(); resize(); fit(); document.fonts?.ready.then(() => draw()) }
catch (e) { $('.map-layout').replaceChildren(h('main', {}, h('p', { class: 'form-err' }, e.message), h('a', { href: 'home.html' }, 'Volver al inicio'))) }
