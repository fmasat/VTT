import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { networkInterfaces } from 'node:os'
import { fileURLToPath } from 'node:url'
import { buildApp } from './app'

const port = Number(process.env.PORT ?? 3000)
const host = process.env.HOST ?? '0.0.0.0'
const dbPath = process.env.VTT_DB ?? fileURLToPath(new URL('../../../storage/vtt.sqlite', import.meta.url))
const storage = createSqliteStorage(dbPath)
const { app } = await buildApp({ storage, logger: false })
await app.listen({ port, host })
console.log(`VTT listo. Base de datos: ${dbPath}`)
console.log(`  Local:  http://localhost:${port}`)
for (const list of Object.values(networkInterfaces()))
  for (const i of list ?? []) if (i.family === 'IPv4' && !i.internal) console.log(`  Red:    http://${i.address}:${port}`)
