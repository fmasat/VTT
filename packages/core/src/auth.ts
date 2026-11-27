/**
 * Autenticación por usuario y contraseña sobre los puertos del Core.
 * Sin dependencias de infraestructura: solo node:crypto y los repositorios.
 * Al pasar a Supabase, este servicio se reemplaza por uno que delega en Supabase Auth
 * (que además resuelve el login con Google) sin tocar los módulos que usan `AuthProvider`.
 */
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import type { SessionRepository, User, UserRepository } from './index'

export interface AuthUser { id: string; username: string; displayName: string }
export interface AuthSession { user: AuthUser; token: string; expiresAt: string }

/** Puerto de autenticación que consume el servidor. */
export interface AuthProvider {
  register(input: { username: string; password: string; displayName?: string }): AuthSession
  login(username: string, password: string): AuthSession
  authenticate(token: string | undefined): AuthUser | undefined
  logout(token: string | undefined): void
}

export class AuthError extends Error {
  constructor(public statusCode: number, message: string) { super(message) }
}

export const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/
export const PASSWORD_MIN = 8
const SESSION_DAYS = 30
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 }

export function hashPassword(password: string): string {
  const salt = randomBytes(16)
  const hash = scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p })
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`
}

export function verifyPassword(password: string, stored: string): boolean {
  const [alg, N, r, p, salt, hash] = stored.split('$')
  if (alg !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64')
  const actual = scryptSync(password, Buffer.from(salt, 'base64'), expected.length, { N: Number(N), r: Number(r), p: Number(p) })
  return timingSafeEqual(actual, expected)
}

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

/** Hash ficticio para que un usuario inexistente tarde lo mismo que uno con contraseña incorrecta. */
const DUMMY_HASH = hashPassword(randomBytes(12).toString('hex'))

export class PasswordAuth implements AuthProvider {
  constructor(private users: UserRepository, private sessions: SessionRepository, private now: () => Date = () => new Date()) {}

  register({ username, password, displayName }: { username: string; password: string; displayName?: string }): AuthSession {
    const u = String(username ?? '').trim()
    if (!USERNAME_RE.test(u)) throw new AuthError(400, 'El usuario debe tener entre 3 y 32 caracteres: letras, números, punto, guion o guion bajo')
    if (typeof password !== 'string' || password.length < PASSWORD_MIN) throw new AuthError(400, `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres`)
    if (password.length > 200) throw new AuthError(400, 'La contraseña es demasiado larga')
    if (this.users.findByUsername(u)) throw new AuthError(409, 'Ese nombre de usuario ya existe')
    const name = String(displayName ?? '').trim().slice(0, 60) || u
    const user = this.users.create({ username: u, displayName: name, passwordHash: hashPassword(password) })
    return this.openSession(user)
  }

  login(username: string, password: string): AuthSession {
    const rec = this.users.findByUsername(String(username ?? '').trim())
    const ok = verifyPassword(String(password ?? ''), rec?.passwordHash ?? DUMMY_HASH)
    if (!rec || !ok) throw new AuthError(401, 'Usuario o contraseña incorrectos')
    return this.openSession(rec)
  }

  authenticate(token: string | undefined): AuthUser | undefined {
    if (!token) return undefined
    const s = this.sessions.find(hashToken(token))
    if (!s) return undefined
    if (Date.parse(s.expiresAt) <= this.now().getTime()) { this.sessions.delete(hashToken(token)); return undefined }
    const u = this.users.get(s.userId)
    return u ? pick(u) : undefined
  }

  logout(token: string | undefined) { if (token) this.sessions.delete(hashToken(token)) }

  private openSession(user: User): AuthSession {
    const now = this.now()
    this.sessions.purgeExpired(now.toISOString())
    const token = randomBytes(32).toString('base64url')
    const expiresAt = new Date(now.getTime() + SESSION_DAYS * 86400_000).toISOString()
    this.sessions.create({ tokenHash: hashToken(token), userId: user.id, expiresAt })
    return { user: pick(user), token, expiresAt }
  }
}

const pick = (u: User): AuthUser => ({ id: u.id, username: u.username, displayName: u.displayName })

/** Código de invitación: 6 caracteres sin ambiguos (sin 0/O, 1/I/L). */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export function generateJoinCode(length = 6): string {
  const bytes = randomBytes(length)
  return Array.from(bytes, b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('')
}
export const normalizeJoinCode = (code: unknown) => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
