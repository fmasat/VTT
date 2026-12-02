/**
 * Rasgos que se resuelven como una acción compuesta (mover + atacar).
 * Cada entrada cita el texto del rasgo; lo que el texto no dice queda marcado como INFERENCIA.
 */
export interface ChargeAutomation {
  kind: 'charge'
  /** Distancia: SPEED del NPC o un número fijo. */
  distance: 'speed' | number
  /** "in a straight line": solo en una de las 6 direcciones del hex. */
  straight: boolean
  /** "ignoring reactions and engagement": no provoca OVERWATCH ni se frena al quedar ENGAGED. */
  ignoreReactions: boolean
  /** Arma con la que ataca (por nombre). */
  weapon: RegExp
  /** random_adjacent: un personaje adyacente al azar, hostil o aliado · choose: el que elija el controlador. */
  target: 'random_adjacent' | 'choose'
  /** Se puede usar estando destruido (efecto al ser destruido). */
  onDestroyed?: boolean
  /** Costo si el rasgo no trae etiqueta de acción. */
  cost?: 'quick' | 'full' | 'free'
  source: string
}

export const AUTOMATIONS: Record<string, ChargeAutomation> = {
  // "moves spaces equal to their Speed in a straight line, ignoring reactions and engagement, then attacks a random adjacent character – hostile or allied – with the Chain Axe." (Quick Action, Recharge 5+)
  npcf_avalanche_charge_berserker: { kind: 'charge', distance: 'speed', straight: true, ignoreReactions: true, weapon: /chain axe/i, target: 'random_adjacent', source: 'BERSERKER · AVALANCHE CHARGE (NPC, Core Rulebook)' },
  // "moves spaces equal to Speed in a straight line, ignoring reactions and engagement, then attacks a target within Range with the Ram Cannon." (Quick Action, Recharge 5+)
  npcf_charge_cataphract: { kind: 'charge', distance: 'speed', straight: true, ignoreReactions: true, weapon: /ram cannon/i, target: 'choose', source: 'CATAPHRACT · CHARGE (NPC, Core Rulebook)' },
  // "When the Brute is destroyed it first moves up to 5 spaces and performs a single attack using its Meaty Fist." INFERENCIA: lo dispara el GM al destruirlo; sin costo; el texto no dice que ignore reacciones.
  encombat_inhibitor_chip_brute: { kind: 'charge', distance: 5, straight: false, ignoreReactions: false, weapon: /meaty fist/i, target: 'choose', onDestroyed: true, cost: 'free', source: 'Brute · Inhibitor Chip (Enhanced Combat)' }
}

export const automationFor = (featureId: string) => AUTOMATIONS[featureId] ?? null
