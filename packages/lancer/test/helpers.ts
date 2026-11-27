import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { fileURLToPath } from 'node:url'
import { LancerCatalog, loadDataset, type UnitInstance } from '../src'

export const DATA = fileURLToPath(new URL('../../../data/lancer', import.meta.url))
let cached: LancerCatalog | undefined
export function catalog() {
  if (cached) return cached
  const storage = createSqliteStorage(':memory:')
  storage.content.upsertMany(loadDataset(DATA))
  cached = new LancerCatalog(storage.content)
  return cached
}
let n = 0
export const unit = (classId: string, o: Partial<UnitInstance> = {}): UnitInstance => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, classId, name: classId, tier: 1, templateIds: [], optionalFeatureIds: [], reinforcement: false, side: 'enemy', ...o
})
