"""Lista los textos del contenido (data/lancer) que hay que traducir al español, por archivo.
Uso: python3 tools/i18n-content.py <salida_dir>   → <salida_dir>/<ruta>.json con la lista de textos pendientes
(los que todavía no están en data/lancer/i18n/es/<ruta>.json).
No se traducen: nombres (clave name), identificadores, fuentes, valores de una sola palabra (palabras clave del
juego como Kinetic, Main, Rifle) ni textos que ya están en español."""
import json, os, re, sys
DATA = 'data/lancer'; OUT = sys.argv[1]
SKIP_KEYS = re.compile(r'^(id|name|_?source|.*_id|.*Id|ids|license|manufacturer|mount|type|kind|frame|image_url|icon|lcp|pdf|book|code|printed_pages?|pdf_page|verification|origin|err|damage_type|range_type|size|tier|role|class|template|tags?|weapon_type|activation|counters?)$')
ES = re.compile(r'[áéíóúñ¿¡]|\b(el|los|las|del|que|una|para|con|sin|por|está)\b', re.I)
def walk(o, acc, key=None):
    if isinstance(o, str):
        s = o.strip()
        if key and SKIP_KEYS.match(key): return
        if len(s) < 3 or not re.search(r'\s', s) or not re.search(r'[A-Za-z]{3}', s) or ES.search(s): return
        acc.append(o)
    elif isinstance(o, list):
        for v in o: walk(v, acc, key)
    elif isinstance(o, dict):
        for k, v in o.items():
            if not SKIP_KEYS.match(k): walk(v, acc, k)
total = 0
for root, dirs, files in os.walk(DATA):
    dirs[:] = sorted(d for d in dirs if d != 'i18n')
    for f in sorted(files):
        if not f.endswith('.json') or f == '_manifest.json' or f == 'page_refs.json': continue
        p = os.path.join(root, f); rel = os.path.relpath(p, DATA)
        acc = []; walk(json.load(open(p)), acc)
        done = {}
        tp = os.path.join(DATA, 'i18n', 'es', rel)
        if os.path.exists(tp): done = json.load(open(tp))
        todo = list(dict.fromkeys(s for s in acc if s not in done))
        if not todo: continue
        os.makedirs(os.path.dirname(os.path.join(OUT, rel)), exist_ok=True)
        json.dump(todo, open(os.path.join(OUT, rel), 'w'), ensure_ascii=False, indent=0)
        n = sum(len(s) for s in todo); total += n
        print(f'{n:8d} {len(todo):5d} {rel}')
print('TOTAL', total)
