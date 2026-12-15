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
  source: string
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
  ms_spaceborn_1: { kind: 'move', distance: 3, straight: false, ignoreReactions: false, fly: true, cost: 'quick', note: 'El calor (SIZE + 1) va con "Efectos…".', source: 'Spaceborn EVA (Long Rim)' }
}

export const automationFor = (featureId: string) => AUTOMATIONS[featureId] ?? null
