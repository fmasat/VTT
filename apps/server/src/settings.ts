// Ajustes del usuario: tema, idioma de menús e idioma de juego. Se guardan por usuario (blob) para que lo sigan
// a cualquier dispositivo. Con idioma de juego "es", el contenido del Ruleset (en inglés en los libros) se traduce
// al vuelo en las respuestas de la API y en las vistas del combate, con la traducción propia del proyecto.
import type { FastifyInstance } from 'fastify'
import { buildTranslationMap, translateDeep, type Storage, type TranslationMap } from '@vtt/core'
import { loadTranslations } from '@vtt/lancer'

export interface UserSettings { theme: 'dark' | 'light'; ui: 'es' | 'en'; game: 'es' | 'en' }
export const DEFAULT_SETTINGS: UserSettings = { theme: 'dark', ui: 'es', game: 'es' }
const LANGS = ['es', 'en'], THEMES = ['dark', 'light']

export function registerSettings(app: FastifyInstance, deps: { storage: Storage; httpError: (code: number, msg: string) => Error; datasetDir: string }) {
  const { storage, httpError } = deps
  const key = (uid: string) => `user-settings-${uid}`
  const cache = new Map<string, UserSettings>()
  const settingsOf = (uid: string): UserSettings => {
    let s = cache.get(uid)
    if (!s) {
      const b = storage.blobs.get(key(uid))
      try { s = { ...DEFAULT_SETTINGS, ...(b ? JSON.parse(Buffer.from(b).toString()) : {}) } } catch { s = { ...DEFAULT_SETTINGS } }
      cache.set(uid, s!)
    }
    return s!
  }

  // Contenido original en inglés: solo hace falta el mapa inglés → español. Se carga una vez (y al reimportar).
  let es: TranslationMap = new Map()
  const reload = () => { es = buildTranslationMap(...loadTranslations(deps.datasetDir, 'es')) }
  reload()
  /** Traduce un JSON al idioma de juego del usuario. */
  const forUser = <T>(uid: string | undefined, v: T): T => (uid && settingsOf(uid).game === 'es' ? translateDeep(v, es) : v)

  app.get('/api/me/settings', async (req) => ({ ...settingsOf(req.user.id), saved: !!storage.blobs.get(key(req.user.id)) }))
  app.put('/api/me/settings', async (req) => {
    const b: any = req.body ?? {}, cur = settingsOf(req.user.id)
    const next: UserSettings = {
      theme: b.theme === undefined ? cur.theme : THEMES.includes(b.theme) ? b.theme : (() => { throw httpError(400, 'Tema inválido') })(),
      ui: b.ui === undefined ? cur.ui : LANGS.includes(b.ui) ? b.ui : (() => { throw httpError(400, 'Idioma inválido') })(),
      game: b.game === undefined ? cur.game : LANGS.includes(b.game) ? b.game : (() => { throw httpError(400, 'Idioma inválido') })(),
    }
    storage.blobs.put(key(req.user.id), new Uint8Array(Buffer.from(JSON.stringify(next))))
    cache.set(req.user.id, next)
    return next
  })

  // Respuestas de contenido (catálogo) y de combate: traducidas según el idioma de juego de quien pide. Los datos que
  // el cliente vuelve a guardar (pilotos, encuentros) no pasan por acá, para no persistir texto traducido.
  const TRANSLATED = /^\/api\/(lancer\/|combats\/|pilots\/[^/]+\/sheet(\?|$))/
  app.addHook('preSerialization', async (req, _reply, payload) => {
    if (!req.user || !TRANSLATED.test(req.url)) return payload
    return forUser(req.user.id, payload)
  })

  return { settingsOf, forUser, reload, translationSize: () => es.size }
}
