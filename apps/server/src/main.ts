import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { buildApp } from './app'
import { scheduleBackups } from './backup'
import { loadConfig } from './config'
import { lanAddresses } from './lan'

const cfg = loadConfig()
const storage = createSqliteStorage(cfg.dbPath, { blobDir: cfg.blobDir })
const { app } = await buildApp({ storage, logger: false, trustProxy: cfg.trustProxy, secureCookies: cfg.secureCookies, rateLimit: cfg.rateLimit, port: cfg.port })
if (cfg.backups.enabled) scheduleBackups({ storage, dir: cfg.backups.dir, blobDir: cfg.blobDir, keep: cfg.backups.keep, everyHours: cfg.backups.everyHours })
await app.listen({ port: cfg.port, host: cfg.host })
console.log(`VTT listo. Base de datos: ${cfg.dbPath}`)
console.log(`  Local:  http://localhost:${cfg.port}`)
for (const url of lanAddresses(cfg.port)) console.log(`  Red:    ${url}`)
if (cfg.backups.enabled) console.log(`  Backups: ${cfg.backups.dir} (cada ${cfg.backups.everyHours} h, se guardan ${cfg.backups.keep})`)
