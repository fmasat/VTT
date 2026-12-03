"""Une una tanda traducida al archivo de traducciones del contenido y valida que no se rompa nada.
Uso: python3 tools/i18n-merge.py <ruta relativa, p. ej. pc_content/lancer_core/systems.json> <lista_origen.json> <lista_traducida.json>
- lista_origen: la lista que generó tools/i18n-content.py (textos en inglés, en orden).
- lista_traducida: lista JSON del mismo largo y orden con el texto en español.
Valida: mismo largo; mismas etiquetas HTML; mismos valores entre llaves ({6/8/10}, {VAL}); mismos números.
Escribe/actualiza data/lancer/i18n/es/<ruta> ({ "_meta": ..., "original": "traducción" })."""
import json, os, re, sys
from collections import Counter
rel, src_p, dst_p = sys.argv[1:4]
src, dst = json.load(open(src_p)), json.load(open(dst_p))
if len(src) != len(dst): sys.exit(f'ERROR: largo distinto ({len(src)} vs {len(dst)})')
tags = lambda s: Counter(re.findall(r'</?([a-zA-Z]+)', s))
braces = lambda s: Counter(re.findall(r'\{[^{}]*\}', s))
nums = lambda s: Counter(x.replace(',', '.') for x in re.findall(r'(?<![\w/])\d+(?:[.,]\d+)?(?![\w/])', re.sub(r'\{[^{}]*\}', '', s)))
errs = []
for i, (a, b) in enumerate(zip(src, dst)):
    if not isinstance(b, str) or not b.strip(): errs.append(f'{i}: vacío'); continue
    if tags(a) != tags(b): errs.append(f'{i}: etiquetas HTML distintas')
    if braces(a) != braces(b): errs.append(f'{i}: llaves distintas {dict(braces(a))} vs {dict(braces(b))}')
    if nums(a) != nums(b): errs.append(f'{i}: números distintos {sorted(nums(a).elements())} vs {sorted(nums(b).elements())}')
if errs:
    print('\n'.join(errs[:40])); sys.exit(f'ERROR: {len(errs)} problemas; corregí la lista traducida y volvé a correr')
out_p = os.path.join('data/lancer/i18n/es', rel)
cur = json.load(open(out_p)) if os.path.exists(out_p) else {}
cur.setdefault('_meta', { 'lang': 'es', 'kind': 'traduccion_propia', 'note': 'Traducción propia del proyecto (no oficial). Original en inglés de Massif Press; ver data/lancer/i18n/GLOSARIO.md.' })
for a, b in zip(src, dst): cur[a] = b
os.makedirs(os.path.dirname(out_p), exist_ok=True)
json.dump(cur, open(out_p, 'w'), ensure_ascii=False, indent=1)
print(f'OK {rel}: {len(src)} textos ({len(cur) - 1} en total)')
