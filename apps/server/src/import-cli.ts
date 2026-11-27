import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { fileURLToPath } from 'node:url'
import { DEFAULT_DATASET_DIR, importDataset } from './app'

const dbPath = process.env.VTT_DB ?? fileURLToPath(new URL('../../../storage/vtt.sqlite', import.meta.url))
const storage = createSqliteStorage(dbPath)
const n = importDataset(storage, process.argv[2] ?? DEFAULT_DATASET_DIR)
console.log(`Importados ${n} registros en ${dbPath}`)
storage.close()
