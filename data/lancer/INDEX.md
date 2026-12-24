# Lancer NPC data — índice y verificación

Datos de NPC (clases y templates) extraídos de LCP y PDF. Formato basado en el LCP (`npc_classes.json`, `npc_features.json`, `npc_templates.json`), con campos propios que empiezan con `_` o se indican abajo.

| Carpeta | Fuente | Clases | Features (total) | Templates |
|---|---|---|---|---|
| `core_rulebook/` | Core Rulebook (LCP v1.0.5 + PDF) | 33 | 414 | 12 |
| `dustgrave_templates/` | Dustgrave (PDF de templates) | 0 | 32 | 3 |
| `enhanced_combat/` | Enhanced Combat (PDF) | 10 | 91 | 0 |
| `ingflame/` | InGFlame (PDF) | 4 | 47 | 0 |
| `no_room_for_a_wallflower/` | No Room for a Wallflower (LCP v1.0.6 + PDF) | 4 | 44 | 0 |
| `ows/` | OWS (PDF de clase + PDF de template) | 1 | 29 | 1 |
| `sirens_song/` | Siren's Song (PDF completo) | 2 | 28 | 0 |
| `homebrew/` | **Regla casera del GM (no oficial)**: EXOESQUELETO y LINKED, marcados con `_homebrew: true` | 0 | 7 | 2 |

En `core_rulebook/` y `dustgrave_templates/` el archivo de features incluye las features de clases y de templates juntas.

## Contenido de encuentros
Ver `encounter_content/README.md`: 21 Sitreps (incluye Recon del Core), 20 objetivos secundarios, 7 NPC específicos, 20 efectos ambientales y 9 líquidos de Enhanced Combat.

Entornos del Core (tabla ENVIRONMENTS, pp. 278-279): `core_rulebook/environmental_effects.json`, 20 entradas con id de COMP/CON (`env_*`). Texto de `@massif/lancer-data` 4.0.12 cotejado con el PDF del proyecto (orden, nombres y reglas); el PDF imprime los tipos de daño como íconos y el dato oficial los trae en texto. Los ids viejos por nombre (p. ej. `Extreme Cold`) se resuelven al nuevo id.

## Contenido de creación de PJ (Fase 2)
- `pc_content/README.md`: frames, armas, sistemas, mods, talentos, core bonuses, skills, backgrounds, equipo de piloto, reservas y tags del Core, Long Rim, Wallflower, KTB y Solstice Rain (paquetes oficiales de Massif), con su verificación contra el PDF.
- `pc_creation_content/README.md`: 100 reservas y 4 frames variantes de Enhanced Combat (secciones 8 y 9).

## Convenciones
- **Prioridad de datos:** LCP primero; la tabla de poder del ejemplo no es fiable.
- **`power`:** en centésimas (100 = 1 NPC estándar). Clases sin dato = 100 (Tempest = 300, decisión del usuario); templates sin dato = 20. Potencia de una unidad = (power de la clase + Σ power de templates) / 100.
- **Valores por tier en tags:** string `"{a/b/c}"` (convención del LCP), p. ej. `tg_reliable` = `"{2/3/4}"`.
- **Recargas:** homogeneizadas a `N+` (1d6).
- **Daño variable:** `damage_type_choice: "at_creation"` + `damage_type_options`; el tipo se elige al crear el NPC.
- **Daño por fórmula:** `damage[].formula` con valores `null` y `rounding: "up"` (Executioner's Blade). Regla general: redondear hacia arriba salvo regla específica.
- **`_source`:** archivo origen, página impresa, página del PDF y método de verificación. **`_resolutions`:** decisiones tomadas por el usuario y cómo se aplicaron. **`_notes`:** observaciones de la fuente.
- Las clases extraídas de PDF llevan `info.flavor` vacío; solo se cargó `tactics`.

## Verificación
- LCP (Core, Wallflower): estadísticas por tier, nombres de features y daño de armas contrastados con el PDF; las diferencias se resolvieron con el usuario.
- PDF sin LCP: estadísticas contrastadas automáticamente con el texto; íconos de daño y área decodificados y confirmados con la imagen de página.
- Phantasm (sistemas opcionales, p. 71): tomados del texto de Drive de EnCombat.pdf.

## Alcance no cargado
- Enhanced Combat: cargado completo (secciones 1 a 9).

## Pendientes abiertos
Ninguno abierto. El `power` del Tempest quedó en 300 (decisión del usuario, 2026-12-03).
