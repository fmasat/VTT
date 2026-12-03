import { $ } from './session.js'
import { openSettings } from './i18n.js'
const next = (() => { const n = new URLSearchParams(location.search).get('next'); return n && n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/login') ? n : '/home.html' })()
// Si ya hay sesión, seguir de largo
fetch('/api/auth/me').then(r => { if (r.ok) location.replace(next) })

let mode = 'login'
const setMode = (m) => {
  mode = m
  $('#tab-login').setAttribute('aria-selected', m === 'login'); $('#tab-register').setAttribute('aria-selected', m === 'register')
  document.querySelectorAll('.reg').forEach((/** @type {HTMLElement} */ e) => e.hidden = m !== 'register')
  $('#password').autocomplete = m === 'login' ? 'current-password' : 'new-password'
  $('#submit').textContent = m === 'login' ? 'Ingresar' : 'Crear cuenta'
  $('#err').textContent = ''
}
$('#tab-login').onclick = () => setMode('login'); $('#tab-register').onclick = () => setMode('register')

$('#form').onsubmit = async (e) => {
  e.preventDefault()
  const username = $('#username').value.trim(), password = $('#password').value
  if (!username || !password) return ($('#err').textContent = 'Completá usuario y contraseña')
  if (mode === 'register' && password !== $('#password2').value) return ($('#err').textContent = 'Las contraseñas no coinciden')
  $('#submit').disabled = true; $('#err').textContent = ''
  try {
    const r = await fetch('/api/auth/' + mode, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password, displayName: $('#displayName').value, ...(mode === 'login' && $('#code2fa').value ? { code: $('#code2fa').value.trim() } : {}) }) })
    const j = await r.json().catch(() => ({}))
    if (j.need2fa) { $('#code-row').hidden = false; $('#code2fa').focus() }
    if (!r.ok) throw new Error(j.error || `Error ${r.status}`)
    location.replace(next)
  } catch (err) { $('#err').textContent = err.message; $('#submit').disabled = false }
}

$('#btn-settings').onclick = () => openSettings({ loggedIn: false })
