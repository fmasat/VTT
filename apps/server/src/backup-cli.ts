import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { runBackup } from './backup'
import { loadConfig } from './config'

const cfg = loadConfig()
const storage = createSqliteStorage(cfg.dbPath, { blobDir: cfg.blobDir })
const path = await runBackup({ storage, dir: process.argv[2] ?? cfg.backups.dir, blobDir: cfg.blobDir, keep: cfg.backups.keep })
console.log(`Backup creado: ${path}`)
storage.close()
