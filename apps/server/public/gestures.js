/**
 * Gestos táctiles sobre un canvas con vista { x, y, zoom }: pinza para zoom y dos dedos para desplazar.
 * Escucha en fase de captura y, mientras hay dos dedos, frena los manejadores normales del canvas
 * (así un dedo sigue funcionando como el mouse: seleccionar, arrastrar tokens, pintar).
 */
export function attachPinch(canvas, view, { onStart = () => {}, onChange = () => {}, minZoom = 0.05, maxZoom = 6 } = {}) {
  const pts = new Map()
  let pinch = null
  const local = (p) => { const r = canvas.getBoundingClientRect(); return { x: p.x - r.left, y: p.y - r.top } }
  const pair = () => { const [a, b] = [...pts.values()]; return { mid: local({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }), dist: Math.hypot(a.x - b.x, a.y - b.y) || 1 } }

  canvas.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType !== 'touch') return
    pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY })
    if (pts.size === 2) {
      const p = pair()
      pinch = { dist: p.dist, mid: p.mid, zoom: view.zoom, x: view.x, y: view.y }
      onStart()
      ev.stopImmediatePropagation(); ev.preventDefault()
    } else if (pts.size > 2) { ev.stopImmediatePropagation() }
  }, true)

  canvas.addEventListener('pointermove', (ev) => {
    if (!pts.has(ev.pointerId)) return
    pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY })
    if (!pinch || pts.size < 2) return
    ev.stopImmediatePropagation(); ev.preventDefault()
    const p = pair()
    const z = Math.min(maxZoom, Math.max(minZoom, pinch.zoom * (p.dist / pinch.dist)))
    // el punto del mapa que estaba bajo el centro de los dedos sigue bajo el centro (más el desplazamiento)
    const wx = (pinch.mid.x - pinch.x) / pinch.zoom, wy = (pinch.mid.y - pinch.y) / pinch.zoom
    view.zoom = z; view.x = p.mid.x - wx * z; view.y = p.mid.y - wy * z
    onChange()
  }, true)

  const end = (ev) => {
    if (!pts.has(ev.pointerId)) return
    pts.delete(ev.pointerId)
    if (pinch) { ev.stopImmediatePropagation(); if (pts.size < 2) pinch = null }
  }
  canvas.addEventListener('pointerup', end, true)
  canvas.addEventListener('pointercancel', end, true)
  return { get active() { return !!pinch } }
}
