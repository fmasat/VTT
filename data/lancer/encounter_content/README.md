# encounter_content — Enhanced Combat (secciones 1 a 6)

Contenido para el Encounter Builder, extraído del texto de EnCombat.pdf (Drive).

| Archivo | Contenido |
|---|---|
| `sitreps.json` | 21 Sitreps (20 de Enhanced Combat + Recon del Core; Control, Escort, Extraction, Gauntlet y Holdout se mantienen en la versión actualizada de Enhanced Combat con `core_equivalent`): complejidad, resumen, condiciones de victoria, fuerzas enemigas, despliegue, refuerzos y reglas especiales (texto verbatim) |
| `bonus_objectives.json` | 20 objetivos secundarios: integración narrativa, reglas, éxito y fallo (texto verbatim) |
| `special_npcs/` | 7 NPC específicos (Demolition Target, Behemoth, Train, Scout Craft, Contract Killer, Supreme Leader, Artillery Emplacement) en formato clase/features |
| `environmental_effects.json` | 20 efectos ambientales: integración narrativa, reglas especiales (texto verbatim) y templates que mencionan |
| `liquids.json` | 9 líquidos con texto de reglas y efectos estructurados (terreno difícil, daño por ronda, condiciones) |
| `pendientes_encounter_content.csv` | Dudas y decisiones abiertas |

## Campos estructurados de cada Sitrep
- `enemy_forces.size_multiplier_of_normal_encounter {min,max}`, `deployed_fraction`, `reserve_fraction`, `optional_reserve_fraction_of_initial_force`: derivados a mano del texto; el texto original queda en `enemy_forces.text`.
- `reinforcements.per_round {min,max}`, `first_round`, `last_round`: derivados a mano; el texto original queda en `reinforcements.text`.
- `related_npc_ids`: NPC específicos que menciona el texto.
- La complejidad (`low`, `medium`, `high`) y la tabla d20 salen del libro. Tamaño de mapa sugerido: entre 20x20 y 40x40 (en `_meta`).

## NPC específicos
- `restricted_use`: solo para su Sitrep u objetivo. `_raw_stats`: valores impresos no numéricos (X, "-", "25(+5)").
- El Behemoth incluye `auxiliary_node_features` (opciones de nodo auxiliar).

## Notas de efectos ambientales y líquidos
- Metavault (efecto 20): los 20 sub-efectos están en `sub_effect_table.entries` (`roll`, `name`, `short_summary`, `detail`). La interfaz muestra la tabla durante el combate y cada fila abre su detalle. `short_summary` es un resumen editorial propio; `detail` es el texto original.
- En `liquids.json`, `effects[]` se estructuró a mano desde el texto (`damage`, `conditions`, `clear_heat`); `rules_text` conserva el original. Todos los líquidos limitan sus efectos especiales a 1/round.
