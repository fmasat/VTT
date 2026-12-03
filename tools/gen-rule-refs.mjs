// Regenera packages/lancer/src/combat/rule-refs.json: los mensajes del motor que citan página del Core Rulebook.
// Uso: node tools/gen-rule-refs.mjs  (correrlo después de cambiar textos de reglas en combat/rules/ o geo.ts)
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'

const dir = new URL('../packages/lancer/src/combat/', import.meta.url)
const files = [...readdirSync(new URL('rules/', dir)).filter(f => f.endsWith('.ts')).sort().map(f => new URL(`rules/${f}`, dir)), new URL('geo.ts', dir)]
const PAGE = /\(p\. (\d+(?:[–-]\d+)?)\)/g
const seen = new Map()
for (const f of files) {
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue
    for (const m of line.matchAll(/`([^`\n]*\(p\. \d+(?:[–-]\d+)?\)[^`\n]*)`|'([^'\n]*\(p\. \d+(?:[–-]\d+)?\)[^'\n]*)'/g)) {
      const text = (m[1] ?? m[2]).replace(/\$\{[^}]*\}/g, '…').trim()
      if (text.length < 12 || text.length > 320 || seen.has(text)) continue
      const pages = [...text.matchAll(PAGE)].map(x => x[1])
      const terms = [...text.matchAll(/\b([A-Z][A-Z]{2,}(?:[ -][A-Z]{2,})*)\b/g)].map(x => x[1]).filter(t => t !== 'NPC' && t !== 'FAQ')
      seen.set(text, { term: terms[0] ?? 'General', pages, text })
    }
  }
}
const list = [...seen.values()].sort((a, b) => (a.term === 'General') - (b.term === 'General') || a.term.localeCompare(b.term) || a.text.localeCompare(b.text))
writeFileSync(new URL('rule-refs.json', dir), JSON.stringify(list, null, 1) + '\n')
console.log(`${list.length} referencias`)
