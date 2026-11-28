/**
 * Perfil de mapa de Lancer para el Map Engine del Core.
 * Fuente: Lancer Core Rulebook (páginas impresas entre corchetes en el PDF).
 * Las marcas solo etiquetan celdas; sus efectos los aplicará el Rules Engine (Fase 4).
 */
import type { MapProfile } from '@vtt/core'

const CRB = 'Lancer Core Rulebook'

export const LANCER_MAP_PROFILE: MapProfile = {
  rulesetId: 'lancer',
  marks: [
    { id: 'soft_cover', name: 'Cobertura blanda', short: 'CB', color: '#68d391', description: 'Humo, follaje, árboles, muros bajos… +1 dificultad a ataques a distancia contra el objetivo.', source: `${CRB} p. 66 (Cover)` },
    { id: 'hard_cover', name: 'Cobertura dura (suelta)', short: 'CD', color: '#2f855a', description: '+2 dificultad a ataques a distancia; solo si el objetivo está adyacente y es de SIZE igual o menor. Para muros y edificios usá Estructura sólida: esta marca queda para casos sueltos (algo que cubre pero no bloquea).', source: `${CRB} p. 66 (Cover)` },
    { id: 'difficult', name: 'Terreno difícil', short: 'TD', color: '#d69e2e', description: 'Cada casilla de terreno difícil cuesta dos de movimiento.', source: `${CRB} p. 62 (Difficult and Dangerous Terrain)` },
    { id: 'dangerous', name: 'Terreno peligroso', short: 'TP', color: '#e53e3e', description: 'Al entrar por primera vez en la ronda o terminar el turno ahí: chequeo de ENGINEERING; si falla, 5 de daño (tipo según el peligro). Una vez por ronda.', source: `${CRB} p. 62 (Difficult and Dangerous Terrain)` },
    { id: 'obstruction', name: 'Obstrucción (sin cobertura)', short: 'OB', color: '#2d3748', description: 'Bloquea el paso: no se puede entrar en el hex. También frena el movimiento involuntario. Se puede saltar si es a ras del suelo (pozos, grietas); volar y teletransportarse la ignoran. Para muros y edificios usá Estructura sólida.', source: `${CRB} p. 62 (Obstruction, Involuntary Movement) y p. 63 (Jumping, Flight, Teleportation)` },
  ],
  zoneTypes: [
    { id: 'adz', name: 'Zona de despliegue aliada', short: 'ADZ', color: '#3182ce', description: 'Punto de inicio de los PJ y NPC aliados, salvo que se indique otra cosa.', source: `${CRB} p. 266 (Sitreps, Key Terms)` },
    { id: 'edz', name: 'Zona de despliegue enemiga', short: 'EDZ', color: '#c53030', description: 'Punto de inicio de los NPC hostiles.', source: `${CRB} p. 266 (Sitreps, Key Terms)` },
    { id: 'cz', name: 'Zona de control', short: 'CZ', color: '#d69e2e', description: 'Área que hay que defender o controlar.', source: `${CRB} p. 266 (Sitreps, Key Terms)` },
    { id: 'ez', name: 'Zona de extracción', short: 'EZ', color: '#38a169', description: 'Lugar al que los PJ deben llegar para cumplir ciertos objetivos.', source: `${CRB} p. 266 (Sitreps, Key Terms)` },
    { id: 'iz', name: 'Zona de ingreso', short: 'IZ', color: '#805ad5', description: 'Punto de inicio de los refuerzos hostiles.', source: `${CRB} p. 266 (Sitreps, Key Terms)` },
    { id: 'objective', name: 'Objetivo', short: 'OBJ', color: '#dd6b20', description: 'Objeto o persona que los jugadores deben alcanzar e interactuar.', source: `${CRB} p. 266 (Sitreps, Key Terms)` }
  ],
  elevation: { enabled: true, min: -20, max: 20, unit: 'casillas', source: `${CRB} pp. 59 y 63 (SIZE es también altura; trepar y caer se miden en casillas). Representar la altura como número por celda es decisión de diseño.` },
  structure: {
    enabled: true, max: 20, name: 'Estructura sólida', short: '■', color: '#4a5568',
    description: 'Muro, edificio o roca: objeto sólido de altura n (en hexes). Bloquea el paso a quien sea de SIZE ≤ n; da cobertura dura a quien esté adyacente y sea de SIZE ≤ n; corta la línea de visión salvo para quien sea de SIZE ≥ n (puede disparar por encima). Comparar la altura con el SIZE es una decisión de diseño del proyecto. Si se destruye, se borra del hex.',
    source: `${CRB} p. 62 (Obstruction), p. 66 (Cover), p. 59 (SIZE)`,
    stats: 'EVASION 5 · 10 HP por sección de SIZE 1 · ARMOR 0 por defecto (roca sólida 1–2; búnker, mamparo o casco 3–4). El GM puede omitir esto para el entorno (p. ej. romper un muro con un chequeo de HULL).',
    statsSource: `${CRB} p. 67 (Objects and Damage)`
  },
  grid: {
    allowed: ['hex'],
    defaults: { type: 'hex', orientation: 'pointy', cellSize: 50, cols: 30, rows: 20, scale: { value: 1, unit: 'hex' } },
    showScale: false,
    source: `${CRB} p. 59: distancias, alcances y áreas se miden en casillas (hexágonos o cuadrados).`,
    recommendedMaxSide: { cells: 40, source: `${CRB} p. 266: la mayoría de los sitreps asume un mapa más o menos rectangular de no más de ~40 casillas en su lado más largo.` }
  },
  notes: ['Solo grilla hexagonal y medición en hexes, sin equivalencia en pies o metros: decisión del proyecto (el manual admite hex o cuadrada).']
}
