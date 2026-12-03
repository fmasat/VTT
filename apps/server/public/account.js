// Cuenta: verificación en dos pasos (TOTP) con códigos de recuperación.
import { $, h, api, requireUser, mountUserBadge } from './session.js'
const user = await requireUser()
mountUserBadge(user)
const body = $('#tfa-body')
const err = (m) => h('p', { class: 'form-err', role: 'alert' }, m)

async function render() {
  const st = await api('/api/auth/2fa')
  if (!st.enabled) {
    body.replaceChildren(h('p', {}, 'Estado: ', h('strong', {}, 'desactivada')), h('button', { class: 'primary', onclick: setup }, 'Activar'))
    return
  }
  const pw = h('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Contraseña' }), code = h('input', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 12, 'aria-label': 'Código' })
  const out = h('div')
  body.replaceChildren(h('p', {}, 'Estado: ', h('strong', {}, 'activa'), ` · quedan ${st.recoveryLeft} códigos de recuperación`),
    h('h3', {}, 'Desactivar'), h('label', {}, 'Contraseña', pw), h('label', {}, 'Código de la app o de recuperación', code), out,
    h('button', { class: 'danger', onclick: async () => { try { await api('/api/auth/2fa/disable', { method: 'POST', body: { password: pw.value, code: code.value } }); render() } catch (e) { out.replaceChildren(err(e.message)) } } }, 'Desactivar'))
}
async function setup() {
  let s
  try { s = await api('/api/auth/2fa/setup', { method: 'POST' }) } catch (e) { body.append(err(e.message)); return }
  const code = h('input', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, 'aria-label': 'Código de 6 dígitos' }), out = h('div')
  body.replaceChildren(
    h('ol', {}, h('li', {}, 'Escaneá el QR con tu app de autenticación (o cargá la clave a mano).'), h('li', {}, 'Escribí el código de 6 dígitos que muestra la app.')),
    h('img', { src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s.qr), alt: 'QR para la app de autenticación', width: 200, height: 200, class: 'qr' }),
    h('p', { class: 'small' }, 'Clave: ', h('code', {}, s.secret.replace(/(.{4})/g, '$1 ').trim())),
    h('label', {}, 'Código', code), out,
    h('button', { class: 'primary', onclick: async () => {
      try {
        const r = await api('/api/auth/2fa/enable', { method: 'POST', body: { code: code.value.trim() } })
        body.replaceChildren(h('p', {}, h('strong', {}, 'Listo: la verificación en dos pasos está activa.')),
          h('p', {}, 'Guardá estos códigos de recuperación en un lugar seguro. Cada uno sirve una sola vez si perdés el teléfono; no se vuelven a mostrar.'),
          h('pre', { class: 'recovery' }, r.recoveryCodes.join('\n')), h('button', { onclick: render }, 'Ya los guardé'))
      } catch (e) { out.replaceChildren(err(e.message)) }
    } }, 'Activar'))
}
render().catch(e => body.replaceChildren(err(e.message)))
