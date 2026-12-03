/**
 * Autenticación por usuario y contraseña sobre los puertos del Core.
 * Sin dependencias de infraestructura: solo node:crypto y los repositorios.
 * Al pasar a Supabase, este servicio se reemplaza por uno que delega en Supabase Auth
 * (que además resuelve el login con Google) sin tocar los módulos que usan `AuthProvider`.
 */
import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual, type ScryptOptions } from 'node:crypto'
import type { SessionRepository, User, UserRepository } from './index'
import { hashRecovery, verifyTotp } from './totp'

export interface AuthUser { id: string; username: string; displayName: string }
export interface AuthSession { user: AuthUser; token: string; expiresAt: string }

/** Puerto de autenticación que consume el servidor. */
export interface AuthProvider {
  register(input: { username: string; password: string; displayName?: string }): Promise<AuthSession>
  /** Con 2FA activo hace falta `code` (TOTP o código de recuperación); sin él responde 401 con `need2fa`. */
  login(username: string, password: string, code?: string): Promise<AuthSession>
  authenticate(token: string | undefined): AuthUser | undefined
  logout(token: string | undefined): void
}

export class AuthError extends Error {
  constructor(public statusCode: number, message: string, public need2fa = false) { super(message) }
}

export const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/
export const PASSWORD_MIN = 8
const SESSION_DAYS = 30
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 }

/** scrypt asíncrono: no bloquea el event loop mientras se calcula (los combates abiertos siguen respondiendo). */
const scryptAsync = (pw: string, salt: Buffer, len: number, o: ScryptOptions) =>
  new Promise<Buffer>((res, rej) => scrypt(pw, salt, len, o, (err, key) => (err ? rej(err) : res(key))))
const encode = (salt: Buffer, hash: Buffer) => `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return encode(salt, await scryptAsync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }))
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, N, r, p, salt, hash] = stored.split('$')
  if (alg !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64')
  const actual = await scryptAsync(password, Buffer.from(salt, 'base64'), expected.length, { N: Number(N), r: Number(r), p: Number(p) })
  return timingSafeEqual(actual, expected)
}

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

/** Hash ficticio para que un usuario inexistente tarde lo mismo que uno con contraseña incorrecta. */
const DUMMY_HASH = (() => { const salt = randomBytes(16); return encode(salt, scryptSync(randomBytes(12).toString('hex'), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p })) })()

export class PasswordAuth implements AuthProvider {
  constructor(private users: UserRepository, private sessions: SessionRepository, private now: () => Date = () => new Date()) {}

  async register({ username, password, displayName }: { username: string; password: string; displayName?: string }): Promise<AuthSession> {
    const u = String(username ?? '').trim()
    if (!USERNAME_RE.test(u)) throw new AuthError(400, 'El usuario debe tener entre 3 y 32 caracteres: letras, números, punto, guion o guion bajo')
    if (typeof password !== 'string' || password.length < PASSWORD_MIN) throw new AuthError(400, `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres`)
    if (password.length > 200) throw new AuthError(400, 'La contraseña es demasiado larga')
    if (this.users.findByUsername(u)) throw new AuthError(409, 'Ese nombre de usuario ya existe')
    const name = String(displayName ?? '').trim().slice(0, 60) || u
    const passwordHash = await hashPassword(password)
    if (this.users.findByUsername(u)) throw new AuthError(409, 'Ese nombre de usuario ya existe') // otro registro pudo ganar mientras se calculaba el hash
    const user = this.users.create({ username: u, displayName: name, passwordHash })
    return this.openSession(user)
  }

  async login(username: string, password: string, code?: string): Promise<AuthSession> {
    const rec = this.users.findByUsername(String(username ?? '').trim())
    const ok = await verifyPassword(String(password ?? ''), rec?.passwordHash ?? DUMMY_HASH)
    if (!rec || !ok) throw new AuthError(401, 'Usuario o contraseña incorrectos')
    if (!this.checkSecondFactor(rec.id, code)) throw new AuthError(401, code ? 'Código de verificación incorrecto' : 'Ingresá el código de tu app de autenticación', !code)
    return this.openSession(rec)
  }

  /** true si el usuario no tiene 2FA o si el código es válido (un código de recuperación se consume). */
  checkSecondFactor(userId: string, code?: string) {
    const tf = this.users.getTwoFactor(userId)
    if (!tf.enabled || !tf.secret) return true
    if (!code) return false
    if (verifyTotp(tf.secret, code, this.now().getTime())) return true
    const h = hashRecovery(code), i = tf.recovery.indexOf(h)
    if (i < 0) return false
    this.users.setTwoFactor(userId, { ...tf, recovery: tf.recovery.filter((_, j) => j !== i) })
    return true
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
