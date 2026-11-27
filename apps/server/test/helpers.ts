import type { FastifyInstance, InjectOptions } from 'fastify'

/** Inicia sesión (registra el usuario si no existe) y devuelve un `inject` que manda la cookie. */
export async function login(app: FastifyInstance, username = 'tester', password = 'password123') {
  let r = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username, password } })
  if (r.statusCode === 409) r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } })
  if (r.statusCode >= 300) throw new Error(`login falló: ${r.statusCode} ${r.body}`)
  const cookie = String(r.headers['set-cookie']).split(';')[0]
  return {
    cookie, user: r.json().user, close: () => app.close(),
    inject: (o: string | InjectOptions) => app.inject(typeof o === 'string' ? { url: o, headers: { cookie } } : { ...o, headers: { ...(o.headers ?? {}), cookie } })
  }
}

/** Atajo para los tests previos al login: misma interfaz `inject`, ya autenticada. */
export async function authed(built: { app: FastifyInstance }) { return login(built.app) }
