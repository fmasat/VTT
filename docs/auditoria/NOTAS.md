# Auditoría de habilidades — notas, decisiones e inferencias (2026-12-16)

Leyenda: **[O]** regla oficial (dato/LCP/libro) · **[I]** inferencia del proyecto · **[C]** contradicción a resolver · **[P]** pendiente · **[U]** decisión del usuario.

## Qué se corrigió en el motor
- [O] **Costo de cada acción según el dato oficial** (`packages/lancer/src/combat/abilities.ts`): sistemas de PJ (`actions[].activation`), rasgos de frame (`traits[].actions`), core (`core_system.activation`) y features de NPC (tags de acción del LCP; `Reaction` sin tag = reacción; `Tech` = QUICK/FULL TECH). Antes la interfaz adivinaba con tags que los sistemas de PJ no traen (todo salía como acción rápida) y el CORE POWER se cobraba siempre como rápido (salvo White Witch): 30 de 45 cores tenían mal el costo.
- [O] **Frecuencias**: `1/round`, `2/round`, `1/turn` del dato (`frequency`, `tg_round`, `tg_turn`) y textos que empiezan con "1/round"/"Once per round" se controlan en el servidor.
- [O] **Calor propio** (`tg_heat_self`) se suma al activar el sistema (no al desactivarlo).
- [O] **Techs e INVADE de sistemas de PJ** aparecen en Tech (antes no: no tienen tags); INVADE hace ataque de tech y 2 de calor al impactar (p. 70); aliado dispuesto = éxito automático sin calor. Un FULL TECH ocupa la acción completa.
- [O] **Core**: la parte pasiva se muestra siempre (antes se perdía si había parte activa: 19 frames); duración del CORE POWER según `use` (Encounter = escena, Next Turn = hasta el fin del próximo turno); `active_actions` habilitadas mientras dura; `deactivation` para apagarlo. [I] En cores sin duración (`use` vacío) la acción activa *es* el uso del core (Blackbeard, Monarch, etc.).
- [O] **EFFICIENT** (frames variantes de Enhanced Combat): al terminar la escena en que se usó el core, recupera 1 CP.
- [O] **Resistencias/inmunidades que el LCP solo trae en el texto** (`PASSIVE_DEFENSES` en `build.ts`): solo las incondicionales (Barricade, Scourer, Lobber, Pyro, Veteran, Morningstar, Hornet, Ship, Ultra, Exotic, Spec Ops, Horror, Tempest, Strider). INSULATED del Lancaster (`add_resist`) ahora inmune a Burn. Inmunidad a PRONE/EXPOSED respetada al aplicar el estado.
- [O] **TRIPWIRES** (Seeder): LAY MINES gana RECHARGE 5+.
- [O] **CHAFF** (Grunt): al superar una salvación no recibe daño (ni la mitad).
- [O]+[I] **LEGENDARY** (Veteran): tablas de STRUCTURE y calor tiradas dos veces; [I] la app elige la más favorable.
- [O] Templates: apilado de STRUCTURE/STRESS/HP/activaciones verificado contra el PDF (Elite, Commander, Veteran, Ultra, RPV, Ship, Grunt).

## Verificación de datos
- Frames, sistemas, armas y talentos de PJ: idénticos byte a byte a `@massif/lancer-data` 4.0.12, `long-rim-data` 1.2.2, `wallflower-data` 2.1.0 y `ktb-data` 1.2.4. Ningún frame tiene rasgos, core ni integrados faltantes.
- NPC del Core: encabezados de cada feature (Quick/Full/Protocol/Reaction/Free/1/round/Limited/Recharge) cotejados por script contra el texto del Core Rulebook del proyecto.
- NPC de suplementos sin LCP (EC, IngFlame, OWS, Siren's Song, Dustgrave): comparados con los datos ya extraídos y verificados del repo; **no** se re-cotejó contra los PDF en esta auditoría [P].

## Contradicciones LCP vs libro (resueltas por el usuario, 2026-12-17)
- [U] **RAPID RESPONSE del Sentinel** y **HEADSHOT del Veteran**: el libro dice 1/round y el LCP no traía el tag. Se agregó `tg_round` en `core_rulebook/npc_features.json` (con `_resolutions`).

## Templates homebrew
- [U] **Exoesqueleto** y **Linked** son homebrew del usuario sin texto escrito, y no existen en el código ni en los datos. No se cargan ni se inventan reglas hasta que haya texto.

## Pendientes (ver `cobertura.md`)
- [P] **Pasivas con efecto mecánico que el motor no aplica solo** (marcadas "pendiente" en la matriz): auras, bonos condicionales (adyacencia, alcance, estado), reglas de terreno, etc. Se muestran como texto y las resuelve la mesa; cada una necesita una regla propia.
- [P] **Activables**: el motor cobra la acción, frecuencia, usos, recarga y calor; el efecto (daño, condición, salvación) se aplica revisado con "Efectos…". No es automático de punta a punta.
- [P] **Banderas de movimiento**: habilidades que mueven y atacan sin automatización propia (se usa mover/BOOST + Ataque libre). Lista en la columna Nota de la matriz.
