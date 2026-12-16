/**
 * Rasgos que se resuelven como una acción compuesta (mover + atacar).
 * Cada entrada cita el texto del rasgo; lo que el texto no dice queda marcado como INFERENCIA.
 */
export interface ChargeAutomation {
  /** charge: mueve y ataca con un arma · move: mueve y después sigue el resto del efecto (lo aplica quien juega con "Efectos…"). */
  kind: 'charge' | 'move'
  /** Distancia: SPEED del personaje o un número fijo. */
  distance: 'speed' | number
  /** Suma de distancia si el personaje tiene otro rasgo (p. ej. SUPERIOR RAM del Breacher). */
  bonus?: { feature: string; add: number }
  /** "in a straight line": solo en una de las 6 direcciones del hex. */
  straight: boolean
  /** "ignoring reactions and engagement": no provoca OVERWATCH ni se frena al quedar ENGAGED. */
  ignoreReactions: boolean
  /** Teletransporte: cualquier casilla libre dentro de la distancia, sin camino. */
  teleport?: boolean
  /** Vuela durante este movimiento (línea recta por encima de todo; si debe aterrizar lo resuelve el GM). */
  fly?: boolean
  /** El destino tiene que estar en línea de visión. */
  los?: boolean
  /** Es un BOOST otorgado: SLOWED no puede (p. 78) y se pierde HIDDEN (p. 69). */
  boost?: boolean
  /** El texto dice "may/can move" dentro de un efecto más grande: se puede omitir el movimiento. */
  optional?: boolean
  /** Arma con la que ataca (por nombre), solo en `charge`. */
  weapon?: RegExp
  /** random_adjacent: un personaje adyacente al azar, hostil o aliado · choose: el que elija el controlador. */
  target?: 'random_adjacent' | 'choose'
  /** Se puede usar estando destruido (efecto al ser destruido). */
  onDestroyed?: boolean
  /** Costo si el rasgo no trae etiqueta de acción. none: lo dispara un evento (lo usa quien lo controla o el GM). */
  cost?: 'quick' | 'full' | 'free' | 'protocol' | 'reaction' | 'none'
  /** Estado que gana al terminar el movimiento (p. ej. PROWL: Hidden). */
  after?: { status?: 'hidden' | 'invisible' }
  /** Lo que el texto pide y la app no controla (lo decide la mesa). */
  note?: string
  /** Mueve a aliados en vez de a quien lo usa: se elige el aliado y se lo reposiciona antes de seguir el turno. */
  ally?: { count: number; los?: boolean; sensors?: boolean; boost?: boolean; self?: boolean }
  /** Reposicionar: destino especial o distancia por dados; se gasta la acción y se elige cualquier casilla libre. */
  reposition?: boolean
  source: string
  /** Atravesar personajes de igual SIZE o menor (Unstoppable Force). */
  passThrough?: boolean
}

export const AUTOMATIONS: Record<string, ChargeAutomation> = {
  // "moves spaces equal to their Speed in a straight line, ignoring reactions and engagement, then attacks a random adjacent character – hostile or allied – with the Chain Axe." (Quick Action, Recharge 5+)
  npcf_avalanche_charge_berserker: { kind: 'charge', distance: 'speed', straight: true, ignoreReactions: true, weapon: /chain axe/i, target: 'random_adjacent', source: 'BERSERKER · AVALANCHE CHARGE (NPC, Core Rulebook)' },
  // "moves spaces equal to Speed in a straight line, ignoring reactions and engagement, then attacks a target within Range with the Ram Cannon." (Quick Action, Recharge 5+)
  npcf_charge_cataphract: { kind: 'charge', distance: 'speed', straight: true, ignoreReactions: true, weapon: /ram cannon/i, target: 'choose', source: 'CATAPHRACT · CHARGE (NPC, Core Rulebook)' },
  // "When the Brute is destroyed it first moves up to 5 spaces and performs a single attack using its Meaty Fist." INFERENCIA: lo dispara el GM al destruirlo; sin costo; el texto no dice que ignore reacciones.
  encombat_inhibitor_chip_brute: { kind: 'charge', distance: 5, straight: false, ignoreReactions: false, weapon: /meaty fist/i, target: 'choose', onDestroyed: true, cost: 'free', source: 'Brute · Inhibitor Chip (Enhanced Combat)' },

  // ---- Movimiento otorgado (kind 'move'): al usar el rasgo se entra en modo mover con esta distancia, sin gastar el
  // movimiento estándar; después se sigue con el resto del texto. "moves X spaces" se toma como "hasta X" (INFERENCIA).
  // NPC · Core Rulebook
  // "The Specter moves spaces equal to Speed, then becomes Hidden. This movement ignores engagement and doesn't provoke reactions." (Quick)
  npcf_prowl_specter: { kind: 'move', distance: 'speed', straight: false, ignoreReactions: true, after: { status: 'hidden' }, source: 'SPECTER · PROWL (NPC, Core Rulebook)' },
  // "teleports to a free space within line of sight and range 50." (Quick, Recharge 5+)
  npcf_step_specter: { kind: 'move', distance: 50, straight: false, ignoreReactions: true, teleport: true, los: true, source: 'SPECTER · STEP (NPC, Core Rulebook)' },
  npcf_step_operator: { kind: 'move', distance: 50, straight: false, ignoreReactions: true, teleport: true, los: true, source: 'OPERATOR · STEP (NPC, Core Rulebook)' },
  // "flies to a space in line of sight and range 50 so impossibly fast that it counts as teleportation." (Full)
  npcf_supersonic_hornet: { kind: 'move', distance: 50, straight: false, ignoreReactions: true, teleport: true, los: true, source: 'HORNET · SUPERSONIC (NPC, Core Rulebook)' },
  // "1/round, as a quick action, the Ace can fly spaces equal to Speed in any direction, automatically dealing … damage to one character below or adjacent to the path taken."
  npcf_strafe_ace: { kind: 'move', distance: 'speed', straight: false, ignoreReactions: false, fly: true, cost: 'quick', note: 'El daño al personaje debajo o al lado del camino se aplica con "Efectos…".', source: 'ACE · STRAFE (NPC, Core Rulebook)' },
  // Reacción: "flying 6 spaces in any direction and causing the attack to miss. This movement ignores engagement and does not provoke reactions."
  npcf_barrel_roll_ace: { kind: 'move', distance: 6, straight: false, ignoreReactions: true, fly: true, cost: 'reaction', note: 'El ataque que lo disparó falla: el GM lo deshace o no lo aplica.', source: 'ACE · BARREL ROLL (NPC, Core Rulebook)' },
  // "The Assassin flies 6 spaces in any direction but must land on a surface. When they land, adjacent characters … Agility save or … Prone." (Quick)
  npcf_leap_assassin: { kind: 'move', distance: 6, straight: false, ignoreReactions: false, fly: true, note: 'Tiene que aterrizar sobre una superficie; la salvación de los adyacentes va con "Efectos…".', source: 'ASSASSIN · LEAP (NPC, Core Rulebook)' },
  // Reacción: "The Bastion can move to an adjacent space and take the damage instead."
  npcf_fearless_defender_bastion: { kind: 'move', distance: 1, straight: false, ignoreReactions: false, cost: 'reaction', note: 'El daño lo recibe el Bastion en lugar del aliado (lo aplica el GM).', source: 'BASTION · FEARLESS DEFENDER (NPC, Core Rulebook)' },
  // "moves up to 6 spaces in a straight line, ignoring engagement and passing through … spaces occupied by other characters. Obstructions … take … damage" (Quick, Recharge 6+); SUPERIOR RAM: +4 espacios
  npcf_breach_ram_breacher: { kind: 'move', distance: 6, bonus: { feature: 'npcf_superior_ram_breacher', add: 4 }, straight: true, ignoreReactions: true, note: 'Atravesar personajes y romper obstrucciones lo resuelve el GM (la app frena el camino ante obstáculos).', source: 'BREACHER · BREACH RAM (NPC, Core Rulebook)' },
  // "moves up to 8 spaces in a straight line. Pick a character … passed through or ended adjacent to; … Hull save … grappled" (Full, Recharge 6+)
  npcf_impale_cataphract: { kind: 'move', distance: 8, straight: true, ignoreReactions: false, note: 'La salvación y el GRAPPLE del personaje elegido van con "Efectos…" / GRAPPLE.', source: 'CATAPHRACT · IMPALE (NPC, Core Rulebook)' },
  // "moves spaces equal to Speed in a straight line, ignoring reactions and engagement and moving freely through spaces occupied by other characters." (Quick, Recharge 5+)
  npcf_rampage_monstrosity: { kind: 'move', distance: 'speed', straight: true, ignoreReactions: true, note: 'Atravesar personajes y sus salvaciones los resuelve el GM.', source: 'MONSTROSITY · RAMPAGE (NPC, Core Rulebook)' },
  // "Enemies within Burst 2 … Hull save … The Pyro then flies 5 spaces in any direction, but must land after completing that move." (Quick, Recharge 5+)
  npcf_explosive_jet_pyro: { kind: 'move', distance: 5, straight: false, ignoreReactions: false, fly: true, note: 'El BURST 2 es desde donde estaba antes de volar: elegí los objetivos en "Efectos…".', source: 'PYRO · EXPLOSIVE JET (NPC, Core Rulebook)' },
  // Reacción: "… Burst 1 … The Mercenary then moves spaces equal to Speed in any direction. This movement ignores engagement and doesn't provoke reactions."
  npcf_last_word_mercenary: { kind: 'move', distance: 'speed', straight: false, ignoreReactions: true, cost: 'reaction', note: 'El BURST 1 es desde donde estaba antes de moverse.', source: 'MERCENARY · LAST WORD (NPC, Core Rulebook)' },
  // "Once per round, the Monstrosity can Boost during its turn as a free action."
  npcf_swift_monstrosity: { kind: 'move', distance: 'speed', straight: false, ignoreReactions: false, boost: true, cost: 'free', source: 'MONSTROSITY · SWIFT (NPC, Core Rulebook)' },
  // "Once per turn, at any point during the Operator's turn, they may Boost as a free action."
  npcf_skirmisher_operator: { kind: 'move', distance: 'speed', straight: false, ignoreReactions: false, boost: true, cost: 'free', source: 'OPERATOR · SKIRMISHER (NPC, Core Rulebook)' },
  // Reacciones "An enemy character in line of sight moves." → "may Boost"
  npcf_rapid_response_ace: { kind: 'move', distance: 'speed', straight: false, ignoreReactions: false, boost: true, cost: 'reaction', source: 'ACE · RAPID RESPONSE (NPC, Core Rulebook)' },
  npcf_rapid_response_archer: { kind: 'move', distance: 'speed', straight: false, ignoreReactions: false, boost: true, cost: 'reaction', source: 'ARCHER · RAPID RESPONSE (NPC, Core Rulebook)' },
  npcf_rapid_response_sentinel: { kind: 'move', distance: 'speed', straight: false, ignoreReactions: false, boost: true, cost: 'reaction', note: 'Se usa después del movimiento enemigo.', source: 'SENTINEL · RAPID RESPONSE (NPC, Core Rulebook)' },
  npcf_lead_the_charge_ultra: { kind: 'move', distance: 'speed', straight: false, ignoreReactions: false, boost: true, cost: 'none', note: 'Reacción sin límite por ronda.', source: 'ULTRA · LEAD THE CHARGE (NPC, Core Rulebook)' },
  // NPC · suplementos
  // Dustgrave: "may move up to 4 spaces as a protocol."
  dustgrave_quadruped_horror: { kind: 'move', distance: 4, straight: false, ignoreReactions: false, cost: 'protocol', source: 'Horror · Quadruped (Dustgrave)' },
  // Reacción (pierde todo el Overshield): "may immediately move up to its speed, ignoring Engagement and Reactions."
  encombat_evasive_action_amplifier: { kind: 'move', distance: 'speed', straight: false, ignoreReactions: true, cost: 'reaction', source: 'Amplifier · Evasive Action (Enhanced Combat)' },
  // "Whenever the Nosferatu is missed by an attack it may immediately move 2 spaces. It ignores Engagement and Reactions"
  encombat_twitch_movement_nosferatu: { kind: 'move', distance: 2, straight: false, ignoreReactions: true, cost: 'none', source: 'Nosferatu · Twitch Movement (Enhanced Combat)' },
  // Reacción (un hostil entra en la Danger Zone): "may immediately Boost towards them."
  encombat_heat_seeking_nosferatu: { kind: 'move', distance: 'speed', straight: false, ignoreReactions: false, boost: true, cost: 'reaction', note: 'Hacia el personaje que lo disparó.', source: 'Nosferatu · Heat Seeking (Enhanced Combat)' },
  // "When Cook Off triggers, the Lobber first moves spaces equal to its Speed, ignoring reactions and engagement."
  ingflame_witness_me_lobber: { kind: 'move', distance: 'speed', straight: false, ignoreReactions: true, cost: 'none', note: 'Se usa cuando se dispara Cook Off, antes de su efecto.', source: 'Lobber · Witness Me! (IngFlame)' },
  // "The Lurker teleports to a SHROUD ZONE within line of sight." (Quick)
  'nrfaw-npc_npcf_umbral_shift_lurker': { kind: 'move', distance: 99, straight: false, ignoreReactions: true, teleport: true, los: true, note: 'El destino tiene que ser una SHROUD ZONE.', source: 'Lurker · Umbral Shift (No Room for a Wallflower)' },
  // Reacción (inicio de cualquier turno): "The Strider may move its SPEED in spaces."
  'nrfaw-npc_npcf_skirmisher_kit_reposition_strider': { kind: 'move', distance: 'speed', straight: false, ignoreReactions: false, cost: 'reaction', source: 'Strider · Reposition (No Room for a Wallflower)' },
  // "When the Strider swaps kits, they can move spaces equal to their SPEED as a free action."
  'nrfaw-npc_npcf_hustle_strider': { kind: 'move', distance: 'speed', straight: false, ignoreReactions: false, cost: 'none', source: 'Strider · Hustle (No Room for a Wallflower)' },
  // Reacción: "The Avenger may move 3 spaces directly toward the attacker."
  'nrfaw-npc_npcf_mimic_mesh_avenger': { kind: 'move', distance: 3, straight: false, ignoreReactions: false, cost: 'reaction', note: 'Directo hacia el atacante.', source: 'Avenger · Mimic Mesh (No Room for a Wallflower)' },
  // "… deals … to an adjacent piece of terrain … They may move 2 spaces before or after using this system." (Quick)
  ows_battering_ram_marine: { kind: 'move', distance: 2, straight: false, ignoreReactions: false, optional: true, note: 'El texto permite moverse antes o después: la app lo hace antes.', source: 'Marine · Battering Ram (OWS)' },
  // "… smoke within range 5, and may immediately Boost into it as a free action." (Quick, Recharge 5+)
  ows_smokescreen_mbt: { kind: 'move', distance: 'speed', straight: false, ignoreReactions: false, boost: true, optional: true, note: 'Hacia el área de humo.', source: 'MBT · Smokescreen (OWS)' },
  // PJ · rasgos de frame y sistemas que aparecen en el dock de combate
  // Sunzi, Slip: "1/round, the Sunzi can teleport 2 spaces as a free action."
  'mf_sunzi_Slip': { kind: 'move', distance: 2, straight: false, ignoreReactions: true, teleport: true, cost: 'free', source: 'Sunzi · Slip (Long Rim)' },
  // Nelson, Skirmisher: "After attacking, the Nelson can immediately move 1 space in any direction … ignores engagement and doesn't provoke reactions."
  'mf_nelson_Skirmisher': { kind: 'move', distance: 1, straight: false, ignoreReactions: true, cost: 'none', note: 'Después de atacar. Con Perpetual Momentum Drive activo son 4 espacios (sumalo el GM).', source: 'Nelson · Skirmisher (Core Rulebook)' },
  // Atlas, Jäger Dodge: "1/round, when you take damage from a larger character, gain RESISTANCE … and move 3 spaces in any direction as a reaction. This ignores engagement …"
  'mf_atlas_Jäger Dodge': { kind: 'move', distance: 3, straight: false, ignoreReactions: true, cost: 'reaction', note: 'La RESISTANCE a ese daño la aplica el GM.', source: 'Atlas · Jäger Dodge (Long Rim)' },
  // Reactive Weave: "when you Brace, you become Invisible until the end of your next turn and may immediately move spaces equal to your Speed."
  ms_reactive_weave: { kind: 'move', distance: 'speed', straight: false, ignoreReactions: false, optional: true, cost: 'none', after: { status: 'invisible' }, note: 'Se usa al hacer BRACE.', source: 'Reactive Weave (Core Rulebook)' },
  // Spaceborn EVA: "shunt power into this component to fly 3 spaces and take Heat equal to your mech's Size + 1" (Quick)
  // ---- Reposicionar (distancia por dados o destino especial: el jugador o el GM elige la casilla; se gasta la acción)
  // "teleports into a space occupied by another character within line of sight and range 15 …" (Full)
  npcf_telefrag_operator: { kind: 'move', distance: 15, straight: false, ignoreReactions: true, reposition: true, note: 'Elegí una casilla al lado del personaje objetivo; la salvación y el daño van con "Efectos…".', source: 'OPERATOR · TELEFRAG (NPC, Core Rulebook)' },
  // Reacciones del Parallel: se teletransporta al espacio de uno de sus ecos
  ingflame_revert_parallel: { kind: 'move', distance: 99, straight: false, ignoreReactions: true, reposition: true, cost: 'reaction', note: 'Al espacio de uno de sus ecos (el eco se destruye).', source: 'Parallel · Revert (IngFlame)' },
  ingflame_achronal_response_parallel: { kind: 'move', distance: 99, straight: false, ignoreReactions: true, reposition: true, cost: 'reaction', note: 'Al espacio del eco; después hace SKIRMISH como parte de la reacción (usá Ataque libre).', source: 'Parallel · Achronal Response (IngFlame)' },
  ingflame_deathwalker_parallel: { kind: 'move', distance: 99, straight: false, ignoreReactions: true, reposition: true, cost: 'none', note: 'Al inicio de su turno vuelve en su eco con 1 HP (ajustá el HP a mano).', source: 'Parallel · Deathwalker (IngFlame)' },
  // Phantasm: cambia de lugar con un holograma
  encombat_reposition_phantasm: { kind: 'move', distance: 99, straight: false, ignoreReactions: true, reposition: true, note: 'Al lugar de un holograma; mové el holograma a donde estaba.', source: 'Phantasm · Reposition (Enhanced Combat)' },
  encombat_holo_decoys_phantasm: { kind: 'move', distance: 99, straight: false, ignoreReactions: true, reposition: true, cost: 'none', note: 'Si el atacante falla la salvación: al lugar de un holograma en SENSORS.', source: 'Phantasm · Holo Decoys (Enhanced Combat)' },
  // PJ: Exposed Singularity (reacción, teletransporte 1d6), Pursue Prey (tantos espacios como el KNOCKBACK), Lich
  ms_singularity_motivator: { kind: 'move', distance: 99, straight: false, ignoreReactions: true, reposition: true, cost: 'reaction', note: 'Teletransporte a una casilla libre a 1d6 (tirá el d6 y contá).', source: 'Singularity Motivator · Exposed Singularity (Long Rim)' },
  'mf_caliban_Pursue Prey': { kind: 'move', distance: 99, straight: false, ignoreReactions: false, reposition: true, cost: 'none', note: 'Tantos espacios como el KNOCKBACK, hacia el mismo objetivo por el camino más directo.', source: 'Caliban · Pursue Prey (Core Rulebook)' },
  'mf_lich_Soul Vessel': { kind: 'move', distance: 99, straight: false, ignoreReactions: true, reposition: true, cost: 'reaction', note: 'Vuelve al SOUL VESSEL.', source: 'Lich · Soul Vessel (Long Rim)' },
  'mf_lich_Immortal': { kind: 'move', distance: 99, straight: false, ignoreReactions: true, reposition: true, cost: 'reaction', note: 'Vuelve al SOUL VESSEL con HP completo, sin calor, 1 STRUCTURE y 1 STRESS (ajustalo a mano).', source: 'Lich · Immortal (Long Rim)' },

  // ---- Mueven a un aliado: se lo elige y se lo reposiciona antes de seguir el turno
  // "One allied character within line of sight of the Commander may Boost." (Protocol, 1/round)
  npcf_quick_march_commander: { kind: 'move', distance: 'speed', straight: false, ignoreReactions: false, ally: { count: 1, los: true, boost: true }, source: 'COMMANDER · QUICK MARCH (NPC, Core Rulebook)' },
  // "Choose an allied character in sensors and Line of Sight, they may immediately Boost." (Quick)
  encombat_special_onwards_supreme_leader: { kind: 'move', distance: 'speed', straight: false, ignoreReactions: false, ally: { count: 1, los: true, sensors: true, boost: true }, source: 'Supreme Leader · Onwards! (Enhanced Combat)' },
  // Reacción: "may teleport one allied character within Sensors 5 spaces in any direction."
  npcf_blip_mirage: { kind: 'move', distance: 5, straight: false, ignoreReactions: true, teleport: true, cost: 'reaction', ally: { count: 1, sensors: true }, source: 'MIRAGE · BLIP (NPC, Core Rulebook)' },
  // "They may teleport up to two allied characters within Sensors, moving them 5 spaces in any direction"
  npcf_glitch_scanners_mirage: { kind: 'move', distance: 5, straight: false, ignoreReactions: true, teleport: true, ally: { count: 2, sensors: true }, source: 'MIRAGE · GLITCH SCANNERS (NPC, Core Rulebook)' },
  // Reacción: "… the Mirage's ally … may teleport up to 5 spaces in the direction of their choice."
  npcf_multiplicity_mirage: { kind: 'move', distance: 5, straight: false, ignoreReactions: true, teleport: true, cost: 'reaction', ally: { count: 1, los: true }, note: 'Solo si el atacante falla la salvación; la inmunidad la aplica el GM.', source: 'MIRAGE · MULTIPLICITY (NPC, Core Rulebook)' },
  // "it and affected allied characters may immediately Boost towards the enemy character closest to them."
  encombat_heroic_charge_crusader: { kind: 'move', distance: 'speed', straight: false, ignoreReactions: false, cost: 'none', ally: { count: 12, boost: true, self: true }, note: 'Incluido el Crusader; hacia el enemigo más cercano a cada uno.', source: 'Crusader · Heroic Charge (Enhanced Combat)' },
  // "Any Thralls in the Necromancer's sensor range immediately Boost." (Quick)
  encombat_command_the_horde_necromancer: { kind: 'move', distance: 'speed', straight: false, ignoreReactions: false, ally: { count: 12, sensors: true, boost: true }, note: 'Solo Thralls.', source: 'Necromancer · Command the Horde (Enhanced Combat)' },
  // "teleport any allied character within Range 3 of a Climate Node to a free space within Range 3 of another node." (Quick)
  sirenssong_blankspace_metafold_transferal_tempest: { kind: 'move', distance: 99, straight: false, ignoreReactions: true, reposition: true, ally: { count: 1 }, note: 'Desde y hacia RANGE 3 de un Climate Node.', source: 'Tempest · Blankspace Metafold Transferal (Siren\'s Song)' },
  // Swallowtail (Ranger): "When the Swallowtail … Lock On, an allied character in its sensor range and line of sight can move up to its speed as a reaction."
  'mf_swallowtail_alt_swallowtail_ranger_variant_Invigorating Scanners': { kind: 'move', distance: 'speed', straight: false, ignoreReactions: false, cost: 'none', ally: { count: 1, los: true, sensors: true }, note: 'Usa la reacción del aliado.', source: 'Swallowtail (Ranger) · Invigorating Scanners (Long Rim)' },
  ms_spaceborn_1: { kind: 'move', distance: 3, straight: false, ignoreReactions: false, fly: true, cost: 'quick', note: 'El calor (SIZE + 1) va con "Efectos…".', source: 'Spaceborn EVA (Long Rim)' }
}

export const automationFor = (featureId: string) => AUTOMATIONS[featureId] ?? null

// ============================================================ movimientos de talentos, armas y acciones de core
/**
 * Movimientos que dan talentos, efectos de armas "después de atacar" y acciones de core que no tienen botón propio.
 * No hay forma segura de dispararlos solos (dependen de cómo se jugó el turno), así que la app los recuerda y ofrece moverse.
 */
export interface MoveOption {
  key: string
  name: string
  /** Distancia; null = reposicionar libre (dados o destino especial). */
  distance: 'speed' | number | null
  teleport?: boolean; fly?: boolean; straight?: boolean; ignoreReactions?: boolean
  /** Atravesar personajes de igual SIZE o menor e ignorar terreno difícil (Unstoppable Force). */
  passThrough?: boolean
  /**
   * Cuándo se ofrece solo: después de un ataque propio (attack), de un crítico (crit), de un SKIRMISH, antes de un arma
   * aux melee (aux_melee), al hacer BOOST, cuando te falla un ataque (miss), al perder HIDDEN, al pararte de PRONE,
   * o solo desde el dock (manual).
   */
  trigger: 'attack' | 'crit' | 'skirmish' | 'aux_melee' | 'boost' | 'miss' | 'hidden_lost' | 'stand' | 'manual'
  cost: 'free' | 'quick' | 'full' | 'reaction'
  /** Calor al usarlo: 'size+1' o una expresión de dados (se tira con la misma ventana que el daño). */
  heat?: string
  perRound?: boolean
  /** Se usa con su propia acción en vez de elegir casilla directamente (tirada previa). */
  action?: 'afterburners' | 'blinkspace'
  /** Destino: casillas adyacentes al personaje nominado. */
  adjacentTo?: 'supersonic'
  /** Arma que lo habilita (para ofrecerlo solo después de atacar con esa arma). */
  weapon?: string
  /** Hace falta tener nominado a alguien (Supersonic, Mimic Mesh, Kraul Rifle). */
  needsMark?: 'supersonic' | 'mimic' | 'kraul'
  note?: string
  source: string
}
type Src = { talent: string; rank: number } | { weapon: string } | { frame: string } | { system: string }
const MOVE_OPTIONS: (MoveOption & { from: Src })[] = [
  // Talentos (Core Rulebook, pp. 89–99)
  { from: { talent: 't_skirmisher', rank: 2 }, key: 'lockbreaker', name: 'Lockbreaker', distance: 2, ignoreReactions: true, trigger: 'skirmish', cost: 'free', note: 'Antes o después de SKIRMISH (también como reacción, p. ej. OVERWATCH).', source: 'Skirmisher II · Lockbreaker (p. 99)' },
  { from: { talent: 't_hunter', rank: 1 }, key: 'lunge', name: 'Lunge', distance: 3, fly: true, ignoreReactions: true, trigger: 'aux_melee', cost: 'free', perRound: true, note: '1/round, al atacar con un arma AUXILIARY melee: vuela hasta 3 directo hacia el objetivo antes del ataque (se marca en la ventana de ataque).', source: 'Hunter I · Lunge (p. 96)' },
  { from: { talent: 't_ace', rank: 1 }, key: 'acrobatics', name: 'Acrobatics', distance: 2, fly: true, trigger: 'miss', cost: 'reaction', note: 'Volando, cuando un ataque te falla.', source: 'Ace I · Acrobatics (p. 89)' },
  { from: { talent: 't_ace', rank: 2 }, key: 'afterburners', name: 'Afterburners', distance: null, fly: true, trigger: 'boost', cost: 'free', action: 'afterburners', note: 'Al hacer BOOST volando: +1d6 de movimiento y calor igual a la mitad (redondeando hacia arriba).', source: 'Ace II · Afterburners (p. 89)' },
  { from: { talent: 't_ace', rank: 3 }, key: 'supersonic', name: 'Supersonic', distance: null, fly: true, ignoreReactions: true, trigger: 'manual', cost: 'reaction', adjacentTo: 'supersonic', needsMark: 'supersonic', note: 'Al terminar el turno del nominado: volás a una casilla libre adyacente a él.', source: 'Ace III · Supersonic (p. 89)' },
  { from: { talent: 't_juggernaut', rank: 3 }, key: 'unstoppable', name: 'Unstoppable Force', distance: 'speed', straight: true, ignoreReactions: true, passThrough: true, trigger: 'boost', cost: 'free', perRound: true, heat: '1d3+3', note: '1/round al hacer BOOST: tu SPEED en línea recta, 1d3+3 de calor; atravesás personajes de tu SIZE o menor (HULL save o PRONE) e ignorás terreno difícil. Paredes: 20 AP (el GM).', source: 'Juggernaut III · Unstoppable Force (p. 97)' },
  { from: { talent: 't_infiltrator', rank: 3 }, key: 'mastermind', name: 'Mastermind', distance: 'speed', ignoreReactions: true, trigger: 'hidden_lost', cost: 'free', note: 'Al perder HIDDEN: primero la flash bomb a un adyacente (SYSTEMS save o solo ve casillas adyacentes hasta el fin de su próximo turno), después te movés.', source: 'Infiltrator III · Mastermind (p. 97)' },
  { from: { talent: 't_spaceborn', rank: 1 }, key: 'home_void', name: 'Home in the Void', distance: 3, fly: true, trigger: 'manual', cost: 'quick', heat: 'size+1', note: 'Calor igual a SIZE + 1 (se aplica solo).', source: 'Spaceborn I · Home in the Void (Long Rim, según los datos cargados)' },
  { from: { talent: 't_spaceborn', rank: 2 }, key: 'sea_legs', name: 'Sea Legs', distance: 2, trigger: 'stand', cost: 'free', note: 'Al quitarte PRONE.', source: 'Spaceborn II · Sea Legs (Long Rim, según los datos cargados)' },
  // Armas
  { from: { weapon: 'mw_fold_knife' }, key: 'fold_knife', name: 'Fold Knife', distance: 2, teleport: true, trigger: 'crit', weapon: 'mw_fold_knife', cost: 'free', note: 'On Critical Hit: después de que se resuelve el ataque.', source: 'Fold Knife (p. 182)' },
  { from: { weapon: 'mw_terashima_blade' }, key: 'wind_stance', name: 'Wind Stance', distance: 2, ignoreReactions: true, trigger: 'attack', weapon: 'mw_terashima_blade', cost: 'free', note: 'Después de atacar con la Terashima Blade (impacte o no).', source: 'Terashima Blade (Long Rim, según los datos cargados)' },
  { from: { weapon: 'mw_kraul_rifle' }, key: 'kraul', name: 'Kraul Rifle: recoger', distance: 'speed', trigger: 'manual', cost: 'reaction', needsMark: 'kraul', note: 'Reel in: BOOST hacia el arponeado por el camino más directo; después HULL save o PRONE y el efecto termina.', source: 'Kraul Rifle (Long Rim, según los datos cargados)' },
  { from: { system: 'ms_mimic_mesh' }, key: 'mimic_mesh', name: 'Battlefield Awareness', distance: 3, ignoreReactions: true, trigger: 'manual', cost: 'reaction', needsMark: 'mimic', note: 'Cuando un hostil actúa contra el aliado elegido: 3 hacia él por el camino más directo, antes de que se resuelva.', source: 'Mimic Mesh (p. 204)' },
  // Acciones de core sin botón propio
  { from: { frame: 'mf_dusk_wing' }, key: 'hologram_teleport', name: 'Hologram Teleport', distance: 50, teleport: true, trigger: 'manual', cost: 'quick', note: 'Con Hall of Mirrors activo: elegí la casilla de un holograma (los hologramas se marcan a mano). Las explosiones (BURST 1, AGILITY save, 1d6 explosive) se aplican con "Efectos…".', source: 'Dusk Wing · Hall of Mirrors (p. 168)' },
  { from: { frame: 'mf_mourning_cloak' }, key: 'blinkspace_jump', name: 'Blinkspace Jump', distance: null, teleport: true, trigger: 'manual', cost: 'full', action: 'blinkspace', note: 'Acción completa: tirás 3d6 y te teletransportás dentro de ese alcance, sin línea de visión. Casilla ocupada: te quedás y perdés la acción. Triple: desaparecés hasta el descanso.', source: 'Mourning Cloak · Blinkspace Jump (p. 180)' }
]
export function moveOptionsFor(c: { talents?: { id: string; rank: number }[]; weapons: { id: string; destroyed?: boolean }[]; systems: { id: string }[]; ref?: any }): MoveOption[] {
  return MOVE_OPTIONS.filter(o => {
    const f: any = o.from
    if (f.talent) return (c.talents ?? []).some(t => t.id === f.talent && t.rank >= f.rank)
    if (f.weapon) return c.weapons.some(w => w.id === f.weapon && !w.destroyed)
    if (f.system) return c.systems.some(s => s.id === f.system)
    if (f.frame) return c.ref?.frameId === f.frame
    return false
  }).map(({ from, ...o }) => o)
}
