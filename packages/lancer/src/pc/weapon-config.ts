/**
 * Armas configurables. Se detectan por los datos oficiales, no por id:
 * - `tg_set_max_uses`: los usos LIMITED salen de una tirada (p. ej. "1d6+2"); el jugador la hace o la escribe.
 * - Texto "choose a new weapon type" (Prototype Weapon, licencia Engineer): tipo de arma y, con él, THREAT 1 (melee) o RANGE 10.
 * - Texto "Tweaked Optics" (Prototype Weapon II y III): dos mejoras a elegir.
 */
export const WEAPON_TYPES = ['Melee', 'CQB', 'Rifle', 'Cannon', 'Launcher', 'Nexus']
export const PROTOTYPE_TWEAKS = [
  { id: 'optics', name: 'Tweaked Optics', text: '+1 Accuracy en los ataques.' },
  { id: 'computer', name: 'Tweaked Computer', text: 'El arma es SMART.' },
  { id: 'shielding', name: 'Stripped reactor shielding', text: 'Por 2 de calor, ataca como CONE 3, LINE 5 o BLAST 1 a RANGE 10 (a distancia) o BURST 1 (melee).' }
]

export interface WeaponConfigSpec { weaponTypes?: string[]; dice?: string; tweaks?: { options: typeof PROTOTYPE_TWEAKS; choose: number } }

export function weaponConfigSpec(d: any): WeaponConfigSpec | null {
  if (!d) return null
  const tags: any[] = d.tags ?? d.profiles?.[0]?.tags ?? []
  const effect = String(d.effect ?? '')
  const spec: WeaponConfigSpec = {}
  if (/choose a new weapon type/i.test(effect)) spec.weaponTypes = WEAPON_TYPES
  if (tags.some(t => t.id === 'tg_set_max_uses')) spec.dice = String(tags.find(t => t.id === 'tg_limited')?.val ?? '')
  if (/Tweaked Optics/i.test(effect)) spec.tweaks = { options: PROTOTYPE_TWEAKS, choose: /choose two/i.test(effect) ? 2 : 1 }
  return Object.keys(spec).length ? spec : null
}

/** Alcance según el tipo elegido (Prototype Weapon): THREAT 1 si es melee, RANGE 10 si no. */
export const prototypeRange = (type: string) => (type === 'Melee' ? [{ type: 'Threat', val: 1 }] : [{ type: 'Range', val: 10 }])
