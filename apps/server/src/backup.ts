/**
 * Backups locales: una carpeta por copia con la base (copia consistente vía la API de backup de SQLite)
 * y las imágenes (`assets/`). Se guardan las últimas `keep` copias.
 * Con Supabase este módulo deja de usarse (Storage.backup es opcional).
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Storage } from '@vtt/core'

export interface BackupOptions { storage: Storage; dir: string; blobDir?: string; keep?: number; now?: () => Date }

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
export const BACKUP_PREFIX = 'vtt-'

export async function runBackup(o: BackupOptions): Promise<string> {
  if (!o.storage.backup) throw new Error('Este almacenamiento no admite backups locales')
  const target = join(o.dir, `${BACKUP_PREFIX}${stamp((o.now ?? (() => new Date()))())}`)
  mkdirSync(target, { recursive: true })
  await o.storage.backup(join(target, 'vtt.sqlite'))
  if (o.blobDir && existsSync(o.blobDir)) cpSync(o.blobDir, join(target, 'assets'), { recursive: true })
  pruneBackups(o.dir, o.keep ?? 14)
  return target
}

/** Borra las copias más viejas y deja `keep`. */
export function pruneBackups(dir: string, keep: number) {
  if (!existsSync(dir)) return []
  const all = readdirSync(dir).filter(n => n.startsWith(BACKUP_PREFIX)).sort()
  const old = all.slice(0, Math.max(0, all.length - Math.max(1, keep)))
  for (const n of old) rmSync(join(dir, n), { recursive: true, force: true })
  return old
}

/** Copia al arrancar y después cada `everyHours`. Devuelve una función para detenerlo. */
export function scheduleBackups(o: BackupOptions & { everyHours?: number; log?: (msg: string) => void }) {
  const log = o.log ?? console.log
  const run = () => runBackup(o).then(p => log(`Backup creado: ${p}`)).catch(e => log(`Backup falló: ${e.message}`))
  void run()
  const t = setInterval(run, Math.max(1, o.everyHours ?? 24) * 3600_000)
  t.unref()
  return () => clearInterval(t)
}
