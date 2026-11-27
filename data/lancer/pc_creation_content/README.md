# pc_creation_content — Enhanced Combat, secciones 8 y 9

Contenido para la creación de PJ (Fase 2), extraído del texto de EnCombat.pdf (Drive).

| Archivo | Contenido |
|---|---|
| `reserves.json` | 100 reservas (equipo, habilidades y efectos de un solo uso): nombre, tipo de acción, texto, página |
| `variant_frames.json` | 4 frames variantes (Bligh, Oleander, Habsburg, Salamander): stats, traits, monturas, core system y reglas de adquisición |

## Reglas de reservas
- Se usan 1 vez por misión y se pierden al terminar la misión; los PJ no deben acumularlas.
- Se obtienen por acciones de downtime o como recompensa de objetivos secundarios.

## Variantes de frame
- Se adquieren al rango II de la licencia del frame base, como alternativa excluyente al frame original; el resto del equipo de la licencia no cambia.
- Al subir de LL se puede cambiar entre la variante y la versión base.
- El tag `Efficient` (en `_meta.tags`): al final de cualquier escena en que se use el sistema, se recupera 1 CP.
- Bligh incluye `drone_weapons` estructuradas (las usan sus Swabber Drones, no el mecha).
