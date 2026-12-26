# Auditoría de habilidades — matriz de cobertura

Generado con `npx tsx tools/audit-habilidades.ts`. Fuente de comparación: los paquetes oficiales de Massif (frames y sistemas de PJ: `@massif/lancer-data` 4.0.12, `long-rim-data` 1.2.2, `wallflower-data` 2.1.0, `ktb-data` 1.2.4; idénticos byte a byte a los del repo), el LCP del Core y de Wallflower para NPC, y el texto del Core Rulebook (`/mnt/project-files/knowledge`) para los encabezados de las features de NPC del Core. Los suplementos de NPC sin LCP (Enhanced Combat, IngFlame, OWS, Siren's Song, Dustgrave) se comparan contra los datos ya extraídos y verificados del repo (ver `data/lancer/INDEX.md`).

**Mecánica:** automatizada = código propio · arma / tech = ataque resuelto por el motor · activable = el motor cobra la acción del dato, frecuencia, usos, recarga y calor, y el efecto se aplica con "Efectos…" · pasiva-motor = el motor la aplica por dato (resistencias, inmunidades, bonos) · pasiva-texto = texto que aplica la mesa.
**Estado:** OK · corregido (cambió en esta auditoría) · agregado (faltaba) · pendiente (no existe o no se puede verificar).

| Grupo | Unidades | Habilidades | En combate | OK | Corregido | Agregado | Pendiente | Automatizada | Arma | Tech | Activable | Pasiva-motor | Pasiva-texto | Banderas de movimiento |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Frame | 49 | 210 | 210 | 56 | 59 | 19 | 76 | 12 | 7 | 0 | 62 | 16 | 113 | 12 |
| Sistema PJ | 105 | 173 | 173 | 73 | 78 | 0 | 22 | 6 | 0 | 37 | 98 | 0 | 32 | 21 |
| Clase NPC | 61 | 569 | 569 | 356 | 21 | 0 | 192 | 52 | 96 | 26 | 157 | 12 | 226 | 10 |
| Template NPC | 18 | 167 | 167 | 101 | 12 | 0 | 54 | 7 | 15 | 0 | 26 | 24 | 95 | 1 |

Detalle por grupo: [frames](frames.md) · [sistemas de PJ](sistemas-pj.md) · [clases NPC](npc-clases.md) · [templates NPC](npc-templates.md) · [CSV completo](cobertura.csv).
