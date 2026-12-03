/**
 * Segundo factor opcional con códigos TOTP (RFC 6238, compatibles con Google Authenticator, Aegis, 1Password…).
 * Sin dependencias: HMAC-SHA1 de node:crypto. Al pasar a Supabase se reemplaza por su MFA sin tocar los módulos.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function base32Encode(buf: Buffer) {
  let bits = 0, value = 0, out = ''
  for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5 } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}
export function base32Decode(s: string) {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, '')
  let bits = 0, value = 0; const out: number[] = []
  for (const ch of clean) { value = (value << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8 } }
  return Buffer.from(out)
}

export const newTotpSecret = () => base32Encode(randomBytes(20))

/** Código de 6 dígitos para el paso de 30 s que contiene `time` (ms). */
export function totpCode(secret: string, time = Date.now(), step = 30) {
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(time / 1000 / step)))
  const mac = createHmac('sha1', base32Decode(secret)).update(counter).digest()
  const off = mac[mac.length - 1] & 15
  const n = ((mac[off] & 127) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3]
  return String(n % 1_000_000).padStart(6, '0')
}

/** Acepta el código del paso actual y de los vecinos (±30 s por desfasaje de reloj). */
export function verifyTotp(secret: string, code: string, time = Date.now()) {
  const c = String(code ?? '').replace(/\s/g, '')
  if (!/^\d{6}$/.test(c)) return false
  for (const d of [-1, 0, 1]) { const ok = totpCode(secret, time + d * 30_000); if (timingSafeEqual(Buffer.from(ok), Buffer.from(c))) return true }
  return false
}

export const otpauthUri = (secret: string, account: string, issuer = 'VTT') =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`

/** Códigos de recuperación (uso único): se muestran una vez; se guarda solo su hash. */
export function newRecoveryCodes(n = 8) {
  const codes = Array.from({ length: n }, () => base32Encode(randomBytes(6)).slice(0, 10).replace(/(.{5})/, '$1-'))
  return { codes, hashes: codes.map(hashRecovery) }
}
export const hashRecovery = (code: string) => createHash('sha256').update(String(code).toUpperCase().replace(/[^A-Z2-7]/g, '')).digest('hex')
