// Extrae los textos en español de la interfaz (JS y HTML de apps/server/public) y del motor (mensajes del servidor)
// para el diccionario de traducción. Uso: node tools/i18n-extract.mjs <ui|game> > lista.json
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
const which = process.argv[2] ?? 'ui'
// `missing`: lista los textos de la interfaz y del motor que todavía no están en apps/server/public/i18n/en.json
const missing = which === 'missing'
const walk = (d, out = []) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) { if (!/node_modules|tokens|fonts|i18n|test/.test(f)) walk(p, out) } else out.push(p) } return out }
const files = missing ? [...walk('apps/server/public').filter(f => /\.(js|html)$/.test(f)), ...[...walk('packages/lancer/src'), ...walk('apps/server/src'), ...walk('packages/core/src')].filter(f => /\.ts$|\.js$/.test(f))] : which === 'ui'
  ? walk('apps/server/public').filter(f => /\.(js|html)$/.test(f))
  : [...walk('packages/lancer/src'), ...walk('apps/server/src'), ...walk('packages/core/src')].filter(f => /\.ts$|\.js$/.test(f))
const SPANISH = /[áéíóúñ¿¡ÁÉÍÓÚÑ]|\b(el|la|los|las|de|del|un|una|que|sin|con|por|para|no|se|al|en|y|o|tu|sus?|es|hay|está|todavía|Nuevo|Guardar|Cancelar|Cerrar|Borrar|Agregar|Elegir|Tirar|Usar|Ver|Mapa|Combate|Campaña|Jugador|Piloto|Mecha|Turno|Ronda|Daño|Calor|Cobertura|Ataque|Objetivo|Aliado|Hostil|Ocultar|Mostrar|Editar|Subir|Bajar|Copiar|Descargar|Importar|Exportar|Salir|Entrar|Inicio|Ajustes|Tema|Idioma)\b/i
const CODE = /^[\w.#:-]+$|^\/|^https?:|=>|[{};]\s*$|^\.|^#[\w-]+|^[a-z]+(-[a-z]+)+$/
const out = new Map()
const add = (s, f) => { s = s.replace(/\s+/g, ' ').trim(); if (s.length < 2 || !/[a-zA-ZáéíóúñÁÉÍÓÚÑ]{2}/.test(s)) return; if (!SPANISH.test(s) && !(/^[A-ZÁÉÍÓÚ¿¡←→▶✓✕·…(]/.test(s) && !/^[A-Z0-9_]+$/.test(s) && !/^[A-Z][a-z]+[A-Z]/.test(s))) return; if (CODE.test(s) && !/\s/.test(s) && !/[áéíóúñ]/i.test(s) && !/^[A-ZÁÉÍÓÚ][a-záéíóúñ]+$/.test(s)) return; if (!out.has(s)) out.set(s, f) }
for (const f of files) {
  const src = readFileSync(f, 'utf8')
  if (f.endsWith('.html')) {
    for (const m of src.matchAll(/>([^<>]+)</g)) add(m[1], f)
    for (const m of src.matchAll(/(?:title|placeholder|aria-label|alt|value|content)="([^"]+)"/g)) add(m[1], f)
    continue
  }
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
  for (const m of code.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) {
    let s = m[1] ?? m[2] ?? m[3]
    if (m[3] !== undefined) { // plantilla: ${…} → {0}, {1}…
      let i = 0; s = s.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, () => `{${i++}}`)
      if (/<[a-z]/.test(s)) continue
    }
    add(s.replace(/\\n/g, ' ').replace(/\\'/g, "'"), f)
  }
}
if (missing) {
  const d = JSON.parse(readFileSync('apps/server/public/i18n/en.json', 'utf8'))
  const known = new Set([...Object.keys(d.strings), ...Object.keys(d.templates).map(k => k.replace(/^#/, '')), ...(d.same ?? [])])
  const rest = [...out].filter(([k]) => !known.has(k))
  for (const [k, f] of rest) console.log(`${f.replace(/^.*\//, '')}\t${k}`)
  console.error(`${rest.length} textos sin traducir`)
} else console.log(JSON.stringify(Object.fromEntries([...out].map(([k, f]) => [k, f.replace(/^.*\//, '')])), null, 1))
