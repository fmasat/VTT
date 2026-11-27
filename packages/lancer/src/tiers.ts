import type { Tier } from './types'

/** LL 0-4: T1; 5-8: T2; 9-12: T3. En LL 4-5 y 8-9 se permiten tiers adyacentes. Son recomendaciones. */
export function recommendedTiers(ll: number): Tier[] {
  const l = Math.max(0, Math.min(12, Math.floor(ll)))
  if (l === 4 || l === 5) return [1, 2]
  if (l === 8 || l === 9) return [2, 3]
  if (l <= 4) return [1]
  if (l <= 8) return [2]
  return [3]
}
