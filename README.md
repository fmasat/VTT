# VTT · Lancer — Fase 1 (Encounter Builder), Fase 2 (Character Manager y Mech Roster) y Fase 3 (Map Engine)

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
npm test           # 103 tests (encuentros, reglas de PJ, compatibilidad COMP/CON, esquemas, SQLite y flujos de aceptación)
```
Al iniciar se imprimen las direcciones: `http://localhost:3000` y `http://<IP de tu PC>:3000`. El Character Manager está en `/pilots.html` (enlace en la cabecera).

Variables opcionales: `PORT` (3000), `HOST` (0.0.0.0), `VTT_DB` (ruta del archivo SQLite; por defecto `storage/vtt.sqlite`).

## Probar desde otra PC de la red
1. En tu PC ejecuta `npm run dev` y anota la línea `Red: http://192.168.x.x:3000`.
2. Desde la otra PC abre esa dirección en el navegador.
3. Si no conecta: permite el puerto 3000 en el firewall (Windows: "Permitir una aplicación" para Node.js o una regla de entrada TCP 3000).
4. Todas las PC comparten la misma base de datos. Cada persona entra con su propio usuario (ver *Login y campañas*). La cookie de sesión viaja sin cifrar por HTTP: sirve para la red local, no para exponer el servidor a internet sin HTTPS.

## Login y campañas
- **Login** (`/login.html`): usuario y contraseña. Contraseñas con scrypt (sin guardar en claro), sesión en cookie HttpOnly de 30 días (en la base solo se guarda el hash del token) y bloqueo tras 10 intentos fallidos en 15 minutos. El login con Google queda para la migración a Supabase Auth: el servidor usa el puerto `AuthProvider` (`packages/core/src/auth.ts`) y se reemplaza la implementación sin tocar los módulos.
- **Inicio** (`/home.html`): crear una campaña o unirse a una, y la lista de tus campañas.
- **Crear** → Campaign Manager (`/campaign.html`): 1) elegir ruleset, 2) nombre. Quedás como GM, con un código fijo de 6 caracteres para invitar. Pestañas: Encuentros (abre el Encounter Builder dentro de la campaña), Mapas (Map Engine), Personajes del grupo (los de los jugadores en solo lectura, y los pregenerados del GM) y Miembros.
- **Unirse** → código → elegir personaje: crear uno nuevo, usar uno propio sin campaña o tomar un pregenerado del GM (el jugador recibe una copia y el original queda desactivado).
- **Crear personaje** (sin campaña) → elegir ruleset → creación de personajes de ese ruleset.
- **Permisos (en el servidor):** solo el GM crea y lista encuentros de la campaña, ve el código y los personajes del grupo; los jugadores crean sus personajes dentro de la campaña. Toda la API exige sesión salvo `/api/auth/*` y `/api/health`.
- **Migración:** el primer usuario que se registra hereda los encuentros y pilotos guardados antes del login. Los documentos previos quedan sueltos (sin campaña) y se siguen abriendo desde los módulos sin `?campaign=`.

API: `POST /api/auth/{register,login,logout}` · `GET /api/auth/me` · `GET /api/rulesets` · `GET|POST /api/campaigns` · `POST /api/campaigns/join` · `GET /api/campaigns/:id` · `GET /api/campaigns/:id/pilots[/:pilotId]` · `GET /api/campaigns/:id/pregens` · `POST /api/campaigns/:id/{assign-pilot,claim-pregen}`. Los endpoints de encuentros, pilotos y roster aceptan `?campaign=<id>`.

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

## Limitaciones conocidas
- Sin autenticación ni permisos (puerto `AuthProvider` listo, implementación local).
- Sitreps: 20 de Enhanced Combat (incluye las versiones actualizadas de Control, Escort, Extraction, Gauntlet y Holdout), Recon del Core Rulebook y Basic Combat del ejemplo. Entornos: los 20 de Enhanced Combat y Extreme Cold del ejemplo (texto parcial); faltan los entornos del Core.
- No modela unidades de 4 (Legionnaires), reglas de grupo (Squad) ni la activación compartida de Spec Ops.
- La interfaz es mínima (sin framework); no hay edición de mapa ni combate (fases siguientes).
- Fase 2: un solo loadout por mecha; no se modelan Bonds (KTB), organizaciones ni el reparto de reallocations al subir de LL (se edita directamente); el prototipo de Engineer y otras armas configurables se muestran con su perfil base.
