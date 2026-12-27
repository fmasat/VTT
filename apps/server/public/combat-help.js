// Ayuda de la pantalla de combate: atajos de teclado.
import { h } from './session.js'

export const SHORTCUTS = [
  ['V', 'Seleccionar y mover'], ['M', 'Regla (clic agrega tramos, clic derecho termina)'], ['T', 'Plantillas de área'],
  ['S', 'Compartir o no mis marcas de objetivo'], ['R / Shift + R', 'Girar el token seleccionado'], ['0', 'Encuadrar el mapa'], ['+ / −', 'Acercar / alejar'], ['Flechas', 'Desplazar el mapa'],
  ['[ / ]', 'Mostrar u ocultar turnos / panel derecho'], ['Supr', 'Borrar regla y mis plantillas'], ['Esc', 'Cancelar la acción o cerrar el menú'],
  ['Clic derecho', 'Menú del token: marcar objetivo, ver ficha'], ['Mantener el clic', 'Señalar una casilla a toda la mesa'], ['Shift + arrastrar', 'Desplazar el mapa'], ['Rueda / pinza', 'Zoom'], ['?', 'Esta ayuda']]
export function showShortcuts() {
  if (document.querySelector('.kbd-dlg')) return
  const dlg = h('dialog', { class: 'kbd-dlg', 'aria-label': 'Atajos de teclado' },
    h('h2', {}, 'Atajos de teclado'),
    h('table', { class: 'kbd-table' }, h('tbody', {}, ...SHORTCUTS.map(([k, d]) => h('tr', {}, h('th', { scope: 'row' }, h('kbd', {}, k)), h('td', {}, d))))),
    h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => dlg.close() }, 'Cerrar'),
      h('button', { onclick: () => { dlg.close(); /** @type {any} */ (window).__startTour?.() } }, 'Ver el tour'),
      h('a', { class: 'btn', href: '/compendium.html', target: '_blank' }, 'Compendio de reglas')))
  dlg.addEventListener('close', () => dlg.remove()); document.body.append(dlg); dlg.showModal()
}
