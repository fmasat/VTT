import type { AbilityAction } from './abilities'
/**
 * Rules Engine de combate — modelo de estado (Ruleset Lancer).
 * Todo el estado es JSON plano: se guarda tal cual en el puerto CombatRepository del Core.
 * Referencias de página: Lancer Core Rulebook, numeración impresa.
 */

export type Side = 'player' | 'hostile'
export type DamageType = 'Kinetic' | 'Explosive' | 'Energy' | 'Burn' | 'Heat'
export const DAMAGE_TYPES: DamageType[] = ['Kinetic', 'Explosive', 'Energy', 'Burn', 'Heat']

/** Condiciones (p. 78): temporales, se quitan con STABILIZE u otros efectos. */
export type ConditionId = 'immobilized' | 'impaired' | 'jammed' | 'lock_on' | 'shredded' | 'slowed' | 'stunned'
export const CONDITIONS: ConditionId[] = ['immobilized', 'impaired', 'jammed', 'lock_on', 'shredded', 'slowed', 'stunned']
/** Estados (p. 77) que se guardan. ENGAGED y DANGER ZONE se calculan (no se guardan). */
export type StatusId = 'exposed' | 'hidden' | 'invisible' | 'prone' | 'shut_down' | 'destroyed' | 'braced' | 'down_and_out'
export const STATUSES: StatusId[] = ['exposed', 'hidden', 'invisible', 'prone', 'shut_down', 'destroyed', 'braced', 'down_and_out']

export interface Condition {
  id: ConditionId
  /** Turno (contador propio del afectado) al final del cual se quita. null = hasta que se quite a mano o por una regla. */
  untilEndOfTurn: number | null
  source?: string
}

export interface Tag { id: string; val?: any }
export interface RangeEntry { type: 'Range' | 'Threat' | 'Blast' | 'Burst' | 'Cone' | 'Line' | string; val: number }
export interface DamageEntry { type: DamageType | 'Variable' | string; val: string | number }

export interface WeaponState {
  key: string
  id: string
  name: string
  /** Tamaño (Auxiliary, Main, Heavy, Superheavy) y tipo (Rifle, Melee, CQB…). */
  size: string
  wtype: string
  mount: string
  tags: Tag[]
  range: RangeEntry[]
  damage: DamageEntry[]
  /** NPC: bonus de ataque y accuracy del tier. PJ: null (usa GRIT + bonos del mecha). */
  attackBonus: number | null
  accuracy: number
  loaded: boolean
  uses: number | null
  maxUses: number | null
  /** NPC: Recharge N+ (p. 281). */
  recharge: number | null
  charged: boolean
  destroyed: boolean
  effect: string
  onHit: string
  damageTypeOptions?: string[]
  integrated?: boolean
}

export interface SystemState {
  key: string
  id: string
  name: string
  kind: 'system' | 'tech' | 'trait' | 'reaction' | 'core' | 'talent'
  effect: string
  tags: Tag[]
  uses: number | null
  maxUses: number | null
  recharge: number | null
  charged: boolean
  destroyed: boolean
  /** NPC: bonus de ataque y accuracy de un tech con ataque. */
  attackBonus?: number | null
  accuracy?: number
  techType?: string
  integrated?: boolean
  /** Acciones que declara el dato oficial (costo, frecuencia, si dependen del core activo). Ver `abilities.ts`. */
  actions?: AbilityAction[]
  /** Calor propio al usarlo (`tg_heat_self`). */
  heatSelf?: number
  /** Core: cuánto dura el CORE POWER activo (`use` del dato). */
  coreDuration?: 'scene' | 'next_turn' | 'instant'
}

export interface CombatStats {
  hp: number; armor: number; evasion: number; edef: number; speed: number; sensors: number; save: number
  /** 0 = sin HEAT CAP: el calor se recibe como daño de energía (p. 67). */
  heatcap: number
  size: number; structure: number; stress: number; repcap: number
  techAttack: number; attackBonus: number
  hull: number; agi: number; sys: number; eng: number
  /** NPC: bonus por tier para Grapple, Ram e Improvised Attack (p. 280). */
  tierBonus: number
}

export interface Combatant {
  /** Variante de arte del token elegida por el GM (sufijo de tokens/npcs/<classId>__<art>.png). */
  art?: string | null
  /** Giro del arte del token en grados (0–359, sentido horario). Solo visual: no cambia la huella ni las reglas. */
  rotation?: number
  id: string
  /** pc = mecha de un jugador; pilot = el piloto a pie (p. 74); drone y object = desplegados (p. 105). */
  kind: 'pc' | 'npc' | 'pilot' | 'drone' | 'object'
  side: Side
  name: string
  /** NPC: nombre del piloto asignado al armarlo en el Encounter Builder (opcional). */
  pilotName?: string
  /** Usuario que lo controla (jugador dueño del piloto). null = el GM. */
  controller: string | null
  /** PJ cedido por el GM durante el combate: además del dueño lo manejan todos los jugadores ('all') o los usuarios listados. */
  shared?: 'all' | string[]
  label: string
  ref: { pilotId?: string; mechId?: string; unitId?: string; classId?: string; tier?: number; templateIds?: string[]; frameId?: string }
  tags: string[]
  stats: CombatStats
  hp: number; heat: number; structure: number; stress: number; repairs: number
  burn: number; overshield: number
  /** CORE POWER disponible (p. 33). */
  cp: boolean
  overchargeCount: number
  statuses: StatusId[]
  conditions: Condition[]
  resist: string[]
  immune: string[]
  weapons: WeaponState[]
  systems: SystemState[]
  /** Celda en el mapa ("c,r") o null si no está colocado. */
  cell: string | null
  /** Refuerzo que todavía no entró en combate. */
  deployed: boolean
  /** Los jugadores lo ven en el mapa y en la lista. */
  revealed: boolean
  /** Algún PJ lo escaneó (SCAN, p. 70): los jugadores ven sus estadísticas completas. */
  scanned: boolean
  activations: number
  turnsThisRound: number
  /** Turnos propios empezados en todo el combate (para condiciones "hasta el fin de su próximo turno"). */
  turnCount: number
  /** Protocolos usados en su turno número `turn` (para no repetirlos al activarlos retroactivamente). */
  protocolsUsed?: { turn: number; names: string[] }
  /** Reacciones usadas desde el inicio de su último turno, y turno global en que reaccionó por última vez. */
  reactionsUsed: string[]
  lastReactionTurn: number | null
  /** BRACE (p. 73): hasta el fin de qué turno propio duran las restricciones y la dificultad para atacarlo. */
  braceUntilTurn: number | null
  /** Bolster (p. 69): +2 accuracy en la próxima tirada de habilidad o salvación hasta el fin de este turno propio. */
  bolsterUntilTurn: number | null
  /** Fusión del reactor: explota al final de este turno propio (p. 81). */
  meltdownAtTurn: number | null
  /** Elecciones pendientes del dueño (System Trauma, p. 80). */
  pendingChoices: { id: string; kind: 'trauma_mount' | 'trauma_system'; note: string }[]
  /** Ronda en la que ya hizo el chequeo de terreno peligroso (una vez por ronda, p. 62). */
  dangerousCheckedRound: number | null
  notes: string
  /**
   * Grupo con reglas de turno propias:
   * - legion: una Unit de 4 Legionnaires (Enhanced Combat, LEGION/COHESION) que juega el turno junta.
   * - specops: personajes con el template SPEC OPS (Dustgrave, COORDINATED CARNAGE): un turno extra compartido por ronda.
   */
  group?: { kind: 'legion' | 'specops'; id: string; commandos?: boolean }
  /** SQUAD (Core p. 323): STRENGTH IN NUMBERS, UNDERSIZE y SPREAD OUT; `disciplined` = el opcional DISCIPLINED. */
  squad?: { disciplined: boolean }
  /** Desplegable de área (RAZOR SWARMS): su arte cubre el área; no ocupa espacio, no bloquea ni traba (decisión de Franco 16/12). */
  overlay?: boolean
  /** Talentos del piloto (PJ), para ofrecer los movimientos que dan (ver moveOptionsFor). */
  talents?: { id: string; rank: number }[]
  /** Usos 1/round de talentos: clave → ronda en que se usó. */
  usedRound?: Record<string, number>
  /** Usos de acciones con frecuencia (1/round, 2/round, 1/turn): clave `sistema#acción` → ronda/turno y cantidad. */
  freqUsed?: Record<string, { at: string; n: number }>
  /** CORE POWER en efecto: hasta el fin de la escena o hasta el fin del turno indicado (`use` del core). */
  coreActive?: { until: 'scene' | number } | null
  /** Personajes nominados: Supersonic, Mimic Mesh (Battlefield Awareness) y Kraul Rifle (arponeado hasta el fin de su próximo turno). */
  marks?: { supersonic?: string; mimic?: string; mimicUntil?: number; kraul?: string; kraulUntil?: number; kraulOffered?: number; /** FERROREACTIVE ARMOR (White Witch): ARMOR ganado en la escena (máx. +6, o +12 con HYPERACTIVE MODE). */ ferro?: number; hyper?: boolean }
  /** Vuelo (p. 63): altura sobre la superficie y si es estacionario (hover). */
  flying?: boolean
  altitude?: number
  hover?: boolean
  /** Piloto ↔ mecha: id del combatiente vinculado (el piloto apunta a su mecha y viceversa). */
  linkId?: string | null
  /** Mecha: el piloto está adentro. Piloto: está montado (no está en el mapa). */
  mounted?: boolean
  /** Piloto que hace JOCKEY sobre este mecha (p. 75). */
  jockeyOn?: string | null
  /** Usos por escena de rasgos y sistemas "1/scene" (la escena = el combate). */
  sceneUses?: Record<string, number>
  /** EJECT ya usado (p. 71): no se puede volver a eyectar hasta una FULL REPAIR. */
  ejected?: boolean
  /** Sección destructible de una estructura del mapa (p. 67): ocupa estas celdas; `breach` = altura del hueco que deja (null = la borra entera). */
  section?: { cells: string[]; breach: number | null }
}

/** Hueco que dejó una sección destruida: sin estructura (height null) o con un hueco de esa altura desde el suelo. */
export interface Breach { id: string; name: string; cells: string[]; height: number | null }

export interface TurnState {
  actorId: string
  /** Número de turno global (sube en cada turno de cualquier combatiente). */
  seq: number
  side: Side
  standardLeft: number
  boostLeft: number
  moved: boolean
  quickUsed: number
  fullUsed: boolean
  /** Acciones tomadas en el turno (no se repiten salvo como acción libre, p. 68). */
  actions: string[]
  techOptions: string[]
  overchargeFree: number
  overcharged: boolean
  disengaged: boolean
  /** Turno restringido por BRACE: una sola acción rápida, sin mover ni sobrecargar. */
  braceRestricted: boolean
  /** KNOCKBACK disponible para este turno: objetivo → casillas (p. 105). */
  knockback: Record<string, number>
  /** Turno de una Unit de Legionnaires: los que faltan, en orden (cada uno resuelve todo antes que el siguiente). */
  unitQueue?: string[]
  /** Afterburners: se habilita al hacer BOOST volando y se consume al tirar. */
  afterburner?: boolean
  /** Blinkspace Jump: alcance tirado (3d6), a la espera de elegir la casilla. */
  blink?: number
}

/** GRAPPLE (p. 69): pares agarrador → agarrado. `larger` = quién cuenta como más grande (empates por HULL). */
/** PINNING SPIRE (White Witch): vínculo witch → objetivo. `sinceTurn` = turnCount de la witch al activarlo. */
export interface Pin { id: string; witchId: string; targetId: string; sinceTurn: number }

export interface Grapple { id: string; attackerId: string; defenderId: string; larger: string | null }

/** Reacciones al empezar a moverse: OVERWATCH (`weaponKeys`) y MOVING TARGET del Archer (`movingTarget`). */
export interface OverwatchOpportunity { combatantId: string; weaponKeys: string[]; movingTarget?: string[] }

export type Pending =
  | { id: string; kind: 'overwatch'; moverId: string; action: any; opportunities: OverwatchOpportunity[] }
  | { id: string; kind: 'brace'; targetId: string; attackerId: string; packet: DamagePacket; label: string }
  /** PREDATORY LOGIC (Witch): quien controla a `actorId` elige el arma de `targetId` y a quién ataca. */
  | { id: string; kind: 'forced_attack'; actorId: string; targetId: string }
  /** Battlefield Awareness (Mimic Mesh): quien protege puede moverse antes de que se resuelva el ataque. */
  | { id: string; kind: 'interrupt'; protectorId: string; targetId: string; attackerId: string; action: any }

export interface DamagePart { type: DamageType; amount: number; ap: boolean }
export interface DamagePacket { parts: DamagePart[]; source: string; attackerId?: string; onHit?: string; /** Ataque de área (LINE, CONE, BURST o BLAST); false = ataque a un objetivo. */ area?: boolean }

export interface LogEntry {
  seq: number
  at: string
  round: number
  actorId?: string
  kind: string
  text: string
  /** Solo lo ve el GM (p. ej. tiradas contra NPC ocultos). */
  gmOnly?: boolean
  rolls?: any
  /** Referencia para la interfaz (p. ej. efectos on hit que se pueden aplicar revisándolos). */
  ref?: any
}

export interface CombatSettings {
  /** Tipo del daño de terreno peligroso (p. 62 deja el tipo al peligro). */
  dangerousDamageType: DamageType
  /** Mostrar a los jugadores los números exactos de los NPC sin escanear. */
  showNpcNumbers: boolean
  /** Tirar automáticamente los chequeos de AGILITY de la explosión de un reactor. */
  autoMeltdownSaves: boolean
  /** Dados: 'auto' los tira el servidor; 'manual' cada uno carga el resultado de sus dados físicos. Por usuario en `manualDice`. */
  manualDice?: string[]
  /** Niebla de guerra para los jugadores (herramienta del GM; ver fog.ts). */
  fog?: boolean
}

export interface MapTemplate { id: string; ownerId: string; pattern: 'Line' | 'Cone' | 'Blast' | 'Burst'; val: number; origin: string; aim: string | null; cells: string[]; color: string; itemId?: string }

export interface CombatState {
  version: 1
  name: string
  phase: 'setup' | 'active' | 'ended'
  round: number
  /** Bando al que le toca elegir el próximo turno. */
  nextSide: Side
  /** Bando del último turno jugado (la ronda siguiente empieza el otro, p. 60). */
  lastSide: Side | null
  turn: TurnState | null
  turnSeq: number
  combatants: Combatant[]
  pending: Pending[]
  grapples?: Grapple[]
  pins?: Pin[]
  /** SUPPRESS (Archer): a quién tiene suprimido cada uno. */
  suppress?: { archerId: string; targetId: string }[]
  /** Plantillas de área puestas en el mapa (compartidas). */
  templates?: MapTemplate[]
  log: LogEntry[]
  logSeq: number
  settings: CombatSettings
  encounterId: string | null
  mapId: string | null
  sitrepId?: string
  /** Efecto ambiental del encuentro (copia del texto oficial; lo ven todos). */
  environment?: { id: string; name: string; text: string; source?: string }
  gmNotes?: string
  /** Secciones de estructura ya destruidas (modifican el mapa solo dentro de este combate). */
  breaches?: Breach[]
  /** Niebla de guerra calculada en cada acción (solo con settings.fog). */
  fog?: { visible: string[]; explored: string[]; seen: string[] }
  /** Ronda en que ya se usó el turno extra de SPEC OPS (o el GM lo descartó). */
  specOpsExtraRound?: number
  /** Objetivo del sitrep: límite de rondas, Victory Points y propuesta de fin (ver objectives.ts). */
  objective?: import('./objectives').CombatObjective
}
