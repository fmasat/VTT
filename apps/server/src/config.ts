/**
 * Configuración por variables de entorno. Valores por defecto pensados para la red local;
 * para publicar en internet ver DEPLOY.md.
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const flag = (v: string | undefined, def: boolean) => (v === undefined || v === '' ? def : /^(1|true|yes|si|sí|on)$/i.test(v))
const num = (v: string | undefined, def: number) => (Number.isFinite(Number(v)) && v !== '' && v !== undefined ? Number(v) : def)

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const dbPath = env.VTT_DB ?? fileURLToPath(new URL('../../../storage/vtt.sqlite', import.meta.url))
  return {
    port: num(env.PORT, 3000),
    host: env.HOST ?? '0.0.0.0',
    dbPath,
    blobDir: env.VTT_ASSETS ?? join(dirname(dbPath), 'assets'),
    /** Detrás de un proxy inverso (Caddy, Nginx): usar la IP y el protocolo que informa el proxy. */
    trustProxy: flag(env.VTT_TRUST_PROXY, false),
    /** Fuerza la cookie `Secure` (cuando el sitio se sirve por HTTPS). */
    secureCookies: flag(env.VTT_SECURE_COOKIES, false),
    rateLimit: flag(env.VTT_RATE_LIMIT, true),
    backups: {
      enabled: flag(env.VTT_BACKUPS, true),
      dir: env.VTT_BACKUP_DIR ?? join(dirname(dbPath), 'backups'),
      keep: num(env.VTT_BACKUP_KEEP, 14),
      everyHours: num(env.VTT_BACKUP_HOURS, 24)
    }
  }
}
export type VttConfig = ReturnType<typeof loadConfig>
