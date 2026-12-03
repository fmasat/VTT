/** Direcciones de la red local del servidor y QR para entrar desde un teléfono o tablet. */
import type { FastifyInstance } from 'fastify'
import { networkInterfaces } from 'node:os'
import QRCode from 'qrcode'

export function lanAddresses(port: number): string[] {
  const out: string[] = []
  for (const list of Object.values(networkInterfaces()))
    for (const i of list ?? []) if (i.family === 'IPv4' && !i.internal) out.push(`http://${i.address}:${port}`)
  return out
}

export function registerLan(app: FastifyInstance, deps: { port?: number }) {
  /** Para la pantalla de campaña: a qué direcciones conectarse y su QR (con el código de campaña si se pasa). */
  app.get('/api/server/lan', async (req) => {
    const q: any = req.query ?? {}
    const code = String(q.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
    const port = deps.port ?? (Number(String(req.headers.host ?? '').split(':')[1]) || 3000)
    const path = code ? `/home.html?join=${code}` : '/home.html'
    const addresses = await Promise.all(lanAddresses(port).map(async base => ({ url: base + path, qr: await QRCode.toString(base + path, { type: 'svg', margin: 1, width: 180 }) })))
    return { addresses }
  })
}
