# VTT · Lancer — Fases 1 a 4 (Encounter Builder, Character Manager, Map Engine, Combat Manager y Rules Engine) + mejoras de base

> Para retomar el proyecto (otra instancia de IA o un colaborador): leer primero **`PROJECT_LOG.md`**.

Núcleo funcional del Encounter Builder: base de datos de NPC, templates, métricas de dificultad en dos modos, guardado y recuperación, y exportación JSON validada contra el esquema derivado de tus ejemplos. Corre en local y se puede abrir desde otras PC de la misma red.

## Requisitos
- Node.js 20 o superior (probado con 22) y npm. No necesitas Docker ni Supabase.
- `better-sqlite3` usa binarios precompilados. Si tu sistema no tiene uno para tu versión de Node, npm intentará compilarlo (en Windows requiere las "Build Tools" de Visual Studio).

## Arranque
En Windows: doble clic en **`iniciar-vtt.cmd`** (en la carpeta del proyecto). Busca Node (instalación global o fnm, activando Node 22), verifica la versión, instala las dependencias la primera vez, levanta el servidor en esa ventana (Ctrl+C para detenerlo) y abre `http://localhost:3000` en el navegador predeterminado.

Manual:
```bash
npm install
npm run dev        # servidor con recarga; escucha en 0.0.0.0:3000
npm test           # tests (encuentros, reglas de PJ, compatibilidad COMP/CON, esquemas, SQLite y flujos de aceptación)
```
Al iniciar se imprimen las direcciones: `http://localhost:3000` y `http://<IP de tu PC>:3000`. El Character Manager está en `/pilots.html` (enlace en la cabecera).

Variables opcionales:

| Variable | Por defecto | Para qué |
| --- | --- | --- |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Puerto y dirección donde escucha. |
| `VTT_DB` | `storage/vtt.sqlite` | Archivo de la base. |
| `VTT_ASSETS` | `assets/` junto a la base | Imágenes subidas (fondos de mapa, arte de tokens). |
| `VTT_BACKUPS` | `1` | Backups automáticos (al arrancar y cada `VTT_BACKUP_HOURS`). |
| `VTT_BACKUP_DIR` / `VTT_BACKUP_KEEP` / `VTT_BACKUP_HOURS` | `backups/` junto a la base / `14` / `24` | Dónde, cuántas copias guardar y cada cuántas horas. |
| `VTT_RATE_LIMIT` | `1` | Límites de solicitudes por IP. |
| `VTT_TRUST_PROXY` / `VTT_SECURE_COOKIES` | `0` / `0` | Solo para publicar detrás de un proxy con HTTPS (ver `DEPLOY.md`). |

## Tests
- `npm test`: tests unitarios y de API (vitest).
- `npm run typecheck`: TypeScript del servidor y paquetes, y además el JavaScript del navegador con `checkJs` (`tsconfig.web.json`).
- `npm run e2e`: tests de navegador con Playwright (`tests/e2e/`); levantan un servidor propio con base temporal en el puerto 3199. La primera vez: `npx playwright install chromium` (o `PW_CHROME=/ruta/a/chrome npm run e2e` para usar un Chrome instalado). En GitHub Actions corren después de los unitarios.
- `packages/lancer/test/abilities.test.ts`: un caso por habilidad con mecánica (frames, sistemas de PJ, clases y templates de NPC) armada desde los datos oficiales; `tests/e2e/habilidades.spec.ts`: un E2E por frame y por clase de NPC.

## Auditoría de habilidades
`npx tsx tools/audit-habilidades.ts` regenera la matriz de cobertura en `docs/auditoria/` (`cobertura.md` con el resumen, una tabla por grupo y `cobertura.csv`): cada trait, core, sistema y feature con su acción según el dato oficial, el nivel de mecánica (automatizada, arma, tech, activable, pasiva del motor o pasiva de texto) y su estado (OK, corregido, agregado, pendiente). Decisiones, inferencias y pendientes en `docs/auditoria/NOTAS.md`. Los templates homebrew del usuario (Exoesqueleto, Linked) no están cargados: no tienen texto escrito.

## Backups
- Al arrancar y cada 24 h se crea `backups/vtt-AAAAMMDD-HHMMSS/` con la base (copia consistente aunque haya partidas abiertas) y las imágenes. Se guardan las últimas 14.
- Copia a mano: `npm run backup` (o `npm run backup -- D:\otra\carpeta`).
- **Restaurar:** cerrar el servidor, reemplazar `storage/vtt.sqlite` y `storage/assets/` por los de la copia, y volver a arrancar.
- Recomendado: que `VTT_BACKUP_DIR` apunte a una carpeta sincronizada (Google Drive, OneDrive) para tener copia fuera de la PC.

## Seguridad
- Encabezados de seguridad con `@fastify/helmet`: CSP sin scripts en línea (todo el JS está en archivos), sin embebido en otros sitios (`frame-ancestors 'none'`), `nosniff`. HSTS solo con HTTPS.
- Límites por IP (`@fastify/rate-limit`): 1500 solicitudes/min en general (la mesa entera y sus imágenes entran holgadas), 10 cuentas nuevas por hora, 10 importaciones cada 10 min; el login además se bloquea tras 10 intentos fallidos en 15 min.
- Contraseñas con scrypt asíncrono (no frena el servidor mientras se calcula).
- Los errores 500 responden "Error interno del servidor"; el detalle queda en la consola.
- La importación de campañas valida la estructura del archivo (`packages/schemas/schemas/campaign-bundle.schema.json`) y normaliza encuentros y personajes antes de crear nada; un archivo dañado se rechaza entero.
- Para publicar en internet: `DEPLOY.md`.

## Probar desde otra PC de la red
1. En tu PC ejecuta `npm run dev` y anota la línea `Red: http://192.168.x.x:3000`.
2. Desde la otra PC abre esa dirección en el navegador.
3. Si no conecta: permite el puerto 3000 en el firewall (Windows: "Permitir una aplicación" para Node.js o una regla de entrada TCP 3000).
4. Todas las PC comparten la misma base de datos. Cada persona entra con su propio usuario (ver *Login y campañas*). La cookie de sesión viaja sin cifrar por HTTP: sirve para la red local, no para exponer el servidor a internet sin HTTPS (ver `DEPLOY.md`).
5. Desde un teléfono o tablet: en la campaña, el GM toca **QR de la red local** y los jugadores lo escanean; el enlace abre el inicio con el código de la campaña ya cargado (`/home.html?join=ABC234`).

## Login y campañas
- **Login** (`/login.html`): usuario y contraseña. Contraseñas con scrypt (sin guardar en claro), sesión en cookie HttpOnly de 30 días (en la base solo se guarda el hash del token) y bloqueo tras 10 intentos fallidos en 15 minutos. El login con Google queda para la migración a Supabase Auth: el servidor usa el puerto `AuthProvider` (`packages/core/src/auth.ts`) y se reemplaza la implementación sin tocar los módulos.
- **Inicio** (`/home.html`): crear una campaña o unirse a una, y la lista de tus campañas. `?join=CODIGO` abre el formulario con el código cargado.
- **Voz de la mesa:** el GM carga un enlace (Discord, Jitsi…) en la campaña; todos lo ven ahí y en la pantalla de combate (🎧 Voz). Solo `http(s)`.
- **Crear** → Campaign Manager (`/campaign.html`): 1) elegir ruleset, 2) nombre. Quedás como GM, con un código fijo de 6 caracteres para invitar. Pestañas: Encuentros (abre el Encounter Builder dentro de la campaña), Mapas (Map Engine), Personajes del grupo (los de los jugadores en solo lectura, y los pregenerados del GM) y Miembros.
- **Unirse** → código → elegir personaje: crear uno nuevo, usar uno propio sin campaña o tomar un pregenerado del GM (el jugador recibe una copia y el original queda desactivado). El GM también puede asignarle un pregenerado a un jugador o liberar uno ya tomado.
- **Eliminar** (solo GM, con confirmación): encuentros, mapas, combates y personajes desde sus pestañas. El personaje de un jugador sale de la campaña y el jugador lo conserva; un PJ con combate en curso no se puede eliminar.
- **Crear personaje** (sin campaña) → elegir ruleset → creación de personajes de ese ruleset.
- **Permisos (en el servidor):** solo el GM crea y lista encuentros de la campaña, ve el código y los personajes del grupo; los jugadores crean sus personajes dentro de la campaña. Toda la API exige sesión salvo `/api/auth/*` y `/api/health`.
- **Migración:** el primer usuario que se registra hereda los encuentros y pilotos guardados antes del login. Los documentos previos quedan sueltos (sin campaña) y se siguen abriendo desde los módulos sin `?campaign=`.

API: `POST /api/auth/{register,login,logout}` · `GET /api/auth/me` · `GET /api/rulesets` · `GET|POST /api/campaigns` · `POST /api/campaigns/join` · `GET /api/campaigns/:id` · `GET /api/campaigns/:id/pilots[/:pilotId]` · `GET /api/campaigns/:id/pregens` · `POST /api/campaigns/:id/{assign-pilot,claim-pregen}`. Los endpoints de encuentros, pilotos y roster aceptan `?campaign=<id>`.

## Modo de juego
- **▶ Jugar** está arriba de todo en la campaña y en cada campaña del inicio. Lleva a `/play.html?campaign=…`: muestra los combates en juego con un botón grande para entrar.
- **GM**: asistente de tres pasos (encuentro → mapa → personajes) con avisos (personajes dañados del combate anterior, cantidad de PJ distinta a la del balance). "Crear y empezar" crea el combate, coloca a cada bando en su zona, muestra los NPC desplegados y arranca la ronda 1.
- **Jugador**: entra directo si hay un solo combate en curso; si no hay ninguno, la pantalla espera y se actualiza sola.
- El GM maneja todo (también los personajes de los jugadores y los NPC aliados) y puede pasarle el control de un aliado a un jugador ("Lo controla" en el panel GM). Con **Dar control a los jugadores** (mismo panel) suma a otro jugador, o a todos, al manejo de un PJ: el dueño lo conserva y dura hasta que el GM lo quite o termine el combate. También puede **editar las fichas** de los jugadores de su campaña.

## Pantalla de combate (estética Industrial Tactical Sci-Fi)
Inspirada en cómo se juega Lancer en Foundry VTT (sin código de Foundry ni del sistema de Lancer para Foundry, que es GPL).
- **Barra izquierda**: Seleccionar (V), Regla (M), Plantillas (T), Encuadrar (0), Borrar marcas (Supr), Compartir marcas (S), Atajos (?), mostrar u ocultar el orden de turnos ([) y el panel derecho (]). Con teclado también: + / − zoom y flechas para desplazar.
- **Táctil**: pinza para zoom y dos dedos para desplazar (mapa de combate y editor de mapas); un dedo funciona como el mouse.
- **Marcas de objetivo compartidas**: la marca (clic derecho → Marcar como objetivo) la ven los demás con corchetes cian punteados y "marcado por …" en la barra inferior; valen solo para ese turno. Cada uno decide si comparte las suyas (S). Son efímeras: no entran al estado del combate ni al deshacer.
- **Bando con forma además de color**: ▲ hostil, ◆ aliado NPC (en el token y en el orden de turnos), ⚠ en DANGER ZONE.
- **Tipografía**: Barlow Condensed (OFL, incluida en `public/fonts/`), igual en todos los sistemas.
- **Tokens de NPC**: arte por clase en `apps/server/public/tokens/npcs/<classId>.png` (fondo y cartel quitados, recortado a la huella; variante por template como `npcc_ronin__npct_elite.png`; variantes libres como `ows_npcc_mbt__v2.png`, que el GM elige por NPC en el panel GM → "Arte del token"; la lista está en `tokens/npcs/variants.json`; `__half` se usa sola cuando el NPC está a la mitad de HP o menos, p. ej. SQUAD con 10 soldados → 5). Los pilotos a pie usan el arte de HUMAN.
- **Tokens de mechas faltantes** (Kidd, Sagarmatha, White Witch, Emperor, CHOMOLUNGMA y las variantes Enkidu, Worldkiller, Swallowtail Ranger, Orchis, Calendula) armados con el arte del usuario en el mismo estilo que los del zip (forma por SIZE, borde gris). Donde el arte traía un humano, se borró; la versión con piloto queda como variante `__human` (en el combate: "Arte del token" → Con piloto, lo elige el GM o el jugador dueño).
- **Arte propio del jugador**: en la ficha del personaje → Mechas → Tokens, cada jugador (o el GM) puede subir una imagen para el token de su mecha y para cada dron o desplegable de sus sistemas (`PUT /api/pilots/:id/art/mech:<mechId>` o `dep:<systemId>`). Tiene prioridad sobre el arte de la app; se exporta con la campaña.
- **Drones y desplegables**: arte en `tokens/deployables/` (cobertura, desplegables del Kidd, nube de nanitos, torreta y 4 drones) asignado por reglas en `tokens/deployables/rules.json` (frame del dueño, palabras en el nombre del desplegable o del sistema que lo genera, tipo dron/objeto); el GM puede cambiarlo por token. con el nombre en una placa arriba; sin arte, el nombre de la clase.
- **Tokens**: el arte no cambia; debajo, barras de HP y HEAT con números y contadores de STRUCTURE (S) y STRESS (R). Corchetes cian = seleccionado, blancos = su turno, rojos con retícula = objetivo.
- **Arrastrar tokens**: en tu turno arrastrás tu token y se ve el camino, el costo de movimiento y "NO LLEGA" si no alcanza; en preparación (o el GM en cualquier momento) lo reubica.
- **Regla**: clic agrega tramos (cada tramo con su distancia), clic derecho o doble clic termina, Esc borra.
- **Plantillas** LINE (3/5/8/10/20), CONE, BLAST y BURST (p. 64): compartidas con la mesa; cada uno borra las suyas, el GM todas.
- **Dock de acciones abajo**: Movimiento, Ataques, Tech, Activaciones, Skills, Utilidad y Estados, con la economía del turno (MOV, acciones) y Terminar turno.
- **Ventana de ataque** flotante: Skirmish/Barrage, objetivos, ACCURACY y DIFFICULTY con −/+, LOCK ON y bonus de daño. Por objetivo muestra los modificadores que el motor aplica solo (cobertura, ENGAGED, PRONE, BRACE, IMPAIRED, LOCK ON, tags del arma) y el total; los de talentos o sistemas se suman a mano con −/+.
- **Dados**: antes de tirar, la app muestra qué dados hacen falta y elegís *Tirar en la app* o *Usar mis resultados*. En Registro se cambia el modo: preguntar siempre (por defecto), tirar siempre en la app o cargar siempre a mano.
- **Cobertura (p. 65–66)**: se calcula aparte de la línea de visión (un ARCING sin línea de visión igual sufre la cobertura; con línea de visión parcial la cobertura dura sigue valiendo). Pegado a un muro o edificio de altura ≥ su SIZE → cobertura dura, salvo que el atacante tenga una línea libre de cobertura dura (flanqueo). Tapado por cobertura no adyacente, humo o bosque → blanda. Quien dispara pegado a su cobertura dispara alrededor de ella.
- **Mapa en juego**: cada bloque contiguo (edificio, muro, zona, terreno difícil, desnivel) se dibuja como una sola pieza con contorno exterior y una sola etiqueta (la altura en una placa para las estructuras; cada altura distinta es su propio bloque con su contorno).
- **BURST** se mide desde toda la huella del token: un SIZE 2 o 3 genera un área más amplia; la plantilla BURST hecha sobre un token también.
- **Rasgos que mueven y atacan** (`packages/lancer/src/combat/automations.ts`): AVALANCHE CHARGE (Berserker: línea recta hasta SPEED, sin reacciones ni ENGAGEMENT, ataque con la Chain Axe a un adyacente al azar, aliado incluido), CHARGE (Cataphract: igual, con la Ram Cannon al objetivo que elijas) e Inhibitor Chip del Brute (al ser destruido; lo dispara el GM). Se eligen en Activaciones y se marcan los destinos válidos.

## Ajustes: tema e idiomas
Botón **Ajustes** al lado del nombre de usuario (también en el login). Se guarda por usuario en el servidor (`/api/me/settings`) y en el navegador.
- **Tema**: oscuro (el original) o claro. El claro sale de las mismas variables de color (`style.css`, `html[data-theme=light]`).
- **Idioma de los menús** (español / inglés): pantallas, formularios y botones fuera de la partida.
- **Idioma de juego** (español / inglés): lo que aporta el sistema (reglas, armas, sistemas, NPC, entornos, bonds…) y lo que pasa en la partida (pantalla de combate, registro, avisos del motor, fichas y PDF).
- Cómo funciona:
  - La interfaz y los mensajes del motor están escritos en español; el inglés sale del diccionario `public/i18n/en.json`, aplicado sobre el DOM por `public/i18n.js`. Para buscar textos nuevos sin traducir: `node tools/i18n-extract.mjs missing`.
  - El contenido del sistema está en inglés (libros de Massif). En español se muestra la **traducción propia** (no oficial) de `data/lancer/i18n/es/`, que el servidor aplica al vuelo a las respuestas de `/api/lancer`, `/api/combats` y las fichas. El dato original no cambia, y los pilotos y encuentros guardados nunca reciben texto traducido.
  - Los nombres propios y las palabras clave del juego quedan en inglés; ver `data/lancer/i18n/GLOSARIO.md`. Herramientas: `tools/i18n-content.py` (textos pendientes) y `tools/i18n-merge.py` (valida y une).
  - El chat, el journal y los nombres que escriben los usuarios no se traducen.

## Mesa: chat, journal y handouts
- **Chat** (pestaña Chat de la campaña y del panel derecho del combate): mensajes a la mesa o **susurros** al GM o a un jugador (los ve solo quien manda y quien recibe). `/gm texto` susurra al GM.
- **Tiradas genéricas** en el chat: `/r 2d6+3 comentario`, `d20-1`, `4d6kh3` (conserva los 3 más altos), `2d20kl1`. Las tira el servidor; se ve cada dado (máximos en verde, mínimos en rojo, descartados tachados). Son tiradas libres: las del combate siguen pasando por el motor de reglas.
- **Journal** (pestaña Journal): entradas con título, carpeta, texto con formato simple (`#` títulos, `- ` listas, `**negrita**`, `*cursiva*`, enlaces `[texto](https://…)`), imagen y vínculo opcional a un mapa o encuentro. Visibilidad: *Solo GM*, *Toda la mesa* o *Solo yo* (notas privadas de cada jugador, que ni el GM lee).
- **Handouts**: el GM abre una entrada y toca **Mostrar a la mesa**: se vuelve visible para todos, aparece en la pantalla de cada uno (campaña o combate) y queda anotada en el chat.
- Todo en tiempo real por campaña (`GET /api/campaigns/:id/stream`). El journal viaja al exportar la campaña (sin las notas privadas de los jugadores); el chat no.

## Jugadores: teléfono, compendio, macros, tour y accesibilidad
- **Vista teléfono** (combate; automática en pantallas de hasta 700 px, o con 📱): arriba *mi mecha* (HP, HEAT, STRUCTURE, STRESS, estados, Empezar/Terminar turno y macros); abajo, secciones Acciones · Turnos · Mapa · Ficha · Chat. En Turnos, **Marcar objetivo** reemplaza al clic derecho. Si hay una reacción pendiente (BRACE, OVERWATCH) aparece un aviso para ir a resolverla.
- **Compendio** (`/compendium.html`, enlace arriba a la derecha): busca en frames, armas, sistemas, mods, talentos, core bonuses, tags, skills, backgrounds, equipo, reservas, clases y templates NPC, Sitreps, efectos y objetivos, con el libro de origen. La pestaña *Reglas citadas por el motor* lista cada mensaje del motor que cita página del Core Rulebook (`packages/lancer/src/combat/rule-refs.json`, se regenera con `node tools/gen-rule-refs.mjs`). El dataset no registra la página de cada ítem de contenido: el compendio lo dice en vez de inventarla.
- **Macros** (Registro del combate y barra de mi mecha): tiradas (`2d6+3`), chequeos de habilidad (usan SKILL CHECK, acción completa) y mensajes al chat. Se guardan en el servidor por usuario; clic derecho sobre una macro para editarla.
- **Tour guiado**: la primera vez que se abre el combate o una campaña; se repite desde la ayuda (`?` → Ver el tour).
- **Accesibilidad**: la lista de turnos se maneja con teclado (Tab, Enter selecciona, tecla de menú o Shift+F10 abre el menú del token), muestra la distancia al seleccionado, y un resumen en texto del tablero se anuncia a lectores de pantalla al cambiar (ronda, turno, cuántos de cada bando, seleccionado y su HP).

## Verificación en dos pasos
Opcional, desde tu nombre arriba a la derecha → *Tu cuenta*: escaneás el QR con una app de autenticación (TOTP, RFC 6238), confirmás con un código y recibís 8 códigos de recuperación de un solo uso. Desde entonces el login pide el código. Recomendada si el VTT se publica en internet.

## Registro del combate y niebla de guerra
- **Registro** (panel derecho): filtro (Tiradas, Ataques y daño, Movimiento, Notas y GM), detalle de los dados de cada tirada y **Descargar** como texto. **Avisos en el mapa**: lo que hacen los demás (ataques, daño, STRUCTURE, chequeos) aparece unos segundos arriba a la derecha; se apaga desde el Registro.
- **Niebla de guerra** (GM → Ajustes): herramienta del GM, *no es regla del manual* (Lancer solo define línea de visión, p. 65–66). Los jugadores ven las casillas a las que su bando tiene una línea sin tapar por estructuras más altas que el que mira; lo explorado queda en penumbra; los hostiles fuera de la vista no les llegan (se filtran en el servidor). El GM ve una sombra suave sobre lo que los jugadores no ven. Criterio de bloqueo: INFERENCIA documentada en `packages/lancer/src/combat/fog.ts`. La imagen de fondo del mapa sí llega entera al navegador del jugador.

## Fichas y PDF
- **Ver ficha**: clic derecho en un token (en el mapa o en la lista de turnos). PJ: pestañas Piloto y Mecha con los valores actuales del combate. NPC: ficha reducida con stats del tier, rasgos y armas, y el **piloto** si se le puso nombre al armarlo.
- **Quién ve qué**: el GM, todo. Los jugadores ven PJ, pilotos y aliados; un NPC hostil solo después de un SCAN o si el GM lo marca como escaneado (opción del mismo menú).
- **PDF**: en la ficha de un PJ, "Exportar PDF" (piloto + mecha, tamaño carta) o solo la hoja de la pestaña actual. También desde el Character Manager con "Ver ficha / PDF".
- API: `GET /api/combats/:id/sheet/:combatantId` (+ `/pdf`), `GET /api/pilots/:id/sheet` y `/api/pilots/:id/sheet.pdf` (`?mech=` y `?part=pilot|mech`).

## Exportar e importar campañas
- **Exportar campaña** (GM, botón junto a Jugar): un JSON `vtt-campaign` con campaña, personajes (con su rol: del GM, de jugador, pregenerado), encuentros, mapas con la imagen de fondo en base64 y combates. `GET /api/campaigns/:id/export` (`?backgrounds=0`, `?combats=0`).
- **Importar una campaña** (inicio): revisa el archivo primero (`POST /api/campaigns/import?dryRun=1`) y avisa qué contenido no existe o no valida en este servidor; después crea una campaña nueva con quien importa como GM y todos los ids regenerados. Los personajes de jugadores quedan como pregenerados para que los tomen, o los maneja el GM (casillero). Los combates importados quedan controlados por el GM.
- **Campaña de prueba**: `samples/campana-prueba.vtt-campaign.json` — 2 PJ que maneja el GM (Oda: Everest LL0 con jump jets para probar vuelo; Bastión: Drake LL2, SIZE 2, con Aegis desplegable), 2 NPC aliados (Vance: Support SIZE 2; Centinela: Sentinel), 5 hostiles (Assault, Berserker veterano, Sniper, Bastion SIZE 2, Hornet SIZE ½), 3 refuerzos (2 Grunt y un Goliath SIZE 3), mapa 22×16 con ADZ, EDZ, IZ solo GM, zona de control, edificio alto, muro bajo, coberturas, terreno difícil, peligroso, obstrucción y una loma, y un combate ya armado. Se regenera con `tools/sample-campaign.py` contra un servidor local.

## Map Engine (Fase 3)
Pestaña **Mapas** del Campaign Manager → editor `/maps.html?id=…`. El motor es del VTT Core (no conoce reglas): cada ruleset aporta un **perfil de mapa** con sus marcas de terreno, tipos de zona, rango de altura y valores por defecto de la grilla, con la fuente documental de cada uno.

- **Grilla** cuadrada o hexagonal (punta arriba o lado plano arriba), tamaño de celda libre (deslizador o valor exacto, de 4 a 300 px), desfase X/Y, columnas y filas (hasta 200×200), color, opacidad y escala por casilla. **Ajustar a la imagen**: "40 hexágonos a lo ancho" (o a lo alto) calcula el tamaño exacto para que calcen en ese eje y completa el otro hasta cubrir la imagen. Al subir la primera imagen se ajusta sola. En cuadrada, la forma de contar diagonales es configurable.
- **Imagen de fondo**: PNG, JPEG, WebP o GIF de hasta 20 MB. El servidor verifica el tipo y las dimensiones leyendo el archivo; se guarda fuera de la base, en el puerto `BlobStore` (carpeta `storage/assets/` junto a la base; en Supabase sería un bucket).
- **Capas**: fondo, terreno, zonas y notas. "Visible" es solo para tu pantalla; "Solo GM" la oculta a los jugadores.
- **Herramientas** (atajo): Inspeccionar (V), Mover vista (H, barra espaciadora o botón central), Medir (M; con **Ctrl** el tramo nuevo sigue desde el final del anterior y suma el total), Terreno (B), Borrar (E), Estructura (W; muros y edificios con altura **■n**; clic derecho o "Destruida: quitar de este hex" en el inspector la borran), Altura del suelo (A; valor **Hn** elegible en el panel o con `+`/`−`, positivo o negativo), Zonas (Z), Nota (N). Pincel con radio 0–5 (`[` y `]`) y modo **Agregar/Quitar**; clic derecho o Mayús hacen lo contrario (sirve para sacar hexes sueltos de una zona). Rueda: zoom. `0`: encuadrar. Ctrl+Z / Ctrl+Y: deshacer y rehacer. Ctrl+S: guardar.
- **Zonas** con nombre, color y "solo GM" (p. ej. una IZ que los jugadores no deberían ver). **Notas** por celda, solo GM por defecto.
- **Encuentro asociado**: un encuentro de la misma campaña (el servidor lo verifica).
- **Jugadores**: ven solo los mapas marcados "Visible para los jugadores", sin capas, zonas ni notas "solo GM" y sin el encuentro asociado (el filtrado se hace en el servidor, también para la imagen). Pueden inspeccionar celdas, medir y ver la leyenda.
- **Concurrencia**: cada guardado manda la versión; si el mapa cambió en otra pestaña u otro GM, el servidor responde 409 y no pisa nada.

Perfil Lancer (`packages/lancer/src/map-profile.ts`): **estructura sólida** con altura (muros, edificios, rocas: de su altura el Rules Engine deriva obstrucción p. 62, cobertura dura p. 66 y línea de visión p. 66; stats de objetos p. 67: EVASION 5, 10 HP por sección de SIZE 1, ARMOR según material), cobertura blanda y dura suelta (p. 66), terreno difícil y peligroso (p. 62), obstrucción sin cobertura para pozos o grietas (p. 62–63), zonas ADZ, EDZ, CZ, EZ, IZ y Objetivo (p. 266), **solo grilla hexagonal y medición en hexes, sin equivalencias** (decisión del proyecto; el manual admite hex o cuadrada, p. 59), aviso si el mapa supera ~40 casillas de lado (p. 266). Las marcas solo etiquetan; sus efectos los aplicará el Rules Engine (Fase 4).

API: `GET /api/rulesets/:id/map-profile` · `GET|POST /api/campaigns/:id/maps` · `GET|PUT|DELETE /api/maps/:id` (PUT exige `version`) · `GET|PUT|DELETE /api/maps/:id/background` (PUT con la imagen como cuerpo) · `GET /lib/map-geometry.js` (geometría compartida servidor/navegador).

## Combat Manager y Rules Engine (Fase 4)
Pestaña **Combates** del Campaign Manager → `/combat.html?id=…`. El GM crea un combate eligiendo un **encuentro** (NPC hostiles, aliados y refuerzos), un **mapa** y los **personajes** de los jugadores; cada bando se coloca solo en su zona de despliegue (ADZ / EDZ). Jugadores y GM lo ven en vivo (Server-Sent Events): cada acción la valida y la resuelve el servidor, y la pantalla de todos se actualiza.

- **VTT Core** (`packages/core/src/combat.ts`): puertos `CombatRepository` (con instantáneas para deshacer) y `CombatRules`. El Core guarda, sincroniza y controla permisos; no conoce reglas.
- **Rules Engine de Lancer** (`packages/lancer/src/combat/`): funciones puras `(estado, acción) → estado`, sin HTTP ni base de datos. Dados con `crypto` en el servidor y semilla fija en los tests.
- **Acciones de cada habilidad** (`combat/abilities.ts`): el costo (rápida, completa, protocolo, libre, reacción, quick/full tech, invade), la frecuencia (1/round, 1/turn), los usos, la recarga y el calor propio salen del dato oficial y los cobra el servidor; el CORE POWER usa la activación y la duración del frame, con su parte pasiva siempre visible.
- **Combatientes**: el PJ entra con el mecha activo y los stats del Character Manager (armas por montaje, LIMITED con el bonus de ENGINEERING, sistemas, core system y rasgos del frame); el NPC con la clase al tier del encuentro, templates (HP, Structure, Stress, activaciones), armas y sistemas con sus valores de ese tier, Recharge, resistencias e inmunidades del LCP.

Reglas implementadas (Lancer Core Rulebook, páginas impresas):
| Tema | Qué hace el motor | Fuente |
|---|---|---|
| Turnos | Siempre empiezan los jugadores; se alterna de bando; si un bando se queda sin turnos, sigue el otro; la ronda siguiente empieza el bando que no jugó el último turno; NPC con varias activaciones | p. 60, 280 |
| Economía de acciones | Movimiento + dos rápidas o una completa; no repetir acciones; QUICK TECH con opciones distintas; OVERCHARGE (1, 1d3, 1d6, 1d6+4 de calor) | p. 61, 68–69, 73 |
| Movimiento | Alcance calculado por el servidor: terreno difícil ×2, PRONE, obstrucción, estructuras, hostiles que bloquean, no terminar en casilla ocupada, ENGAGED frena, DISENGAGE, BOOST, SLOWED, IMMOBILIZED, pararse, KNOCKBACK y empujones en línea recta | p. 62–63, 69–71, 77–78, 105 |
| Ataques | SKIRMISH, BARRAGE (auxiliares del mismo montaje, SUPERHEAVY), d20 + GRIT/bonus del NPC, ACCURACY/DIFFICULTY (d6 más alto), cobertura blanda/dura, ENGAGED, PRONE, IMPAIRED, LOCK ON, BRACE, INVISIBLE (50 %), críticos de PJ (dados al doble, se quedan los más altos), áreas (BLAST con centro, BURST, CONE, LINE), tags ACCURATE, INACCURATE, AP, ARCING, SEEKING, SMART, RELIABLE, KNOCKBACK, LOADING, LIMITED, ORDNANCE, OVERKILL, HEAT (SELF), THREAT, THROWN; IMPROVISED ATTACK, RAM, GRAPPLE | p. 64–67, 69–71, 104–105, 280–281 |
| Daño | EXPOSED ×2 → ARMOR (una vez por fuente) → RESISTANCE (mitad redondeando hacia arriba) → OVERSHIELD → HP; SHREDDED; burn (marcado y chequeo de ENGINEERING al final del turno); calor (sin HEAT CAP = energía) | p. 67, 77–78, 105 |
| Structure y Stress | Tablas completas (Glancing Blow, System Trauma con elección del dueño, Direct Hit, Crushing Hit; Emergency Shunt, Destabilized, Meltdown, Irreversible), excedente de daño y de calor, NPC de 1 Structure destruido a 0 HP, NPC de 1 Stress queda EXPOSED, fusión del reactor (BURST 2, 4d6; ver decisiones) y SELF-DESTRUCT; evitar la fusión repitiendo ENGINEERING como acción completa (errata del FAQ) | p. 72, 80–81, 281; FAQ |
| Línea de visión y cobertura | Dos líneas hex a hex (flanqueo); alturas: suelo + estructura sólida + restos de mechas; cobertura dura solo adyacente y de altura ≥ SIZE | p. 65–66 |
| Reacciones | OVERWATCH al empezar a moverse dentro de la THREAT (el movimiento espera la respuesta); BRACE antes de recibir el daño (solo PJ); una reacción por turno, cada una 1/ronda | p. 61, 73, 280 |
| Tech | LOCK ON, SCAN (revela los números del NPC a los jugadores), BOLSTER, INVADE (Fragment Signal), techs de los NPC; inmunidad de SHUT DOWN y BIOLOGICAL | p. 69–70, 72, 280–282 |
| Otras acciones | STABILIZE (PJ y NPC), HIDE/SEARCH, SHUT DOWN/BOOT UP, CORE POWER, activar sistemas (LIMITED, Recharge), chequeos y salvaciones (BOLSTER, IMPAIRED, STUNNED falla HULL/AGILITY), terreno peligroso una vez por ronda | p. 62, 69–72, 78, 281 |
| Huellas por SIZE | Token de varios hexes: SIZE ½ y 1 = 1 hex, 2 = triángulo de 3, 3 = 7, 4 = 12, 5 = 19; colisiones, alcance y área se miden por la huella; alcance de borde a borde | p. 59, 64 |
| Vuelo | Volar/aterrizar, altura, estacionario; el movimiento vertical cuenta; pasa por encima de obstáculos en línea recta (el FAQ aclara que no puede curvar); inmune a PRONE; si no se mueve, aviso de caída (la resuelve el GM) | p. 63; FAQ |
| Áreas | LINE (recta de N casillas), CONE (empieza con 1 de ancho y se abre), BLAST (centro dentro de alcance), BURST (alrededor de la huella); todos los que toca el área son objetivo | p. 64 |
| Pilotos a pie | Cada PJ entra con su piloto (montado): DISMOUNT, MOUNT, EJECT (1 uso, IMPAIRED), JOCKEY (Distract/Shred/Damage), sacárselo de encima, bajarse, FIGHT, RELOAD; si el mecha cae, el piloto tiene su turno | p. 71, 74–75 |
| GRAPPLE | Agarre, el más grande arrastra, soltar, romper (HULL contestado), disputar el control | p. 69 |
| Drones y desplegables | Desplegar con los valores del sistema (por defecto SIZE ½, 5 HP, EVASION 10, E-DEF 10, adyacente); son combatientes que se atacan y se destruyen | p. 105 |
| Condiciones y estados | "Hasta el fin de su próximo turno" se cuenta por los turnos del afectado; DANGER ZONE y ENGAGED se calculan | p. 77–78, 81 |

- **Permisos (servidor)**: el GM controla todo (incluido forzar turnos, ajustar valores, condiciones, daño manual, refuerzos, revelar NPC, deshacer); cada jugador actúa solo con su mecha y responde sus reacciones. Toda acción manda la versión del combate: si otra llegó antes, 409 y la pantalla se actualiza.
- **Dados físicos**: cada usuario elige en el combate "Tiro dados físicos". La acción gasta su costo igual, el servidor pide los resultados que faltan (428 con la lista d20/d6 y para qué es cada uno) y con ellos resuelve. Se puede tirar automático una vez.
- **Daño anotado por el jugador**: el dueño de un mecha puede anotar daño o curación recibidos por efectos que la app no resolvió.
- **Estado guardado**: al terminar el combate, HP, calor, STRUCTURE, STRESS, REPAIRS, burn, CP, usos y piezas destruidas quedan en la ficha del mecha (y los HP del piloto). Entra así al siguiente combate. El botón **FULL REPAIR** de la ficha lo borra (p. 82).
- **Tokens**: PJ con el arte del frame (`apps/server/public/tokens/frames/<frameId>.png`, recortado a la huella; frames alternativos usan el del frame base); NPC con el nombre de la clase sobre su huella; pilotos, drones y objetos más chicos; marcas de altura y JOCKEY.
- **Vista del jugador**: no ve NPC sin revelar ni refuerzos sin desplegar, ni los números de un NPC sin SCAN (ve "Entero / Dañado / Muy dañado"), ni la posición de un hostil HIDDEN, ni las líneas del registro solo para el GM.

API: `GET|POST /api/campaigns/:id/combats` · `GET /api/campaigns/:id/combat-options` · `GET|DELETE /api/combats/:id` · `POST /api/combats/:id/actions` (`{ version, action }`) · `POST /api/combats/:id/query` (alcance, línea de visión, objetivos) · `POST /api/combats/:id/undo` · `GET /api/combats/:id/stream` (SSE) · `GET /api/combats/:id/background`.

### Decisiones e inferencias de Fase 4
Confirmadas por vos: huellas por SIZE; alcance de borde a borde; vuelo sin caída automática; NPC de 1 Stress → EXPOSED y calor a 0; terreno peligroso cinético configurable; números de NPC ocultos sin SCAN; efectos de texto aplicados a mano; estado guardado hasta FULL REPAIR.

**Regla de la mesa** (no oficial): la explosión del reactor pide un **AGILITY check contra 10** a quienes estén en el BURST 2 (el manual dice save sin número y el FAQ no lo cambia).

Inferencias mías (a confirmar):
- Forma de SIZE 4 = 12 hexes (anillo incompleto) siguiendo los tokens oficiales; el manual solo describe 1–3.
- Movimiento vertical: costo = máx(horizontal, vertical) al volar; subir más que el propio SIZE en un paso cuesta 2 por casilla de altura.
- CONE: aproximación hex de "1 de ancho que se abre": entra cada casilla cuyo desvío lateral sea ≤ la mitad de su avance en la dirección elegida.
- Rasgos "1/escena" (p. ej. Initiative del Everest) activables: el casillero "da una rápida gratis" suma una acción rápida en el turno.
- Cobertura dura suelta (marca del mapa) = objeto de SIZE 1; comparar alturas con SIZE para cortar la línea de visión.
- MOUNT solo del propio mecha (otro mecha: lo ajusta el GM).
- Faltan arte de 10 frames (Kidd, Sagarmatha, White Witch, Emperor, CHOMOLUNGMA y las variantes): se dibuja la huella con el nombre del frame.

## Datos
- `data/lancer/` contiene el dataset: NPC y contenido de encuentros (Fase 1) y contenido de PJ (Fase 2: `pc_content/`, ver su README). Al iniciar se importa a SQLite (1.620 registros).
- Si los JSON de `data/lancer/` cambian, el servidor reimporta solo al iniciar (compara un hash del dataset). También puedes forzarlo con `npm run import-data` o `POST /api/admin/reimport`. Los encuentros guardados no se tocan.
- El dataset es contenido derivado de tus PDF/LCP para uso privado; no se versiona dentro del código del VTT Core.

## Arquitectura (resumen)
| Paquete | Rol |
|---|---|
| `packages/core` | VTT Core: puertos (`ContentRepository`, `EncounterRepository`, `MapRepository`, `BlobStore`, `AuthProvider`, `Storage`, `Ruleset`), modelo de mapa y geometría de grilla (`src/map/`). Sin reglas de ningún sistema. |
| `packages/lancer` | Ruleset Lancer: catálogo, motor de dificultad, reglas de tiers, avisos de templates y exportador. Sin dependencia de SQLite, Supabase ni HTTP. |
| `packages/schemas` | JSON Schema derivados de tus ejemplos (`npc.schema.json`, `encounter.schema.json`) y validadores (AJV). |
| `packages/adapter-sqlite` | Implementa los puertos con SQLite (`sql/001_init.sql`). Para Supabase se escribe un adaptador equivalente (Postgres + JSONB) sin tocar `core` ni `lancer`. |
| `apps/server` | API Fastify + interfaz web estática (`public/`). Las reglas se ejecutan en el servidor; la interfaz solo muestra resultados. |

Fase 2 agrega en `packages/lancer/src/pc/` el catálogo de PJ, el motor de reglas de creación y armado de mechas, la normalización de entrada y la exportación/importación; en `packages/core` el puerto `PilotRepository`; en el adaptador la tabla `pilots` (`sql/002_pilots.sql`); y en `packages/schemas` el esquema `pilot.schema.json` derivado de tu ejemplo de PJ.

## Character Manager y Mech Roster (Fase 2)
- **Piloto:** nombre, callsign, LL 0–12, background (de la lista o propio), triggers +2/+4/+6 (de la lista o propios), mech skills 0–6, talentos por rango, licencias por rango (en orden), core bonuses, equipo de piloto (1 armadura, 2 armas, 3 equipos), reservas (Core, Wallflower y Enhanced Combat) y equipo especial otorgado por el GM.
- **Presupuestos por LL** según la tabla de la p. 19; las reservas de tipo bonus (punto de skill, talento, licencia, core bonus, SP) los amplían.
- **Mechas:** varios por piloto, uno activo. Frame según licencia (rango II; GMS siempre); montajes del frame + Mount Retrofitting, Improved Armament, Integrated Weapon y Auto-Stabilizing Hardpoints; armas integradas del core system y de talentos; mods; superpesadas ocupando un montaje extra; sistemas con SP, Unique y límite de AI.
- **Stats derivados** con desglose por fuente (pasa el mouse sobre cada stat): GRIT, HULL, AGILITY, SYSTEMS, ENGINEERING y bonificaciones estructuradas de frame, core bonuses, talentos, sistemas, mods y reservas. Las bonificaciones condicionales (por tipo de arma, daño, etc.) se listan sin sumarse.
- **Validación en el servidor** en tres niveles: errores (incumple una regla), pendientes (puntos o elecciones sin hacer) y avisos. Se puede guardar un borrador con errores; exportar lo bloquea salvo `?force=1`.
- **Mech Roster:** tabla con todos los mechas de todos los pilotos y sus stats principales; un clic abre el mecha.
- **Exportación/importación** en el formato "Save Pilot" de tu ejemplo (COMP/CON), validada contra el esquema, más la sección propia `vtt` (LL, stats derivados, validación y el piloto completo para reimportar sin pérdida). También importa el JSON de COMP/CON sin esa sección.

API: `GET /api/lancer/pc/{meta,licenses,frames,weapons,systems,mods,talents,core-bonuses,skills,backgrounds,pilot-gear,reserves,tags}` y `/:id` · `POST /api/lancer/pc/validate` · `GET|POST /api/pilots` · `GET|PUT|DELETE /api/pilots/:id` · `GET /api/pilots/:id/export` · `POST /api/pilots/import` · `POST /api/encounters/import` · `POST /api/lancer/import/npc` · `GET /api/encounters/:id/units/:unitId/export` · `GET /api/roster` · `POST /api/validate/pilot`.

## Modos de balance
- **Comunitario (por defecto):** 1,5 activaciones y 2 Stress por PJ (norma comunitaria, no regla del Core). `D = (wA·A + wS·S)/(wA+wS)` con pesos configurables.
- **Semioficial:** campo `power` de clases y templates (100 = 1 NPC; templates sin dato = 20); 1,5 a 2 power por PJ; el objetivo se toma en el mínimo, el punto medio (por defecto) o el máximo.
- Ambos: multiplicador del Sitrep sobre el "encuentro normal" (en rangos "hasta el doble" como Breach and Clear, por defecto el máximo; ajustable manualmente entre 0,5 y 2), fracción desplegada vs. refuerzos, umbrales Trivial <60 %, Fácil 60–85 %, Balanceado 85–110 %, Difícil 110–135 %, Letal >135 %, aliados (flag "Aliado") que restan carga con la misma intensidad que sumarían como hostiles (neto mínimo 0), y aviso de excesos individuales que el promedio no oculta.
- Structure, Stress y activaciones de cada unidad salen de los campos estructurados del LCP (`bonus` y `override` de los templates). Ajustes de NPC especiales documentados en `packages/lancer/src/defaults.ts`.

## API principal
`GET /api/lancer/{meta,classes,classes/:id,templates,templates/:id,sitreps,environments,objectives}` · `POST /api/lancer/metrics` · `GET|POST /api/encounters` · `GET|PUT|DELETE /api/encounters/:id` · `GET /api/encounters/:id/export` (valida antes de devolver) · `POST /api/validate/encounter`.

## Decisiones de Fase 3 que conviene confirmar
- Lancer usa **solo hexes** (confirmado): sin grilla cuadrada ni equivalencias en pies/metros. El Core sigue soportando cuadrada para otros rulesets (con diagonal configurable).
- La **altura** es un número entero por celda (en casillas, de −20 a 20). El manual mide trepar y caer en casillas, pero la representación es mía.
- **Estructura sólida**: comparar la altura del muro con el SIZE del personaje (bloqueo, cobertura, disparar por encima) es una inferencia del proyecto; el manual define el SIZE como ancho y alto a la vez (p. 59). Los muros ocupan hexes enteros (sin muros finos en bordes).
- Sin tokens ni tiempo real todavía: los jugadores ven el último guardado con "Actualizar".

## Decisiones tomadas por mí que conviene confirmar
- Objetivo de power en el **punto medio** (1,75 por PJ) por defecto, y multiplicador del Sitrep en el punto medio cuando es un rango (p. ej. Breach and Clear 1x-2x).
- Ultra: el tercer turno se aplica con 5 o más jugadores (se asume jugadores = personajes hostiles).
- Exportación: `attackBonus`, `grapple` y `ram` = tier (el ejemplo solo trae tier 1, valor 1); `current.heatcap` = 0 como en el ejemplo; las armas y sistemas conservan el formato del LCP. El esquema se derivó de **un** ejemplo por tipo, así que algunos campos obligatorios podrían ser opcionales en otras exportaciones.
- `originId` de cada NPC exportado es un UUID determinístico de la variante (clase + tier + templates + opcionales).

## Compatibilidad con COMP/CON 3
Formatos verificados leyendo el código fuente de COMP/CON 3.0.10 (massif-press/compcon, commit f925a74, noviembre 2026): `Pilot.Serialize/Deserialize` y sus controladores, `Mech`, `MechLoadout`, `EquippableMount`, `IntegratedMount`, `WeaponSlot`, `MechWeapon`, `MechSystem`, `WeaponMod`, `Reserve`, `PilotLicense`, `PilotSkill`, `Encounter`, `Unit` y los importadores.

| | Exportar (VTT → COMP/CON) | Importar (COMP/CON → VTT) |
|---|---|---|
| Piloto | "Save Pilot" con `EXPORT_TYPE`, como COMP/CON | Character Manager → "Importar JSON" |
| Encuentro | JSON del encuentro sin envoltorio, como COMP/CON | Encounter Builder → "Importar COMP/CON" (crea un encuentro) |
| NPC suelto | botón ⤓ en cada NPC del encuentro (formato `Unit`) | Encounter Builder → "Importar COMP/CON" (agrega al encuentro abierto) |

Detalles que siguen a COMP/CON: core bonuses como datos completos; skills propios con el nombre como id (`custom_desc`, `custom_detail`); licencias con `stub` (para cuando falta el LCP); reservas en formato plano; Mount Retrofitting conserva `mount_type` y cambia las ranuras a Main + Auxiliary con el core bonus en `bonus_effects`; Auto-Stabilizing Hardpoints en `bonus_effects` del montaje; superpesadas en el Heavy con el otro montaje en `lock: true`; montajes integrados como `{ weapon }`; tipo de daño elegido en `customDamageType`; `brews` con el LcpId real (base64 de SHA-1 de "autor/nombre") y `brew` dentro de los datos de cada ítem de LCP. Todo ítem viaja con sus datos completos, así COMP/CON lo carga aunque no tenga el LCP instalado.

Límites: COMP/CON no guarda LL ni cantidad de jugadores del encuentro (al importar desde COMP/CON el LL queda en 0 y se avisa); los pilotos dentro de un encuentro se cuentan como jugadores; doodads, eidolons y NPC cuya clase no está en el dataset se omiten con aviso; los formatos v2 se rechazan (hay que abrirlos en COMP/CON 3 y reexportar). La sección `vtt` permite reimportar en el VTT sin pérdida; COMP/CON la ignora.

## Decisiones de Fase 2 que conviene confirmar
- **Fuente de datos de PJ:** paquetes npm oficiales de Massif (equivalentes a los LCP), contrastados por muestreo con el PDF. Ver `data/lancer/pc_content/README.md`.
- **Regla del usuario:** ante contradicciones entre ejemplos del libro y el bloque de un frame, se prioriza siempre el bloque del frame (caso Taro Oda LL3, p. 37 vs. Raleigh p. 144).
- **Variantes de Enhanced Combat:** excluyentes con el frame base para el mismo piloto (error si tiene mechas con ambos). Las variantes de los LCP (Sagarmatha, Enkidu, etc.) se tratan como frames adicionales de la licencia, como en COMP/CON.
- **Reserva "Skill Point":** suma +2 puntos de trigger (un paso de trigger, como al subir de LL).
- **Equipo exótico (Wallflower):** solo disponible si el GM lo otorga como equipo especial.
- **Exportación:** ya no hay inferencias: los campos siguen el código de COMP/CON (ver arriba). `stats.max` queda en 0 como en el ejemplo (COMP/CON los recalcula); los stats calculados van en `vtt.derived`.

## Roadmap: lo que falta

Estado al 2026-12-03: Fases 1–4 hechas y las 4 tandas de mejoras del benchmark (PR #11–#14) listas para mergear. Lo pendiente, en orden sugerido:

**1. Cierre de las mejoras (corto plazo)**
- Mergear #11, #12, #13 y #14 en ese orden y confirmar que la CI (tests + E2E) queda en verde en `main`.
- Probar en dispositivos reales lo que solo se probó con emulación: pinza y dos dedos, vista teléfono, QR de la red local (y la regla del firewall de Windows).
- Confirmar las inferencias marcadas [Inf] en el PROJECT_LOG.
- Pulir el Map Engine (Fase 3): detalles que quedaron anotados para revisar.
- Fase 5 original (integración): definir alcance.

**2. Contenido y reglas de Lancer**
- Hecho en `feat/contenido-lancer`: entornos del Core (pp. 278-279), Bonds (KTB), Legionnaires/Squad/Spec Ops, asistente de subida de LL con reallocations, varios loadouts por mecha, armas configurables, efectos propuestos desde el texto oficial (revisables) y páginas del Core en el compendio.
- Verificar las reglas de Bonds contra el libro de KTB (hoy solo hay datos oficiales y comportamiento de COMP/CON).
- Organizaciones del Character Manager.
- Ampliar el reconocimiento de efectos de texto (frases que hoy no se proponen y el GM carga a mano en el diálogo).
- Páginas de los libros fuera del Core (Long Rim, Wallflower, KTB, etc.).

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

## Limitaciones conocidas
- Login solo con usuario y contraseña (Google queda para más adelante).
- Sitreps: 20 de Enhanced Combat (incluye las versiones actualizadas de Control, Escort, Extraction, Gauntlet y Holdout), Recon del Core Rulebook y Basic Combat del ejemplo. Entornos: los 20 de Enhanced Combat y los 20 del Core Rulebook (pp. 278-279), con tirada d20 propuesta.
- Legionnaires: la power de una unidad de 4 es inferencia del proyecto. COHESION solo se aplica con mapa.
- La interfaz es mínima (sin framework).
- Fase 4: los efectos de texto (on hit, sistemas, talentos, core) se **proponen** con heurísticas sobre el texto oficial y el jugador o GM los revisa antes de aplicarlos; lo condicional o diferido se propone sin marcar. La caída al volar la resuelve el GM.
- Fase 2: no se modelan organizaciones. Bonds: prerrequisitos de powers según los datos oficiales; las cantidades por LL siguen a COMP/CON y solo avisan (libro de KTB no verificado).
- Compendio: páginas impresas solo para el Core Rulebook.
