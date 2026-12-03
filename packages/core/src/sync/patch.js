/**
 * Diferencias entre dos documentos JSON y su aplicación (compartido servidor/navegador: /lib/patch.js).
 * Se usa para que el tiempo real del combate mande solo lo que cambió de la vista de cada espectador.
 *
 * Operaciones: { p: ruta[], v } reemplaza; { p, d: 1 } borra una clave; { p, a: [...] } agrega al final de un arreglo.
 * Arreglos del mismo largo se comparan elemento a elemento; si crecieron y el principio es igual, se agregan los nuevos;
 * si no, se reemplazan enteros.
 */

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)

export function equal(a, b) {
  if (a === b) return true
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (!equal(a[i], b[i])) return false; return true }
  const ka = Object.keys(a), kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  for (const k of ka) { if (!Object.prototype.hasOwnProperty.call(b, k) || !equal(a[k], b[k])) return false }
  return true
}

export function diff(a, b, path = [], ops = []) {
  if (equal(a, b)) return ops
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length === b.length) { for (let i = 0; i < a.length; i++) diff(a[i], b[i], [...path, i], ops); return ops }
    if (b.length > a.length && a.every((x, i) => equal(x, b[i]))) { ops.push({ p: path, a: b.slice(a.length) }); return ops }
    ops.push({ p: path, v: b }); return ops
  }
  if (isObj(a) && isObj(b)) {
    for (const k of Object.keys(a)) if (!Object.prototype.hasOwnProperty.call(b, k) || b[k] === undefined) { if (a[k] !== undefined) ops.push({ p: [...path, k], d: 1 }) }
    for (const k of Object.keys(b)) { if (b[k] === undefined) continue; if (!Object.prototype.hasOwnProperty.call(a, k)) ops.push({ p: [...path, k], v: b[k] }); else diff(a[k], b[k], [...path, k], ops) }
    return ops
  }
  ops.push({ p: path, v: b })
  return ops
}

/** Aplica las operaciones sobre una copia de `doc` y devuelve el documento nuevo. */
export function applyPatch(doc, ops) {
  let root = structuredClone(doc)
  for (const op of ops) {
    if (!op.p.length) { root = op.a ? [...root, ...structuredClone(op.a)] : structuredClone(op.v); continue }
    let t = root
    for (const k of op.p.slice(0, -1)) { if (t[k] === undefined || t[k] === null) throw new Error('Parche inválido'); t = t[k] }
    const last = op.p[op.p.length - 1]
    if (op.d) { if (Array.isArray(t)) t.splice(last, 1); else delete t[last] }
    else if (op.a) { if (!Array.isArray(t[last])) throw new Error('Parche inválido'); t[last].push(...structuredClone(op.a)) }
    else t[last] = structuredClone(op.v)
  }
  return root
}
