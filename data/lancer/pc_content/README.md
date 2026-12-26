# pc_content — contenido de creación de PJ (Fase 2)

Datos oficiales en formato LCP/COMP-CON, tomados de los paquetes npm publicados por Massif Press (licencia GPL-3.0). Son el mismo contenido que los LCP de cada producto. Cada carpeta tiene un `_manifest.json` con paquete, versión y fecha.

| Carpeta | Paquete | Frames | Armas | Sistemas | Mods | Talentos | Otros |
|---|---|---|---|---|---|---|---|
| `lancer_core/` | @massif/lancer-data 4.0.12 (Core, julio 2020) | 29 | 85 | 124 | 8 | 29 | 30 core bonuses, 22 skills, 20 backgrounds, 37 equipo de piloto, 40 reservas, 67 tags, 5 fabricantes, `rules.json` |
| `long_rim/` | @massif/long-rim-data 1.2.2 | 6 | 11 | 25 | 2 | 2 | — |
| `wallflower/` | @massif/wallflower-data 2.1.0 | 5 | 6 | 11 | — | 1 | 7 equipo de piloto, 10 reservas |
| `ktb/` | @massif/ktb-data 1.2.4 | 4 | 4 | 9 | — | 2 | 1 tag, 8 bonds |
| `solstice_rain/` | solstice-rain-1.0.0.lcp (subido por el usuario) | 1 | 2 | 3 | — | 2 | 10 reservas |
| `dustgrave/` | @massif/dustgrave-data 1.4.0 (**parcial**) | — | — | 1 | — | — | Solo Armament Redundancy (Dustgrave.pdf p. 72) |

Los frames variantes de Enhanced Combat (sección 9) se convierten al formato de frame al importar (`variantToFrame`, en `packages/lancer/src/importer.ts`) y quedan en el rango II de la licencia del frame base.

## Verificación contra el PDF (Core Rulebook)
- Everest (p. 118) y Raleigh (p. 144): estadísticas idénticas.
- Tabla de armaduras de piloto (p. 110): Light, Assault, Heavy, Mobility y Stealth idénticas.
- Reglas de creación (`rules.json`) contra las p. 18-19, 28, 32 y 34: coinciden (pilot HP 6 + GRIT, Evasion 10, E-Def 10, Speed 4; armadura máxima 4; 2 armas, 1 armadura y 3 equipos de piloto).
- Ejemplo de Taro Oda en LL0 (p. 36): el Everest da exactamente HP 14, Repair Cap 6 y SP 6.

## Contradicción resuelta
El ejemplo de Taro Oda en LL3 (p. 37) no cuadra con el bloque del Raleigh (p. 144). Decisión del usuario: **priorizar siempre el bloque del frame** frente a ejemplos del libro.

## Bonds (KTB)
`ktb/bonds.json`: los 8 bonds tal como vienen en el paquete (ideales, preguntas, poderes con `veteran`, `master`, `frequency` y `prerequisite`).
- **Texto oficial que se valida:** el prerrequisito del poder master (cuatro poderes del bond, incluido el veteran) y el del veteran (poderes de otro bond: con dos o más propios, dos veces como máximo).
- **Comportamiento de COMP/CON (BondController), no verificado con el libro de KTB, que no está en la biblioteca:** poderes por LL (1 hasta LL4, 3 hasta LL9, 5 desde LL10, más las selecciones ganadas), XP 0–8 que se canjea por una selección, stress 0–máximo (8 por defecto) y burdens de 4, 6 y 10 segmentos (hasta tres). En la app solo avisan y todo se puede editar a mano.

## No incluido
- Dustgrave: frames Störtebeker y Viceroy, 7 armas, otros 3 sistemas, talentos, core bonus, equipo exótico, reservas y entornos.
- Statuses de KTB, organizaciones y sitreps de `lancer-data` (los de encuentro vienen de Enhanced Combat; los entornos del Core están en `core_rulebook/environmental_effects.json`).
