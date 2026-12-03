// Utilidades compartidas: sesión, API y contexto de campaña.
import { openSettings, syncSettings } from './i18n.js'
export { t, tg } from './i18n.js'
/** @returns {any} */
export const $ = (s) => document.querySelector(s)
export const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (k === 'class') e.className = v
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v)
    else if (v === true) e.setAttribute(k, '')
    else if (v !== false && v != null) e.setAttribute(k, v)
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)))
  return e
}

export const toLogin = () => { location.href = '/login.html?next=' + encodeURIComponent(location.pathname + location.search) }

export async function api(path, opts) {
  const r = await fetch(path, opts && opts.body !== undefined ? { ...opts, headers: { 'content-type': 'application/json' }, body: JSON.stringify(opts.body) } : opts)
  if (r.status === 401 && !path.startsWith('/api/auth/')) { toLogin(); throw new Error('Sesión vencida') }
  if (r.status === 204) return null
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(j.error || `Error ${r.status}`), { status: r.status, body: j })
  return j
}

/** Devuelve el usuario de la sesión o manda al login. */
export async function requireUser() {
  const r = await fetch('/api/auth/me')
  if (!r.ok) { toLogin(); return new Promise(() => {}) } // la página se va al login: no seguir
  syncSettings() // los ajustes siguen al usuario entre dispositivos
  return (await r.json()).user
}

export async function logout() { await fetch('/api/auth/logout', { method: 'POST' }); location.href = '/login.html' }

/** Muestra el usuario y el botón Salir en la cabecera. */
export function mountUserBadge(user, into = document.querySelector('header')) {
  into.append(h('div', { class: 'user-badge' }, h('a', { href: '/compendium.html', class: 'mini-link', title: 'Compendio de contenido y reglas' }, 'Compendio'), h('a', { href: '/account.html', class: 'mini-link', title: 'Tu cuenta y seguridad' }, user.displayName), h('button', { class: 'mini', id: 'btn-settings', title: 'Tema e idiomas', onclick: () => openSettings() }, 'Ajustes'), h('button', { class: 'mini', onclick: logout }, 'Salir')))
}

export const campaignParam = () => new URLSearchParams(location.search).get('campaign')
/** Agrega ?campaign= (o &campaign=) a una ruta de la API si hay campaña activa. */
export const withCampaign = (path, id = campaignParam()) => id ? path + (path.includes('?') ? '&' : '?') + 'campaign=' + encodeURIComponent(id) : path

/**
 * Prepara la cabecera de un módulo de ruleset (Encounter Builder, Character Manager) dentro de una campaña:
 * enlace de vuelta, enlaces de navegación con la campaña y ocultar lo que el rol no puede usar.
 */
export async function mountModuleHeader() {
  const user = await requireUser()
  const id = campaignParam(), nav = document.querySelector('.nav')
  let campaign = null
  if (id) {
    campaign = await api('/api/campaigns/' + encodeURIComponent(id))
    nav.prepend(h('a', { href: '/campaign.html?id=' + encodeURIComponent(id), class: 'back' }, '← ' + campaign.name))
    for (const a of /** @type {NodeListOf<HTMLAnchorElement>} */ (nav.querySelectorAll('a[href$=".html"]:not(.back)'))) a.href = withCampaign(a.getAttribute('href'), id)
    if (campaign.role !== 'gm') nav.querySelector('a[href^="index.html"]')?.remove()
  } else nav.prepend(h('a', { href: '/home.html', class: 'back' }, '← Inicio'))
  mountUserBadge(user)
  return { user, campaign }
}
