// Macros del usuario: tiradas, chequeos de habilidad y mensajes guardados, un toque para usarlos.
import { h, api } from './session.js'

let cache = null
export async function loadMacros() { if (!cache) cache = await api('/api/me/macros').catch(() => []); return cache }
async function save(list) { cache = await api('/api/me/macros', { method: 'PUT', body: { macros: list } }); return cache }

const SKILL = { hull: 'HULL', agi: 'AGILITY', sys: 'SYSTEMS', eng: 'ENGINEERING' }
const describe = (m) => m.kind === 'roll' ? m.expr : m.kind === 'check' ? `${SKILL[m.skill]} vs ${m.target}` : m.text

/** Barra de macros. `run(m)` ejecuta; `onChange` re-renderiza después de editar. */
export function macrosBar(run, onChange = () => {}) {
  const box = h('div', { class: 'macros', role: 'group', 'aria-label': 'Macros' })
  const draw = (list) => box.replaceChildren(
    ...list.map(m => h('button', { class: 'mini macro', title: describe(m), onclick: () => run(m), oncontextmenu: (e) => { e.preventDefault(); edit(m) } }, m.name)),
    h('button', { class: 'mini', title: 'Nueva macro (clic derecho sobre una macro para editarla)', 'aria-label': 'Nueva macro', onclick: () => edit(null) }, '+ Macro'))
  loadMacros().then(draw)
  async function edit(m) {
    const list = await loadMacros()
    const name = h('input', { value: m?.name ?? '', maxlength: 40, 'aria-label': 'Nombre' })
    const kind = h('select', { 'aria-label': 'Tipo' }, ...[['roll', 'Tirada (2d6+3)'], ['check', 'Chequeo de habilidad'], ['chat', 'Mensaje al chat']].map(([v, l]) => h('option', { value: v, selected: (m?.kind ?? 'roll') === v }, l)))
    const expr = h('input', { value: m?.expr ?? '', placeholder: '2d6+3', 'aria-label': 'Tirada' })
    const skill = h('select', { 'aria-label': 'Habilidad' }, ...Object.entries(SKILL).map(([v, l]) => h('option', { value: v, selected: m?.skill === v }, l)))
    const target = h('input', { type: 'number', min: 1, max: 40, value: String(m?.target ?? 10), 'aria-label': 'Dificultad' })
    const text = h('input', { value: m?.text ?? '', maxlength: 500, 'aria-label': 'Texto' })
    const err = h('p', { class: 'form-err small', role: 'alert' })
    const fields = h('div', { class: 'stack' })
    const sync = () => fields.replaceChildren(...(kind.value === 'roll' ? [h('label', {}, 'Tirada', expr)] : kind.value === 'check' ? [h('label', {}, 'Habilidad', skill), h('label', {}, 'Contra', target), h('p', { class: 'muted small' }, 'Usa una acción completa (SKILL CHECK); fuera de tu turno el motor lo rechaza.')] : [h('label', {}, 'Texto', text)]))
    kind.onchange = sync; sync()
    const dlg = h('dialog', { class: 'tac-dlg macro-dlg', 'aria-label': 'Macro' },
      h('h2', {}, m ? 'Editar macro' : 'Nueva macro'), h('div', { class: 'stack' }, h('label', {}, 'Nombre', name), h('label', {}, 'Tipo', kind), fields), err,
      h('div', { class: 'actions' },
        h('button', { class: 'primary', onclick: async () => {
          const item = { id: m?.id, name: name.value, kind: kind.value, expr: expr.value, skill: skill.value, target: Number(target.value), text: text.value }
          try { draw(await save(m ? list.map(x => (x.id === m.id ? item : x)) : [...list, item])); dlg.close(); onChange() } catch (e) { err.textContent = e.message }
        } }, 'Guardar'),
        m ? h('button', { class: 'danger', onclick: async () => { draw(await save(list.filter(x => x.id !== m.id))); dlg.close(); onChange() } }, 'Borrar') : null,
        h('button', { onclick: () => dlg.close() }, 'Cancelar')))
    dlg.addEventListener('close', () => dlg.remove()); document.body.append(dlg); dlg.showModal(); name.focus()
  }
  return box
}
