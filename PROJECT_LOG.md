# PROJECT_LOG — VTT multisistema (Lancer primero)

Bitácora para retomar el proyecto sin contexto previo: otra instancia de IA, otra IA o un colaborador humano.
**Mantenerla al día**: cada entrega agrega una entrada en *Bitácora de sesiones* y actualiza *Estado actual*, *Decisiones* y *Pendientes*.
Última actualización: 2026-12-03 (rama `feat/temas-idiomas`, sobre `feat/contenido-lancer`; roadmap en la sección 6).

---

## 1. Qué es
Mesa virtual de rol (VTT) **real** (persistencia, reglas en el servidor, login, tiempo real), no una demo. Multisistema: **Lancer RPG** primero; después D&D 5e y otros.
Dueño del proyecto: fmasat (GitHub). Repo: https://github.com/fmasat/VTT (fuente de verdad desde v0.1; antes se usaba un zip en Drive).

Principio de diseño del combate (lo pidió el usuario): **la app es una ayuda, no juega por los jugadores**. Cuenta movimiento, valida, tira dados si se pide, registra; los efectos de texto se **proponen** desde el texto oficial y el jugador o GM los revisa y confirma (2026-12-03); las caídas y los casos raros los resuelve el GM a mano.

## 2. Reglas de trabajo (instrucciones permanentes del Project "VTTRPG")
- La documentación vive en Google Drive, carpeta `VTT/` (un Ruleset por sistema: `VTT/Lancer Ruleset`, `VTT/D&D Ruleset`…). En el Project de claude.ai también están las partes del *Lancer Core Rulebook* en PDF.
- Antes de implementar reglas: **consultar la documentación del Ruleset**. No inventar reglas, stats, costos ni estructuras. Citar fuente y **página** (páginas impresas del Core Rulebook).
- Distinguir siempre: **regla oficial** · **errata/FAQ** · **regla de la mesa (casera)** · **decisión de diseño del proyecto** · **inferencia** (a confirmar).
- Contradicciones entre documentos: señalarlas y pedir resolución antes de implementar.
- Consultar solo los documentos relevantes; declarar lo que no se puede verificar.
- Los esquemas JSON (derivados de los ejemplos del usuario) son contratos de datos.
- FAQ oficial de Lancer para validar: https://lancer-faq.netlify.app/
- **Arquitectura**: el VTT Core no conoce reglas; cada Ruleset implementa las suyas; no mezclar sistemas; separar documentación original, reglas procesadas y código.

### Preferencias del usuario (cómo trabajar con él)
- Responder en **español rioplatense**, conciso, sin repetir y sin ofrecer extras no pedidos.
- **Cuidar tokens**: antes de una tarea costosa (muchas búsquedas, documentos largos, código > ~100 líneas, análisis grandes) avisar en una línea por qué es cara, proponer una versión económica y dejarlo elegir "completa" o "económica". Tareas chicas: directo.
- Le gusta recibir las **decisiones pendientes acumuladas al final** de cada fase, numeradas, para contestarlas por número.

### Convenciones de git
- **Una rama nueva por fase o por pedido** (`feat/...`); el usuario **mergea los PR** a `main`. No commitear a `main`.
- Commits terminan con:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_019xexY6frMMb4embbHJJZJ8
  ```
  (la URL de sesión cambia por sesión; usar la vigente).
- PR: cuerpo termina con `🤖 Generated with [Claude Code](https://claude.com/claude-code)` + link de sesión.
- En el entorno de Claude la API GraphQL de GitHub está bloqueada: crear PR con `gh api repos/fmasat/vtt/pulls -f title=... -f head=... -f base=main -f body=...`; push con `git -c push.negotiate=true push`.

## 3. Stack y arquitectura
- **TypeScript** monorepo (npm workspaces), Node 20+ (probado 22). Servidor **Fastify**; UI estática sin framework (`apps/server/public`); **SQLite** (better-sqlite3) detrás de puertos. Destino previsto: **Supabase** (Postgres + auth + storage + realtime) reemplazando adaptadores, sin tocar Core ni Rulesets.
- Reglas, validaciones, permisos y cambios de estado: **siempre en el servidor**.

| Paquete | Rol |
|---|---|
| `packages/core` | VTT Core: puertos (`ContentRepository`, `EncounterRepository` — también usado para pilotos —, `CampaignRepository`, `MapRepository`, `BlobStore`, `AuthProvider`, `CombatRepository`, `CombatRules`), modelo y geometría de mapas (`src/map/geometry.js`, compartida con el navegador en `/lib/map-geometry.js`). |
| `packages/lancer` | Ruleset Lancer: catálogo NPC, dificultad, tiers, export/import COMP/CON, PJ (`src/pc/`), perfil de mapa, **motor de combate** (`src/combat/`: `engine.ts`, `geo.ts`, `dice.ts`, `build.ts`, `types.ts`). Funciones puras `(estado, acción, ctx) → {estado, eventos}`. |
| `packages/schemas` | JSON Schema (encuentro, NPC, piloto) + validadores AJV. |
| `packages/adapter-sqlite` | Implementación de los puertos (`sql/001..005`). |
| `apps/server` | API + UI. `src/app.ts` (encuentros, pilotos), `campaigns.ts` (auth, campañas), `maps.ts`, `combat.ts` (combates, SSE, dados físicos), `transfer.ts` (exportar/importar campañas). |
| `data/lancer` | Dataset JSON extraído de PDF/LCP/paquetes npm de Massif (uso privado). Se importa a SQLite al arrancar si cambió el hash. |
| `samples/` | Campaña de prueba importable. |
| `tools/` | Scripts auxiliares (generar la campaña de prueba). |

Comandos: `npm install` · `npm run dev` (0.0.0.0:3000) · `npm test` (vitest) · `npm run typecheck`. Windows: `iniciar-vtt.cmd` (detecta Node global o fnm con Node 22). Variables: `PORT`, `HOST`, `VTT_DB`.
Smoke de UI usado por Claude: Playwright (Python) con `/usr/bin/google-chrome`, servidor con `VTT_DB=/tmp/... PORT=3123 npx tsx apps/server/src/main.ts`, helper `window.__cellToScreen(c,r)` en `combat.js` para clickear celdas.

## 4. Estado actual (2026-12-03)
| Fase | Estado | Dónde |
|---|---|---|
| 1. Encounter Builder | Hecha (usuario: "suficiente por ahora") | PR inicial v0.1 |
| 2. Character Manager + Mech Roster | Hecha (ídem) | v0.1 |
| Login + campañas | Hecha | PR #1 |
| 3. Map Engine (+ Campaign Manager) | Hecha "en líneas generales"; quedan cosas por pulir que el usuario verá | PR #2 |
| 4. Combat Manager + Rules Engine | Hecha (dos entregas, decisiones contestadas) | PR #3 (mergeado) |
| Modo de juego, exportar/importar, interfaz táctica, fichas, tokens, brechas | Mergeado | PR #4–#10 |
| Mejoras tanda 1: base y seguridad (CI, backups, Docker, helmet, límites, import validado, QR LAN, voz, marcas compartidas, atajos, pinza, tipografía) | En PR | rama `feat/base-seguridad` |
| Mejoras tanda 2: mesa completa (chat con susurros y tiradas, journal y handouts, niebla de guerra, registro con filtros y avisos) | En PR | rama `feat/mesa-completa` |
| Mejoras tanda 3: calidad y escala (tiempo real incremental, E2E con Playwright, checkJs, motor dividido, caché del canvas) | En PR | rama `feat/calidad-escala` |
| Mejoras tanda 4: jugadores y alcance (vista teléfono, compendio, macros, tour, accesibilidad, 2FA) | En PR | rama `feat/jugadores-alcance` |
| Contenido de Lancer (entornos del Core, Bonds, Legionnaires/Squad/Spec Ops, subida de LL, loadouts, armas configurables, efectos propuestos, páginas del Core) | En PR | rama `feat/contenido-lancer` |
| Ajustes: tema claro, idioma de menús e idioma de juego (es/en) con traducción propia del contenido | En PR | rama `feat/temas-idiomas` |
| 5. Integración | No empezada | — |

Tests: 217 (vitest) + 9 E2E (Playwright). Typecheck limpio. CI en GitHub Actions (`.github/workflows/ci.yml`).

## 5. Decisiones (por fase)
Marcas: **[U]** decidido por el usuario · **[FAQ]** errata oficial · **[Mesa]** regla casera · **[Inf]** inferencia de Claude, a confirmar.

### Generales
- [U] Stack TS + Supabase en el futuro; capas separadas, lógica sin depender de Supabase.
- [U] Redondeo: hacia arriba salvo que una regla diga otra cosa.
- [U] "1,5 activaciones y 2 Stress por PJ" es **norma de la comunidad**, no regla del Core.
- [U] El "Reglamento Básico v1_2" es solo una traducción; Battlegroup es otro juego (no usar).

### Fase 1 — Encounter Builder
- [U] Datos NPC: prioridad LCP sobre la tabla de power; templates sin power = 20; tipo de daño variable se elige al crear el NPC; tags por tier se mantienen por tier; recargas homogéneas N+; discrepancias LCP/PDF: Assassin y Scout según LCP, Strider según PDF; Tempest power 200 provisional y sin otros templates.
- [U] Dos modos de balance: comunitario (por defecto) y semioficial (campo `power`). Balanceado = 85–110 %.
- [U] Flags "Aliado" (resta dificultad con la misma intensidad) y "Refuerzo".
- [U] NPC exclusivos de encuentro filtrados; se agregan solos si el Sitrep/objetivo lo pide, al tier recomendado. Sitrep "hasta el doble" → multiplicador 2, editable 0,5–2.
- [U] Enhanced Combat: secciones 1, 5, 2, 6, 3, 4 al Encounter Builder; 8 y 9 a creación de PJ. Metavault: tabla de subefectos consultable en combate.
- [Inf] Objetivo de power en el punto medio; Ultra con 5+ jugadores; detalles de exportación (ver README).

### Fase 2 — Character Manager
- [U] Ante contradicciones ejemplo del libro vs. bloque del frame: manda el bloque del frame.
- [Inf] Variantes de Enhanced Combat excluyentes con el frame base; reserva "Skill Point" = +2 de trigger; equipo exótico solo si lo otorga el GM; formato de export igual al código de COMP/CON 3.0.10.

### Login y campañas
- [U] Usuario y contraseña (Google más adelante). Inicio: crear campaña / unirse / crear personaje sin campaña. Código de campaña fijo de 6 caracteres. Al unirse: personaje nuevo, uno propio sin campaña o pregenerado del GM (copia). Personajes del grupo visibles en la campaña.

### Fase 3 — Map Engine
- [U] Lancer **solo hex**, sin pies/metros; altura **Hn**; ajustar hexes a la imagen por cantidad a lo ancho/alto; quitar hexes de zonas; medición encadenada con Ctrl.
- [U] Muros/edificios como **estructura sólida con altura** (de ahí obstrucción, cobertura dura, línea de visión); destruible; en juego alcanza con borrarla del hex.
- [Inf] Altura entera por celda; comparar altura del muro con SIZE para bloquear/cubrir.

### Fase 4 — Combat Manager y Rules Engine
- [U] Tokens con la **forma por SIZE** del manual (p. 59): ½ y 1 = 1 hex, 2 = 3, 3 = 7, 4 = 12 [Inf: el manual describe hasta 3], 5 = 19. PJ con arte del frame (zip del usuario, 35 frames); NPC solo con el nombre de la clase. Frames sin arte (Kidd, Sagarmatha, White Witch, Emperor, Chomolungma y variantes): huella con el nombre; las variantes Enkidu/Worldkiller/Orchis/Calendula usan el arte del frame base. (Resuelto el 2026-12-02: el usuario subió el arte de los frames que faltaban.)
- [U] Alcance de borde a borde.
- [U] Vuelo cuenta movimiento (vertical incluido); **la caída la resuelve el GM**. [FAQ] Caída = AGILITY check; un volador no puede curvar.
- [Mesa] **Explosión del reactor: AGILITY check contra 10** a quienes estén en BURST 2 (el manual dice save sin número y el FAQ no lo resuelve). [FAQ] La fusión se evita repitiendo ENGINEERING como acción completa.
- [U] NPC de 1 Stress que pasa el HEAT CAP → EXPOSED y calor a 0.
- [U] Daño de terreno peligroso cinético por defecto, configurable.
- [U] Sin SCAN los jugadores no ven números de NPC hostiles (configurable).
- [U] NPC ocultos al inicio y refuerzos ocultos hasta desplegarlos.
- [U] Pregenerados sin tomar no entran al combate.
- [U] Efectos de texto (on hit, talentos, core systems): los aplica el GM a mano. Los jugadores pueden anotar daño/curación recibidos.
- [U] Tiradas automáticas **o dados físicos**: por usuario; el servidor responde 428 con la lista de dados faltantes y la acción se reenvía con los resultados.
- [U] El estado del mecha y del piloto **se guarda en la ficha** al terminar el combate; se borra con **FULL REPAIR** (p. 82).
- [U] Pilotos a pie (DISMOUNT/MOUNT/EJECT/JOCKEY/FIGHT/RELOAD), drones y desplegables, GRAPPLE completo, CONE/LINE/BURST/BLAST (p. 64), rasgos activables (p. ej. Initiative del Everest con "rápida gratis").
- [FAQ] Grunt que recibe calor externo queda destruido; los personajes nunca bloquean línea de visión.
- [Inf] Movimiento al volar: costo = máx(horizontal, vertical); subir más que el SIZE en un paso cuesta 2 por nivel. CONE en hex: desvío lateral ≤ mitad del avance. Cobertura dura suelta = objeto SIZE 1. MOUNT solo del propio mecha.

### Modo de juego y campañas (2026-12-01)
- [U] Entrar a jugar tiene que ser intuitivo, aparte si hace falta → página **Jugar** (`play.html`), botón ▶ Jugar en la campaña y en el inicio, asistente de 3 pasos para el GM.
- [U] Campañas exportables e importables (formato `vtt-campaign` v1, incluye fondos de mapa y combates).
- [U] El GM puede usar las fichas de los jugadores y de los NPC aliados: maneja a todos en combate, puede **editar** fichas de jugadores de su campaña y pasar el control de un aliado a un jugador.
- [Inf] Al importar, quien importa queda como GM y dueño de todo; personajes de jugadores → pregenerados (o del GM si se marca); combates importados con todo controlado por el GM; los usuarios no viajan entre servidores.
- [Inf] NPC aliados empiezan visibles (eran ocultos como los hostiles).

### Interfaz táctica (2026-12-01)
- [U] Referencia: Lancer en Foundry VTT (video "How to Run LANCER RPG in FoundryVTT" y `system.json` del sistema). No se copia código: Foundry es propietario y el sistema de Lancer para Foundry es GPLv3.
- [U] Arte de tokens sin cambios; solo se agregan HP, HEAT y contadores de STRUCTURE/STRESS.
- [U] Menú de acciones abajo de la pantalla (dock).
- [U] Estética **Industrial Tactical Sci-Fi**: paneles angulares con esquinas recortadas, metal oscuro/grafito, acentos cian (info/selección), naranja (acción), rojo (amenaza), verde (integridad); tipografía condensada (Bahnschrift) y monoespaciada para datos. Se aplica a toda la app vía variables de `style.css`.
- [U] Tokens arrastrables, herramientas de medición, rasgos que mueven y atacan (AVALANCHE CHARGE).
- [Inf] "Línea recta" en hex = una de las 6 direcciones; la carga se frena ante obstrucciones, estructuras de altura ≥ SIZE, objetos y hostiles; el terreno difícil cuesta 2. El objetivo al azar sale de un dado con tantas caras como adyacentes (personajes: PJ, NPC, pilotos).
- [Inf] Inhibitor Chip del Brute: lo dispara el GM, sin costo y sin ignorar reacciones (el texto no lo dice).
- [Inf] Rasgos sin etiqueta de acción se muestran como "pasivo" (activarlos solo los anota).
- [U] Cobertura dura al estar adyacente a una estructura: corregido. [Inf] La pieza contigua de cobertura dura que toca al objetivo no le corta la línea y le da cobertura dura (figura del Pegasus, p. 66); la que toca al atacante tampoco le corta la línea ("shoot over, through or around", p. 66). Flanqueo = alguna línea abierta sin cobertura dura.
- [U] Cobertura y línea de visión se calculan por separado (p. 65–66, texto citado por el usuario): sin línea de visión un ARCING igual sufre cobertura; con línea de visión parcial la cobertura dura vale. Detrás de un edificio sin estar pegado: sin línea de visión y cobertura blanda.
- [U] En juego, bloques y áreas se muestran como una sola pieza con una sola etiqueta (como los mapas de batalla y el video de Foundry). Dentro de una estructura, cada altura distinta es un bloque propio con su contorno.
- [U] Tokens de NPC con el arte de la clase (imágenes del usuario, 38 clases + Ronin Elite + 2 variantes de MBT (el GM elige la variante por NPC). [U] HUMAN y pilotos a pie: arte de piloto (2 variantes). [U] SQUAD: infantería de 10 con HP lleno y de 5 con HP a la mitad o menos (`__half`) como variante del template Elite; faltan 20 (Monstrosity no lleva): clases de encuentro, Enhanced Combat e Ingflame). Nombre del NPC en una placa sobre el token para distinguir varios de la misma clase.
- [U] Arte de desplegables por reglas generales (no uno por uno): Kidd si el dueño tiene frame Kidd; nube de nanitos si el nombre dice cloud/smoke/nanite/swarm/field…; cobertura si dice cover/wall/barricade/shield…; torreta si dice turret/sentry/gun…; los drones usan uno de 4 artes de dron (fijo por token); cobertura para el resto de objetos. Reglas editables en `tokens/deployables/rules.json`; el GM elige otra por token.
- [U] Los jugadores pueden subir arte propio para el token de su mecha y de sus drones/desplegables (`token-art.ts`; blobs + índice por personaje, fuera del JSON del piloto para no tocar el contrato de datos). Se exporta/importa con la campaña.
- [U] Tokens de los 10 frames que faltaban con arte del usuario; se borró el humano (Kidd, White Witch, Emperor, Calendula) y se guardó también la versión con humano (`<frameId>__human.png`, elegible por el GM o el jugador dueño). Ya no faltan tokens de mechas de PJ.
- [U] Arte de Behemoth, Supreme Leader (encuentros especiales), Parallel y Slinger (Ingflame). El resto de NPC de encuentros especiales (Demolition Target, Train, Scout Craft, Contract Killer, Artillery Emplacement) no lleva token por defecto.
- [U] LEGIONNAIRES son mechas (no infantería): el usuario busca imágenes.
- [U] MONSTROSITY no lleva token propio (es muy variable): queda con el nombre.
- [U] BURST desde toda la huella del token (SIZE 2, 3… generan áreas más amplias), también en la plantilla.
- [U] La ventana de ataque carga sola los modificadores automáticos por objetivo; los de talentos se suman a mano (los talentos no están automatizados).
- [U] Ninguna tirada se hace sin preguntar: el servidor devuelve 428 con los dados necesarios (`askDice`) y el usuario elige tirar en la app o cargar resultados. Modo por usuario guardado en el navegador (preguntar / app / manual).

### Fichas y PDF (2026-12-02)
- [U] Clic derecho en un token (mapa o lista de turnos) → menú con **Ver ficha**. Fichas con el orden de las hojas de COMP/CON y la estética de la plataforma.
- [U] Permisos: el GM ve todas; los jugadores ven directamente PJ, pilotos y NPC aliados; un NPC hostil solo si está escaneado (SCAN, p. 70) o el GM lo marca como escaneado (acción `scan_mark`, en el mismo menú). Se valida en el servidor (`canViewSheet` en `packages/lancer/src/sheet.ts`).
- [U] Ficha de NPC reducida (como la de COMP/CON) pero con el orden y el estilo de las de PJ; solo el mecha, más **Piloto** si al armarlo se le asignó un nombre (campo opcional `pilotName` en la unidad del Encounter Builder y en "Sumar NPC" del combate).
- [U] Exportar PJ a PDF (carta, piloto y luego mecha, como los PDF de COMP/CON), desde la ficha en combate o desde el Character Manager (botón "Ver ficha / PDF"). Generado en el servidor con `pdfkit` (`apps/server/src/sheet-pdf.ts`).
- [Inf] Fuera de combate, cualquier miembro de la campaña puede leer la ficha de un personaje de esa campaña (mismo criterio que en combate para PJ). Editar sigue siendo solo del dueño y del GM.
- [Inf] La ficha de PJ en combate muestra los valores actuales (HP, HEAT, STRUCTURE, STRESS, REPAIRS, CORE POWER, overcharge); fuera de combate, el estado que dejó el último combate o vacío para anotar a mano. Overcharge +1/+1d3/+1d6/+1d6+4 (p. 73).
- [Inf] En la ficha de NPC, GRAPPLE y RAM muestran el bonus por tier (p. 280); el bonus de ataque va en cada arma. Los drones y desplegables usan la ficha de NPC.

### Plan de mejoras (2026-12-02)
Salió de un benchmark contra Roll20 y Foundry (doc en claude.ai: "VTT — Benchmark Roll20/Foundry, revisión del proyecto y recomendaciones"). El usuario pidió ejecutar todas las de esfuerzo bajo y medio, **sin**: audio ambiente, login con Google, revisión de la licencia de Massif y preparación para otro sistema (contrato de Ruleset). Por ahora queda **en red local**, pero preparado para publicar (`DEPLOY.md`).
- Tanda 1 (`feat/base-seguridad`): CI · helmet/CSP (scripts en línea movidos a archivos) · límites por IP · import validado con esquema + normalización · backups automáticos · Docker + Caddy · errores 500 sin detalle · `trustProxy`/cookie Secure · README · tipografía Barlow Condensed · bando con forma (▲ ◆) · marcas de objetivo compartidas · panel de atajos (?) y zoom/desplazamiento con teclado · pinza táctil · scrypt asíncrono · enlace de voz por campaña · QR de la red local con `?join=`.
- Tanda 2: registro de tiradas compartido · chat de mesa con susurros · niebla de guerra por visión · journal y handouts.
- Tanda 3: sincronización incremental · Playwright en el repo y en CI · `checkJs` y división de `combat.js` · partir `engine.ts` · caché del canvas.
- Tanda 4: vista "mi mecha" para teléfono · compendio con página del manual · tour guiado · alternativa accesible del tablero · macros simples · 2FA opcional.
- [Inf] Marcas compartidas: efímeras en memoria del servidor (no son estado del combate, no entran al deshacer); valen para el `seq` del turno; a los jugadores solo les llegan ids que pueden ver.
- [Diseño] Niebla de guerra: herramienta del GM, apagada por defecto; se calcula en el motor en cada acción (`fog.ts`) y la vista de jugadores filtra a los hostiles no vistos. Bloqueo por celda: estructura/restos/cobertura dura más alta que la cabeza del que mira y que el suelo de la celda [Inf].
- [Diseño] Chat y journal son del Core (sin reglas); las tiradas del chat son genéricas (`rollExpression`), las del combate siguen en el motor. Susurros: solo emisor y receptor (el GM no lee susurros entre jugadores). Notas privadas: ni el GM las lee ni se exportan.
- [Inf] El registro del combate ya existía (estado del combate, filtrado por gmOnly); la tanda 2 le sumó filtros, detalle de dados, descarga y avisos en el mapa.
- [Inf] Límites: 1500 solicitudes/min por IP en general, 10 registros/hora, 10 importaciones/10 min. Desactivados en los tests (`VITEST`).

## 6. Pendientes y preguntas abiertas
- Inferencias marcadas [Inf] esperando confirmación.
- Limitaciones conocidas: ver README (organizaciones, reglas de Bonds sin verificar con el libro de KTB, heurísticas de efectos).

### Roadmap: lo que falta

Estado al 2026-12-03: Fases 1–4 hechas y las 4 tandas de mejoras del benchmark (PR #11–#14) listas para mergear. Lo pendiente, en orden sugerido:

**1. Cierre de las mejoras (corto plazo)**
- Mergear #11, #12, #13 y #14 en ese orden y confirmar que la CI (tests + E2E) queda en verde en `main`.
- Probar en dispositivos reales lo que solo se probó con emulación: pinza y dos dedos, vista teléfono, QR de la red local (y la regla del firewall de Windows).
- Confirmar las inferencias marcadas [Inf] en el PROJECT_LOG.
- Pulir el Map Engine (Fase 3): detalles que quedaron anotados para revisar.
- Fase 5 original (integración): definir alcance.

**2. Contenido y reglas de Lancer**
- Hecho en `feat/contenido-lancer` (ver bitácora 2026-12-03).
- Verificar Bonds contra el libro de KTB (no está en Drive).
- Organizaciones del Character Manager.
- Ampliar el reconocimiento de efectos de texto.
- Páginas de los libros fuera del Core.
- Revisar la traducción propia del contenido (consistencia de palabras clave en minúscula, términos marcados en el glosario).

- Inclusividad para personas ciegas: lector de pantalla integrado o facilidad para que lo interprete un lector externo (hoy hay accesibilidad básica: turnos con teclado y resumen del tablero en `aria-live`).

**3. Código**
- Terminar de dividir `combat.js` pasando a un store (mapa, dock, paneles, vista teléfono); hoy solo salieron `combat-log.js` y `combat-help.js`.
- Distancias de la lista de turnos por huella completa (hoy se miden desde la celda ancla del token).

**4. Publicación en internet (cuando se decida salir de la red local)**
- Revisar la licencia de Massif para el contenido y el arte de tokens (pospuesto por el usuario).
- Login con Google (pospuesto por el usuario).
- Migración a Supabase/Postgres con tiempo real multi-instancia (hoy una sola instancia: SSE y límites viven en memoria).
- Copia de los backups fuera del servidor y verificación en dos pasos en la cuenta del GM (ver `DEPLOY.md`).

**5. Multisistema**
- Contrato de Ruleset versionado con tests de compatibilidad (pospuesto por el usuario).
- Ruleset de D&D 5e.

**Descartado por ahora**: audio ambiente (playlists del GM). **Opcional**: animaciones de armas.

## 7. Cómo retomar
1. `git fetch && git checkout main && git pull`; mirar PR abiertos en GitHub.
2. Leer este archivo y el README (secciones por fase).
3. `npm install && npm test && npm run typecheck`.
4. Para probar a mano: `npm run dev`, registrarse, **Importar una campaña** → `samples/campana-prueba.vtt-campaign.json` → ▶ Jugar.
5. Nueva tarea → rama nueva → PR → el usuario mergea. Al terminar, **agregar entrada abajo**.

## 8. Bitácora de sesiones
- **2026-12-24** · Rama `feat/mapas-eliminar-renombrar`. [U] Botón "Eliminar" a la derecha de cada mapa en la pestaña Mapas (solo GM, pide confirmación) y "Renombrar" junto al título del editor (antes el nombre solo se cambiaba en el panel Mapa). [Diseño] La confirmación nombra los combates que usan el mapa: no se borran, quedan sin mapa (la lista de combates ahora incluye `mapId`).
- **2026-12-21** · Rama `feat/homebrew-exoesqueleto-linked`. [C] Regla casera del usuario (no oficial), nueva carpeta `data/lancer/homebrew/` (el importer la toma sola; etiqueta "Homebrew" en el compendio). EXOESQUELETO (power 20 por defecto): -2 HP y +2 Evasion (`bonus`); Size 1 o Size 1/2 como features opcionales con `override`, a elección del GM. LINKED (power -100 por unidad; la pareja vale ~1,5 Ultras): para dos Ultras; comparten iniciativa, turno y todas las activaciones; cada mecha mueve + quick o hace una full; +1 Accuracy al segundo ataque sobre el mismo objetivo; si uno queda Stunned o Jammed, el otro queda Impaired; HP y reacciones individuales. [P] Las reglas de LINKED quedan como texto de regla: el motor no comparte turno, no restringe acciones ni fuerza que se aplique a dos Ultras. Tests: conteo de templates (18) y stats del Exoesqueleto.
- **2026-12-17 (tarde)** · Rama `fix/tiradas-estructura-smart-seeking`. (1) [U] Dados físicos en dos pasos: al perder STRUCTURE o STRESS se pide primero solo la tabla (p. 80–81) y recién después, si el resultado lo requiere, el dado de System Trauma, el chequeo de HULL/ENGINEERING o el 1d6 de la fusión. Mecanismo: `diceBarrier(rng)` en `combat/dice.ts` corta la acción si ya faltan dados (antes y después de la tabla); el servidor responde 428 con lo que falta y el cliente vuelve a preguntar. Sin efecto con dados de la app o semilla. (2) [U] Contraste del tema claro: la tarjeta de reacción pendiente (BRACE/OVERWATCH), el feed de notificaciones, la barra de coordenadas del mapa y el fondo del dock quedaban con fondo oscuro y texto oscuro; se aclararon esas cuatro variables en `html[data-theme=light]`. (3) [V] SMART (p. 105): "all attacks with this weapon … use the target's E-DEFENSE instead of EVASION. Targets with no E-DEFENSE count as having 8": el motor ya lo hacía (`attacks.ts`); test agregado. [U] Los mods de arma no sumaban sus `added_tags` en combate: NANOCOMPOSITE ADAPTATION (p. 194, "it gains SMART and SEEKING") ahora los aplica (también vale para los otros 3 mods con tags). Pendiente: `added_range` de los mods (p. ej. Stabilizer) sigue sin aplicarse. (4) [V] SEEKING (p. 105): "ignores cover and doesn't require line of sight" siempre que se pueda trazar un camino: el motor ya dejaba atacar; [U] la consulta de objetivos lo marcaba "SIN LÍNEA DE VISIÓN" y con cobertura: ahora SEEKING (y ARCING, mismo texto p. 105) no muestran falta de visión y SEEKING muestra sin cobertura. INFERENCIA no resuelta: la app no verifica que exista un camino al objetivo (lo decide la mesa).
- **2026-12-17** · Rama `fix/rapid-response-headshot-1round`. [U] RAPID RESPONSE (Sentinel) y HEADSHOT (Veteran) pasan a 1/round como dice el Core Rulebook: se agregó `tg_round` en `core_rulebook/npc_features.json` con `_resolutions` (el LCP no lo traía). [U] Los templates Exoesqueleto y Linked son homebrew del usuario sin texto escrito; no existen en el código ni en los datos y no se cargan hasta que haya texto. README: sección de auditoría y de acciones según el dato oficial; matriz regenerada.
- **2026-12-16 (noche)** · Rama `audit/frames-npc-cobertura`. Auditoría de frames (49), sistemas de PJ (172), clases (61) y templates (16) de NPC: matriz en `docs/auditoria/` (generada con `npx tsx tools/audit-habilidades.ts`, 1111 habilidades) y notas en `docs/auditoria/NOTAS.md`. Motor: costo de cada acción según el dato oficial (`combat/abilities.ts`: sistemas de PJ, rasgos, core, features de NPC); frecuencias 1/round, 1/turn; calor propio; techs/INVADE de sistemas de PJ en Tech; core pasivo siempre visible, duración del CORE POWER (`coreActive`), acciones con core activo y desactivación; EFFICIENT; resistencias/inmunidades incondicionales del texto (`PASSIVE_DEFENSES`); TRIPWIRES; CHAFF; [I] LEGENDARY elige la tirada más favorable. [C] Rapid Response (Sentinel) y Headshot (Veteran): el libro dice 1/round y el LCP no trae el tag. [P] Templates homebrew Exoesqueleto y Linked: no existen en repo ni Drive. Tests: `abilities.test.ts` (≈1985 casos, uno por habilidad con mecánica) y `tests/e2e/habilidades.spec.ts` (uno por frame y por clase NPC).
- **2026-12-16 (noche)** · Rama `feat/marcador-pf-ef`. [U] Marcador PF (Player Force) / EF (Enemy Force) en la barra superior del combate, visible para todos y en vivo (el motor recalcula la presencia en las CZ tras cada acción; la vista solo manda totales y a los jugadores no les cuenta hostiles que no ven). King of the Hill (Enhanced Combat p. 17, texto verbatim del sitrep) no tenía puntaje: nuevo modo `presence` = foto de presencia en la CZ al final de cada ronda (no acumula), propone victoria si PF > EF ("equal or fewer" = victoria enemiga). [U] Decisión del usuario: PJ y NPC aliados valen 1; el peso por STRUCTURE aplica solo a hostiles (también en Control). En Control el chip muestra VP acumulados + lo que sumaría la ronda. Combates de KotH ya creados quedan con puntaje sin VP: el GM elige el modo en el panel. INFERENCIA que sigue: definición de Scoring Character (PR #17).
- **2026-12-16** · Rama `fix/boost-tras-brace`. [U] Tras BRACE, el BOOST del turno siguiente no dejaba mover: la acción `move` rechazaba todo movimiento con `braceRestricted`. Core p. 73: ese turno "you can only take one quick action – you cannot OVERCHARGE, move normally, take full actions, or take free actions"; BOOST es una acción rápida (p. 69) y "move normally" = movimiento estándar (p. 61/69). Ahora `move` solo se bloquea si no queda movimiento de BOOST. Test en `combat.test.ts`.
- **2026-12-16 (tarde)** · Rama `feat/white-witch-pinning-ferroreactive`. (1) PINNING SPIRE (White Witch; texto del LCP `ms_pinning_spire`, fuente SSC, verificado contra el texto que pegó el usuario; no está en el Core Rulebook). [U] Opción A: vínculo propio en el estado (`pins`, `rules/pins.ts`) con acción `pinning_spire` (rápida, RANGE 3 y línea de visión): los dos quedan IMMOBILIZED con fuente "Pinning Spire", no se los puede empujar (KNOCKBACK, `forced_move`) ni arrastrar en un GRAPPLE, y ese IMMOBILIZED no se quita con STABILIZE ni con el botón de condición (el GM puede forzarlo). [U] El objetivo considera a la witch dentro del alcance melee pero sigue haciendo falta línea de visión; RAM, GRAPPLE e IMPROVISED ATTACK cuentan como ataque melee. Termina con `pin_end` (protocolo de la witch en un turno posterior) o cuando el objetivo le acierta un ataque melee o ranged (un tech no cuenta). [I] Si uno de los dos queda destruido, el vínculo termina; un GRAPPLE a distancia se corta enseguida por falta de adyacencia. (2) FERROREACTIVE ARMOR (core passive, LCP `mf_white_witch`): +1 ARMOR después de cada daño de sí misma o de una fuente hostil, aunque se reduzca a 0, hasta +6 en la escena (`marks.ferro`). [I] Daño sin origen registrado (GM, entorno, burn) cuenta como hostil; el calor propio que no pasa por `applyPacket` no cuenta. (3) [U] BOOST después de BRACE: se puede usar el movimiento del BOOST (p. 73 solo prohíbe "move normally"). (4) ROOTED (rasgo, LCP): con IMMOBILIZED resiste KINETIC y es inmune a KNOCKBACK y PRONE; acción `rooted` (protocolo) para inmovilizarse hasta el fin de su próximo turno. (5) HYPERACTIVE MODE (core active, protocolo; `rules/white-witch.ts`): +2 por vez hasta +12 y 1 AP kinetic en BURST 1 cada vez; si pasaría de +12, explota (1 AP kinetic en BURST 2, HULL save o PRONE + IMMOBILIZED + SHREDDED hasta el fin de su próximo turno) y vuelve a +0. [I] Los BURST no incluyen a la witch; la salvación es contra su SAVE; sin mapa se avisa para aplicarlo con "Efectos…".
- **2026-12-16** · Rama `fix/razor-swarms-deploy`. [U] RAZOR SWARMS del Hive (Core Rulebook, clase HIVE; página no verificada): "Desplegar" trae por defecto área BURST 1 alrededor del enjambre (SIZE ½), alcance = SENSORS del Hive ("within Sensors") y costo libre (la acción la consume el botón de activación, Quick, Recharge 4+). [Contradicción] El LCP Core NPCs dice "Blast 1" y el PDF perdió el ícono; el usuario decidió BURST 1 (en un SIZE ½ cubre las mismas 7 casillas). General: desplegar desde un sistema es libre por defecto, `within Sensors` fija el alcance y "deploys a Blast/Burst N" fija el área; `deploy_item` acepta `area` y crea una plantilla con `itemId` que "borrar marcas" no toca y que se va al sacar el token. [U] El enjambre es `overlay`: el arte cubre todo el área, va debajo de los demás tokens y no ocupa espacio (no bloquea, no traba, se superpone a unidades y estructuras). Pendiente: que el área desaparezca al destruirse el Hive y el daño automático (2/4/6 Burn) sigue a cargo de la mesa.
- **2026-12-16** · Rama `fix/armas-licencia-orden`. (1) [U] El selector de armas de mecha mostraba como GMS las armas integradas de frames (ZF4 del Sherman, M35 Mjolnir del Raleigh, Latch Drone, Apocalypse Rail, Marathon Arc Bow, Flayer del Caliban, Plasma Talons del Enkidu): en los datos no tienen licencia y `availability` las tomaba por LL0. [Inf] Vienen con el core system del frame, así que ahora no son montables salvo como equipo especial del GM (`PcCatalog.integratedIn`). (2) [U] Selector agrupado: GMS primero, después fabricante y licencia; dentro de cada uno, Auxiliary, Main, Heavy, Superheavy, y en cada tamaño Melee, CQB, Rifle, Cannon, Launcher, Nexus.
- **2026-12-15 (noche)** · Misma rama: talentos y armas de movimiento según los criterios del usuario (`rules/talents.ts`, `MOVE_OPTIONS`). [U] Lockbreaker (p. 99): al hacer SKIRMISH se pregunta antes/después/sin moverse (`attack.lockbreaker`). [U] Lunge (p. 96): casilla en la ventana de ataque; los objetivos entran a THREAT + 3; primero las armas de rango, después vuela hacia el objetivo y resuelve el melee (`attack.lunge`, 1/round). [Diferencia con el libro] el libro dice "before the attack", no habla de moverse entre armas de un mismo ataque. [U] Afterburners (p. 89): tras un BOOST volando se ofrece tirar 1d6 (manual o en la app): +movimiento y calor = mitad hacia arriba [Diseño: el libro no dice cómo redondear; regla del proyecto]. Unstoppable Force (p. 97): SPEED en línea recta atravesando personajes de igual SIZE o menor, sin terreno difícil, 1d3+3 de calor tirado, aviso de HULL save; las paredes (20 AP) las aplica el GM. Acrobatics (p. 89): se ofrece al fallarte un ataque volando. Supersonic (p. 89): nominar (rápida); si terminás volando, al fin del turno del nominado se ofrece volar a una casilla adyacente. Mastermind (p. 97): se ofrece al perder HIDDEN (la flash bomb se resuelve a mano). Home in the Void (calor SIZE+1 automático) y Sea Legs (al pararse) según los datos del Long Rim (PDF no verificado). Fold Knife (p. 182): corregido, solo con crítico. Wind Stance: después de atacar con la Terashima Blade. Kraul Rifle: al impactar arponea hasta el fin del próximo turno del objetivo; cuando actúa se ofrece "recoger" (BOOST hacia él, aviso de HULL save). Mimic Mesh (p. 204): nominar aliado; un ataque hostil contra él queda pendiente (`interrupt`) para que el protector se mueva 3 hacia el aliado antes de resolverse. Blinkspace Jump (p. 180): acción completa, 3d6 tirados y después la casilla (ocupada = pierde la acción; triple = desaparece, el GM lo saca). [U] Hologram Teleport (p. 168) en versión económica: teletransporte a 50 elegido a mano, explosiones con "Efectos…".
- **2026-12-15 (tarde)** · Misma rama, respuestas del usuario. [U] STUNNED = EVASION máx. 5 confirmado. [U] Puntaje del sitrep modificable: el GM elige modo (sin VP / zonas de control / manual), peso (1 por personaje o 1 por STRUCTURE restante), cómo se controla una zona (solo, p. 10, o por mayoría) y si puntúan pilotos y drones (`ScoringRules`, `objective_set` con `scoring`/`rules`). [U] Rasgos que mueven aliados (`auto.ally`: Quick March, Onwards!, Blip, Glitch Scanners, Multiplicity, Heroic Charge, Command the Horde, Invigorating Scanners): se elige aliado y casilla, uno por uno, antes de seguir el turno (`charge` con `moves`). Haste no mueve en el acto (da un BOOST libre que el aliado usa en su turno). [U] Distancia por dados o destino especial (Telefrag, Revert, Achronal Response, Deathwalker, Hologram/decoys del Phantasm, Exposed Singularity, Pursue Prey, Soul Vessel/Immortal, Blankspace Transferal): consumen la acción y se reposiciona a mano (`reposition`, dentro de la distancia del texto si la tiene). [U] Talentos y armas: `MOVE_OPTIONS`/`moveOptionsFor` (Lockbreaker, Lunge, Acrobatics, Afterburners, Supersonic, Unstoppable Force, Mastermind, Home in the Void, Sea Legs, Fold Knife, Wind Stance, Kraul Rifle, Mimic Mesh, Hologram Teleport, Blinkspace Jump) aparecen en Mover del dock y se ofrecen solos después de atacar, SKIRMISH o BOOST (`bonus_move`, `bonus_reach`); el jugador decide. Los PJ llevan `talents` al entrar al combate (los combates ya creados no los tienen hasta volver a sumar al PJ). Pendiente: el usuario resuelve cómo tratar cada talento de la lista.
- **2026-12-15** · Rama `feat/ajustes-combate-ui` (12 ajustes pedidos por el usuario, un commit por punto salvo 2+3, 8+9 y 10+11 que comparten código).
  (1) Creación de mecha: SP usados/total y libres arriba de Sistemas. (2–3) [U] SKIRMISH = un montaje; BARRAGE = hasta dos montajes (principal + AUXILIARY extra por montaje, hasta 4 armas) o una SUPERHEAVY sola; el auxiliar extra no suma bonus (Core p. 70–71). [Diseño] Dos armas en el mismo montaje: la segunda tiene que ser AUXILIARY y cuenta como auxiliar extra aunque las dos lo sean (Flex). NPC: sin montajes, cada arma cuenta como uno (p. 280). (4) RELIABLE: los tags de NPC con valor por tier (`{3/4/5}`) quedaban en NaN; ahora se resuelven al tier (también KNOCKBACK). El fallo por INVISIBLE también aplica RELIABLE (p. 105). (5) STUNNED: el motor ya usaba EVASION máx. 5 (p. 78); la mesa ahora muestra la efectiva (`effectiveEvasion`). [Contradicción] el pedido dice "es 5", el libro "máximo 5": se implementó máximo 5. (6) INVISIBLE: token al 50 % de opacidad para todos; la regla no cambia. (7) Movimiento otorgado: automatización `kind: 'move'` en `automations.ts` (distancia SPEED/fija + bonus de otro rasgo, línea recta, vuelo, teletransporte con/sin línea de visión, BOOST otorgado, opcional, costo incluido reacción y "al dispararse", estado al terminar). Al usar el rasgo se entra en modo mover sin gastar el movimiento estándar y después se ofrece el resto del efecto ("Efectos…"). 35 rasgos nuevos + las 3 cargas previas. [Inf] "moves X spaces" = hasta X. Pendientes por decidir: ver lista abajo. (8–9) Dados: "Tirar en la app" tira en el navegador, rellena y muestra el resultado antes de resolver; "Usar mis resultados" valida (antes un campo vacío pasaba como 1). (10–11) Objetivo del sitrep en el estado (`objectives.ts`, `rules/objective.ts`): límite de rondas desde el texto del sitrep y editable; VP por bando con −/+ del GM; Control puntúa solo al final de cada ronda por las CZ del mapa (EnCombat p. 10); al llegar al límite, aviso con propuesta (Control, Holdout, Search and Rescue, Signal Chase) y el GM confirma victoria/derrota o sigue. [Inf] Scoring Character: mechas de PJ y NPC vivos y desplegados (la definición de EnCombat no está en los datos). (12) "null" en pantalla: `replaceChildren` recibía null en varios paneles; `on_hit` como objeto mostraba `[object Object]`; test E2E `sin-null.spec.ts`.
  Movimiento sin automatizar (pendiente de decisión): mover a un aliado (Quick March, Onwards!, Heroic Charge, Command the Horde, Blip, Glitch Scanners, Multiplicity, Haste, Invigorating Scanners, Tactical Simulation, Fastball, Vici, Blankspace Metafold Transferal); distancia variable o destino especial (Blinkspace Jump 3d6, Exposed Singularity 1d6, Afterburners +1d6, Pursue Prey, Supersonic de Ace, Hologram Teleport, Telefrag, Revert/Achronal Response/Deathwalker, Soul Vessel/Immortal); talentos (no están en el dock: Lockbreaker, Lunge, Mastermind, Acrobatics, Unstoppable Force, Sea Legs, Home in the Void); después de atacar con un arma (Fold Knife, Wind Stance, Kraul Rifle, Battlefield Awareness) y Xiaoli's Tenacity; Acrobat del Veteran. Modificadores del movimiento (teletransportarse al moverse, Kai Bioplating, Nerveweave, Ramjet, Grapple Swing, etc.) y lo que mueve a otros u objetos quedan fuera por no otorgar movimiento propio.
- **2026-12-03** · Rama `feat/temas-idiomas`. [U] Plataforma híbrida es/en: botón **Ajustes** junto al usuario con tema (oscuro/claro), idioma de menús (todo lo previo a la partida y los formularios) e idioma de juego (lo que aporta el sistema y lo que nace en la partida). [U] Contenido en español = **traducción propia**, marcada como no oficial; [U] se hizo con agentes en paralelo y un glosario común (`data/lancer/i18n/GLOSARIO.md`); nombres propios y palabras clave quedan en inglés. Implementación: `public/i18n.js` (ajustes, tema, traducción del DOM con diccionario y plantillas, MutationObserver; alcance por `data-lang`), `public/i18n/en.json` (interfaz y mensajes del motor), `apps/server/src/settings.ts` (`/api/me/settings`, traducción del contenido en `/api/lancer`, `/api/combats`, fichas, PDF y parches SSE por usuario), `packages/core/src/i18n.ts` (mapa de traducción genérico, variantes por tier y sin HTML), `data/lancer/i18n/es/` (≈800 mil caracteres). Tema claro derivado de las variables de color. [Diseño] Combate y fichas usan el idioma de juego; el chat, el journal y lo que escriben los usuarios no se traduce. [Diseño] Las palabras clave en minúscula en el original quedan en minúscula ("daño energy").
- **2026-12-03** · Rama `feat/contenido-lancer` (pedido: "armá todo lo que puedas sin mis decisiones; automatizá pero con intervención del jugador o GM"). (1) [U] Template Tempest: power 300. (2) Entornos del Core (pp. 278-279, 20) en `core_rulebook/environmental_effects.json`, agrupados por libro, con tirada d20 propuesta y guardados en el estado del combate; se quitó el Extreme Cold parcial del ejemplo. (3) Bonds (KTB) desde `@massif/ktb-data` 1.2.4: pestaña en el Character Manager, relojes, ficha y PDF, export/import con el formato de COMP/CON; prerrequisitos de powers según los datos oficiales, cantidades por LL según COMP/CON solo como aviso, casilla "Ignorar prerrequisitos (GM)". [Inf] Libro de KTB no verificado. (4) Legionnaires como 4 combatientes (solo el primero con el arma de apoyo), límites de acción, COHESION (JAMMED fuera de alcance de sensores, solo con mapa), STRENGTH IN NUMBERS, UNDERSIZE, SPREAD OUT; Squad inmune a Stunned/Grapple/Ram/Knockback; Spec Ops con turno extra descartable. [Inf] Power de la unidad de 4. (5) Asistente "Subir a LL n" (p. 18) con reallocations; varios loadouts por mecha (errores de los guardados = avisos); armas configurables (tipo, usos, ajustes del prototipo con tirada). (6) Efectos propuestos (`combat/effects.ts`): del texto oficial se proponen daño, calor, condiciones, estados, overshield, curación, knockback y saves; el diálogo "Efectos…" deja marcar, editar, agregar y aplicar (`apply_effects`); lo condicional o diferido sale sin marcar. (7) Páginas del Core en el compendio (`pc_content/lancer_core/page_refs.json`, 342 entradas leídas de los PDF del Project, muestreo verificado). Sitreps: completos según el usuario.
- **2026-12-03** · Rama `feat/jugadores-alcance` (tanda 4, sin login con Google por pedido del usuario): vista teléfono dentro de `combat.js` (`body.phone`, `#mybar`, `#phone-nav`); compendio (`/api/lancer/compendium`, `compendium.html/js`, `rule-refs.json` generado por `tools/gen-rule-refs.mjs` desde los mensajes del motor); macros por usuario (`/api/me/macros`, blob `user-macros-<id>`, `public/macros.js`); tour (`public/tour.js`, combate y campaña); accesibilidad (turnos con teclado, distancias, resumen del tablero en `aria-live`); 2FA TOTP (`packages/core/src/totp.ts`, columnas `users.totp_*`, `/api/auth/2fa/*`, `account.html/js`, código en el login). [Diseño] El compendio no asigna páginas a ítems de contenido porque el dataset no las tiene; solo muestra las páginas que ya cita el motor.
- **2026-12-03** · Rama `feat/calidad-escala` (tanda 3): (1) Tiempo real incremental: `packages/core/src/sync/patch.js` (diff/applyPatch, compartido con el navegador en `/lib/patch.js`); `combat.ts` guarda por conexión la última vista enviada y manda `event: patch` con solo lo que cambió (base + versión + versión del mapa); el cliente aplica o, si le falta la base o cambió el mapa, pide la vista entera. (2) `engine.ts` dividido en `combat/rules/` (core, damage, turns, movement, attacks, grapple, tech y cuatro grupos de acciones `h-*.ts`); `engine.ts` quedó con la API (applyAction, queryCombat, viewCombat). Corte mecánico, sin cambios de reglas. (3) `checkJs` del JS del navegador (`tsconfig.web.json`, incluido en `npm run typecheck`); salió un bug real: los toasts de error en Campaña y Character Manager no se distinguían. (4) De `combat.js` salieron `combat-log.js` y `combat-help.js`; el resto sigue junto porque comparte estado global (dividirlo más pide pasar a un store; queda pendiente). (5) Capa estática del mapa en un canvas aparte (fondo, terreno, zonas, grilla, niebla) que se redibuja solo si cambia algo o el zoom cambia de escalón. (6) Playwright: `playwright.config.ts`, `tests/e2e/`, job `e2e` en CI.
- **2026-12-02** · Rama `feat/mesa-completa` (tanda 2): `packages/core/src/table.ts` (puertos ChatRepository y JournalRepository, `rollExpression`), `sql/006_table.sql`, `apps/server/src/table.ts` (canal SSE por campaña, chat, journal, handouts), `public/table.js` (chat, journal, handouts), `packages/lancer/src/combat/fog.ts` (niebla), pestañas Chat/Journal en la campaña y Chat en el combate, registro con filtros/dados/descarga/avisos. El journal se exporta con la campaña.
- **2026-12-02** · Rama `feat/base-seguridad` (tanda 1 de mejoras): ver *Plan de mejoras*. Archivos nuevos: `apps/server/src/{backup,backup-cli,config,lan}.ts`, `apps/server/public/{gestures,home,login,campaign,play}.js` (los scripts en línea de las páginas pasaron a archivos por la CSP), `packages/schemas/schemas/campaign-bundle.schema.json`, `Dockerfile`, `docker-compose.yml`, `deploy/Caddyfile`, `DEPLOY.md`, `.github/workflows/ci.yml`, `public/fonts/`. Columna `campaigns.voice_url` (migración en el adaptador). `AuthProvider.register/login` ahora son asíncronos.
- **2026-12-02** · Rama `feat/fichas`: fichas de piloto, mecha y NPC (clic derecho → Ver ficha), permisos por escaneo (`scan_mark` del GM), piloto opcional de los NPC, exportación de PJ a PDF (`pdfkit`).
- **2026-11-25 → 27** · Relevamiento de Drive, arquitectura y plan. Extracción del dataset NPC desde PDF/LCP (pendientes listados por PDF). Fase 1 (Encounter Builder) y Fase 2 (Character Manager, compatibilidad COMP/CON 3). v0.1 en GitHub. Login y campañas (PR #1).
- **2026-11-27 → 28** · Fase 3 Map Engine (PR #2): grilla, capas, terreno, zonas, notas, medición, estructura sólida con altura.
- **2026-11-28** · Fase 4 primera entrega (combate completo en servidor, SSE, deshacer). El usuario contestó 15 decisiones → segunda entrega: huellas por SIZE, tokens, vuelo, áreas, pilotos, drones, GRAPPLE, dados físicos, estado guardado, FULL REPAIR, regla de la mesa del reactor (PR #3, mergeado 2026-12-01).
- **2026-12-02** · Rama `feat/npc-tokens-ec-ingflame`: arte de los 11 NPC que faltaban (Enhanced Combat: Amplifier, Crusader, Executioner, Fortress, Legionnaires, Morningstar, Necromancer, Nosferatu, Phantasm; IngFlame: Deluge, Lobber) en `tokens/npcs/` (copia en Drive `VTT/Lancer Ruleset/Tokens NPC`); holograma del Phantasm como desplegable (`deployables/phantasm_hologram.png`, regla `hologram|decoy` en `rules.json`, para Generate Decoys).
- **2026-12-02** · Arte de 37 clases de NPC (+ Ronin Elite) en `tokens/npcs/`.
- **2026-12-02** · Cobertura independiente de la línea de visión; terreno y zonas dibujados por piezas con una etiqueta.
- **2026-12-01 (noche)** · Correcciones en `feat/tactical-ui`: cobertura dura adyacente, BURST por SIZE, modificadores automáticos visibles en la ventana de ataque, confirmación de dados antes de cada tirada.
- **2026-12-01 (tarde)** · Rama `feat/tactical-ui`: rediseño táctico de la pantalla de combate (barra de herramientas, dock de acciones, ventana de ataque con −/+, registro en tarjetas), arrastre de tokens con camino y costo, regla de varios tramos, plantillas compartidas (`template_add/remove/clear`), automatización de cargas (`charge`, `automations.ts`), tema visual global.
- **2026-12-01** · Rama `feat/play-mode`: página Jugar + asistente de combate; exportar/importar campañas (`transfer.ts`, revisión previa con avisos); campaña de prueba en `samples/`; GM edita fichas de jugadores y asigna control de aliados; aliados visibles desde el inicio; este PROJECT_LOG.
- **2026-12-02** · Rama `feat/delete-campaign`: botón "Eliminar" (solo GM) en "Tus campañas" con confirmación en ventana propia; `DELETE /api/campaigns/:id` borra encuentros, mapas (y fondos), combates, miembros y pregenerados; los personajes de jugadores y del GM quedan sin campaña.
- **2026-12-02** · Rama `fix/map-brush-panels`: editor de mapas, el panel Pinceles muestra solo lo de la herramienta activa (Terreno: marcas + altura del suelo; Estructura: muros y edificios; Zonas: zonas; las tres con radio del pincel). La herramienta Altura (A) sale de la barra: la altura del suelo se pinta desde Terreno (sub-modo interno `elevation`; + y − siguen funcionando).
- **2026-12-02** · Rama `feat/structure-breach`: (1) los NPC sin mostrar y los refuerzos sin desplegar quedan fuera de la iniciativa hasta que aparecen (grupo "En espera" en el orden de turnos). (2) Todos los hexes de la huella de un token son clickeables (SIZE 2+). (3) Secciones destructibles de estructura (p. 67): el GM marca hexes con estructura → objetivo con EVASION 5, 10 HP por hex, ARMOR 0–4 a elección, sin cobertura propia, inmune a tech (el manual no le da E-DEFENSE); al destruirse deja una brecha en el estado del combate (no toca el mapa): borra la estructura en esos hexes o deja un hueco de H`n` desde el suelo (INFERENCIA: por el hueco pasan figuras de SIZE ≤ n y se ve si atacante y objetivo quedan por debajo del borde). El GM puede restaurar una brecha.
- **2026-12-02** · En `feat/structure-breach`: clic derecho sobre un objetivo → "Marcar como objetivo" (solo quien controla al que tiene el turno). La marca se ve en el mapa y se carga sola en el arma que se agrega al ataque (no en armas de área) y en Quick/Full Tech; se borra al cambiar de turno. Es local de cada usuario (no se comparte por el servidor).
