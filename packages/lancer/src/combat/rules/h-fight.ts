/** Motor de combate de Lancer — parte `h-fight` (separado de engine.ts; ver engine.ts para la API). */
import type { CombatContext, CombatViewer } from '@vtt/core'
import { spendOf } from '../abilities'
import { isFullTechOption } from './tech'
import { d3, die, parseDice, rollAccuracy, rollCheck, rollDamage, type Rng } from '../dice'
import { buildDeployed, buildSection, tagOf } from '../build'
import { automationFor } from '../automations'
import { Tactical, alive, cellOf, parse, type Cover } from '../geo'
import { CONDITIONS, STATUSES, type Combatant, type CombatState, type ConditionId, type DamagePacket, type DamagePart, type DamageType, type Pending, type Side, type StatusId, type TurnState, type WeaponState } from '../types'
import { CONDITION_NAMES, Cost, Handler, immuneKnockback, squadBlocks, actor, addStatus, canAct, check, delCond, delStatus, evasionOf, fail, grappling, hasCond, hasStatus, inSensors, onTurn, rooted, spend } from './core'
import { addHeat } from './damage'
import { attackAccuracy, attackAction, deliver } from './attacks'
import { largerOf, pruneGrapples } from './grapple'
import { hyperactive } from './white-witch'
import { guardPinnedCondition, meleeReach, pinHit, pinned } from './pins'
import { techOption } from './tech'

/** Acciones: ataques, tech y sistemas. */
export const H_FIGHT: Record<string, Handler> = {
  attack(r, act) { const c = actor(r, act); attackAction(r, c, act) },
  improvised(r, act) {
    const a = actor(r, act), x = r.get(act.target)
    spend(r, a, 'IMPROVISED ATTACK', 'full', act.force)
    meleeReach(r, a, x, 'IMPROVISED ATTACK (p. 71)')
    const npc = a.kind === 'npc', bonus = npc ? a.stats.tierBonus : a.stats.attackBonus
    const acc = attackAccuracy(r, a, x, null, 'melee', 'none', act.options ?? {})
    const ck = rollCheck(r.rng, bonus, acc.net, `${a.name} → ${x.name} (melee)`), hit = ck.total >= evasionOf(x)
    if (acc.lock) delCond(x, 'lock_on')
    r.log('attack', `${a.name} → ${x.name}: IMPROVISED ATTACK ${ck.total} vs EVASION ${evasionOf(x)} → ${hit ? 'impacta' : 'falla'}`, { actorId: a.id, rolls: ck })
    delStatus(a, 'hidden')
    if (!hit) return
    pinHit(r, a, x)
    // PJ: 1d6 cinético (p. 71). NPC: 3/4/6 según tier (p. 280).
    const amount = npc ? [3, 4, 6][Math.min(3, a.stats.tierBonus) - 1] : rollDamage(r.rng, '1d6', { crit: ck.total >= 20 }).total
    deliver(r, [{ target: x, packet: { parts: [{ type: 'Kinetic', amount, ap: false }], source: `golpe improvisado de ${a.name}`, attackerId: a.id } }])
  },
  ram(r, act) {
    const a = actor(r, act), x = r.get(act.target)
    squadBlocks(r, a, x, 'RAM', act)
    spend(r, a, 'RAM', 'quick', act.force)
    meleeReach(r, a, x, 'RAM (p. 70)')
    if (x.stats.size > a.stats.size) fail('RAM: el objetivo tiene que ser de tu SIZE o menor (p. 70)')
    const bonus = a.kind === 'npc' ? a.stats.tierBonus : a.stats.attackBonus
    const acc = attackAccuracy(r, a, x, null, 'melee', 'none', act.options ?? {})
    const ck = rollCheck(r.rng, bonus, acc.net, `${a.name} → ${x.name} (melee)`), hit = ck.total >= evasionOf(x)
    if (acc.lock) delCond(x, 'lock_on')
    r.log('attack', `${a.name} → ${x.name}: RAM ${ck.total} vs EVASION ${evasionOf(x)} → ${hit ? 'impacta: queda PRONE' : 'falla'}`, { actorId: a.id, rolls: ck })
    delStatus(a, 'hidden')
    if (hit && x.flying) r.log('info', `${x.name} vuela: inmune a PRONE (p. 63).`, { actorId: x.id })
    if (hit) pinHit(r, a, x)
    if (hit && rooted(x)) r.log('info', `${x.name} está ROOTED: no queda PRONE ni puede ser empujado.`, { actorId: x.id })
    if (hit) { if (!x.flying) addStatus(x, 'prone'); if (r.s.turn && !immuneKnockback(x) && !pinned(r, x)) r.s.turn.knockback[x.id] = (r.s.turn.knockback[x.id] ?? 0) + 1 }
  },
  grapple(r, act) {
    const a = actor(r, act), x = r.get(act.target)
    squadBlocks(r, a, x, 'GRAPPLE', act)
    spend(r, a, 'GRAPPLE', 'quick', act.force)
    meleeReach(r, a, x, 'GRAPPLE (p. 69)')
    const bonus = a.kind === 'npc' ? a.stats.tierBonus : a.stats.attackBonus
    const acc = attackAccuracy(r, a, x, null, 'melee', 'none', act.options ?? {})
    const ck = rollCheck(r.rng, bonus, acc.net, `${a.name} → ${x.name} (melee)`), hit = ck.total >= evasionOf(x)
    if (acc.lock) delCond(x, 'lock_on')
    delStatus(a, 'hidden')
    r.log('attack', `${a.name} → ${x.name}: GRAPPLE ${ck.total} vs EVASION ${evasionOf(x)} → ${hit ? 'agarra' : 'falla'}`, { actorId: a.id, rolls: ck })
    if (!hit) return
    pinHit(r, a, x)
    ;(r.s.grapples ??= []).push({ id: `g${r.s.logSeq}`, attackerId: a.id, defenderId: x.id, larger: null })
    const lg = largerOf(r, a, x)
    r.log('info', `GRAPPLE: los dos quedan en enfrentamiento, sin BOOST ni reacciones mientras dure${lg ? `; ${(lg === a ? x : a).name} queda inmovilizado y se mueve con ${lg.name}` : '; mismo SIZE: al inicio de su turno cualquiera puede tirar HULL enfrentado para ver quién cuenta como más grande'} (p. 69).`, { actorId: a.id })
    pruneGrapples(r)   // agarre a distancia (PINNING SPIRE): sin adyacencia no se sostiene
  },
  grapple_end(r, act) {
    const a = actor(r, act); const g = (r.s.grapples ?? []).find(x => x.attackerId === a.id && (!act.target || x.defenderId === act.target))
    if (!g) fail('No está agarrando a nadie')
    spend(r, a, 'terminar GRAPPLE', 'free', act.force)
    r.s.grapples = r.s.grapples!.filter(x => x !== g); r.log('action', `${a.name} suelta a ${r.get(g!.defenderId).name} (acción libre, p. 69).`, { actorId: a.id })
  },
  grapple_break(r, act) {
    const d = actor(r, act); const g = (r.s.grapples ?? []).find(x => x.defenderId === d.id)
    if (!g) fail('No está agarrado')
    spend(r, d, 'soltarse del GRAPPLE', 'quick', act.force)
    const att = r.get(g!.attackerId)
    const x1 = rollCheck(r.rng, d.stats.hull, 0, `${d.name}: HULL para soltarse`), x2 = rollCheck(r.rng, att.stats.hull, 0, `${att.name}: HULL para retener`)
    const ok = x1.total >= x2.total // empate: gana quien inicia el chequeo enfrentado (p. 13)
    if (ok) r.s.grapples = r.s.grapples!.filter(x => x !== g)
    r.log('check', `${d.name} intenta soltarse: HULL ${x1.total} vs ${x2.total} → ${ok ? 'se suelta' : 'sigue agarrado'} (p. 69).`, { actorId: d.id })
  },
  grapple_contest(r, act) {
    const c = actor(r, act); const g = grappling(r, c).find(x => r.get(x.attackerId).stats.size === r.get(x.defenderId).stats.size)
    if (!g) fail('No hay un GRAPPLE entre personajes del mismo SIZE')
    if (!onTurn(r, c) || r.s.turn!.moved || r.s.turn!.actions.length) fail('Se tira al inicio de su turno (p. 69)')
    const o = r.get(g!.attackerId === c.id ? g!.defenderId : g!.attackerId)
    const x1 = rollCheck(r.rng, c.stats.hull, 0, `${c.name}: HULL (GRAPPLE)`), x2 = rollCheck(r.rng, o.stats.hull, 0, `${o.name}: HULL (GRAPPLE)`)
    g!.larger = x1.total >= x2.total ? c.id : o.id
    r.log('check', `GRAPPLE: HULL ${x1.total} vs ${x2.total} → ${r.get(g!.larger).name} cuenta como más grande hasta el próximo chequeo (p. 69).`, { actorId: c.id })
  },

  // ---- tech (p. 69–71, 280)
  tech(r, act) {
    const a = actor(r, act)
    const opts: any[] = Array.isArray(act.options) ? act.options : []
    const full = act.mode === 'full'
    if (!opts.length || opts.length > (full ? 2 : 1)) fail(full ? 'FULL TECH: dos opciones de QUICK TECH o un sistema de FULL TECH' : 'QUICK TECH: una opción')
    if (hasCond(a, 'jammed')) fail(`${a.name} está JAMMED: no puede tomar acciones de tech (p. 78)`)
    // FULL TECH de un sistema: ocupa la acción completa entera (p. 69); un QUICK TECH no alcanza para usarlo
    const fullSys = opts.filter(o => o.option === 'system' && isFullTechOption(a, o))
    if (fullSys.length && (!full || opts.length > 1)) fail('Ese sistema es FULL TECH: usa la acción completa entera (p. 69)')
    // QUICK TECH se puede repetir con otra opción (p. 69): cada opción cuenta como una acción distinta
    spend(r, a, full ? 'FULL TECH' : `QUICK TECH: ${opts[0].option}${opts[0].system ?? ''}`, full ? 'full' : 'quick', act.force)
    for (const o of opts) techOption(r, a, o)
  },

  // ---- otras acciones
  stabilize(r, act) {
    const a = actor(r, act)
    spend(r, a, 'STABILIZE', 'full', act.force)
    if (a.kind === 'npc') {                                       // NPC: calor, EXPOSED y recarga (p. 280)
      a.heat = 0; delStatus(a, 'exposed'); a.weapons.forEach(w => { if (tagOf(w.tags, 'tg_loading')) w.loaded = true })
      return r.log('action', `${a.name}: STABILIZE — limpia el calor y EXPOSED, recarga sus armas LOADING (p. 280).`, { actorId: a.id })
    }
    const done: string[] = []
    if (act.primary === 'repair') {
      if (a.repairs < 1) fail('Sin REPAIRS (p. 82)')
      a.repairs--; a.hp = a.stats.hp; done.push('gasta 1 REPAIR y recupera todo el HP')
    } else { a.heat = 0; delStatus(a, 'exposed'); done.push('enfría: calor a 0 y sin EXPOSED') }
    switch (act.secondary) {
      case 'reload': a.weapons.forEach(w => { if (tagOf(w.tags, 'tg_loading')) w.loaded = true }); done.push('recarga las armas LOADING'); break
      case 'burn': a.burn = 0; done.push('apaga el burn'); break
      case 'condition': { const id = act.condition as ConditionId; if (!hasCond(a, id)) fail('No tiene esa condición'); guardPinnedCondition(r, a, id); delCond(a, id); done.push(`se quita ${CONDITION_NAMES[id]}`); break }
      case 'ally_condition': {
        const b = r.get(act.allyId), id = act.condition as ConditionId
        if (b.side !== a.side || b.id === a.id) fail('Tiene que ser un aliado'); if (r.t.hasMap && !r.t.adjacent(a, b)) fail('El aliado tiene que estar adyacente')
        if (!hasCond(b, id)) fail('El aliado no tiene esa condición'); guardPinnedCondition(r, b, id); delCond(b, id); done.push(`le quita ${CONDITION_NAMES[id]} a ${b.name}`); break
      }
      default: fail('Elegí la segunda opción de STABILIZE (p. 71)')
    }
    r.log('action', `${a.name}: STABILIZE — ${done.join('; ')}.`, { actorId: a.id })
  },
  overcharge(r, act) {
    const a = actor(r, act), t = r.s.turn
    if (a.kind === 'npc') fail('Los NPC no pueden hacer OVERCHARGE (p. 280)')
    if (!t || t.actorId !== a.id) fail(`No es el turno de ${a.name}`)
    if (t!.overcharged) fail('OVERCHARGE: una vez por turno (p. 73)')
    if (t!.braceRestricted || !canAct(a)) fail('No puede hacer OVERCHARGE ahora')
    // 1, 1d3, 1d6 y luego 1d6+4 de calor (p. 73)
    const n = a.overchargeCount, heat = n === 0 ? 1 : n === 1 ? d3(r.rng, 'calor de OVERCHARGE (1d3: tirá d6)') : n === 2 ? die(r.rng, 6, 'calor de OVERCHARGE (1d6)') : die(r.rng, 6, 'calor de OVERCHARGE (1d6+4)') + 4
    a.overchargeCount++; t!.overcharged = true; t!.overchargeFree++
    r.log('action', `${a.name}: OVERCHARGE #${a.overchargeCount} (una acción rápida extra como acción libre).`, { actorId: a.id })
    addHeat(r, a, heat, 'OVERCHARGE')
  },
  hide(r, act) {
    const a = actor(r, act)
    if (r.t.engagedWith(a).length) fail('HIDE: no podés estar en enfrentamiento (p. 69)')
    spend(r, a, 'HIDE', 'quick', act.force)
    const seen = r.t.hasMap ? r.s.combatants.filter(o => o.side !== a.side && alive(o) && o.cell && r.t.sightBetween(o, a).cover === 'none' && r.t.sightBetween(o, a).los) : []
    if (seen.length && !hasStatus(a, 'invisible') && !act.force) fail(`HIDE: ${seen.map(o => o.name).join(', ')} te ve sin cobertura suficiente (p. 69)`)
    addStatus(a, 'hidden'); r.log('action', `${a.name} se oculta (HIDDEN).`, { actorId: a.id })
  },
  search(r, act) {
    const a = actor(r, act), x = r.get(act.target)
    spend(r, a, 'SEARCH', 'quick', act.force)
    if (!hasStatus(x, 'hidden')) fail(`${x.name} no está HIDDEN`)
    if (!inSensors(r, a, x)) fail('SEARCH: el objetivo tiene que estar dentro de SENSORS (p. 70)')
    const s1 = rollCheck(r.rng, a.stats.sys, 0, `${a.name}: SEARCH (SYSTEMS)`), s2 = rollCheck(r.rng, x.stats.agi, 0, `${x.name}: AGILITY contra SEARCH`)
    const ok = s1.total >= s2.total  // empate: gana quien inicia (p. 13)
    if (ok) delStatus(x, 'hidden')
    r.log('check', `${a.name} busca a ${x.name}: SYSTEMS ${s1.total} vs AGILITY ${s2.total} → ${ok ? 'lo encuentra' : 'no lo encuentra'}.`, { actorId: a.id })
  },
  shutdown(r, act) {
    const a = actor(r, act); spend(r, a, 'SHUT DOWN', 'quick', act.force)
    a.heat = 0; delStatus(a, 'exposed'); addStatus(a, 'shut_down'); delCond(a, 'lock_on'); delCond(a, 'jammed')
    r.log('action', `${a.name}: SHUT DOWN — limpia calor y EXPOSED, termina LOCK ON; queda STUNNED e inmune a tech hasta BOOT UP (p. 72).`, { actorId: a.id })
  },
  bootup(r, act) {
    const a = actor(r, act), t = r.s.turn
    if (!hasStatus(a, 'shut_down')) fail(`${a.name} no está SHUT DOWN`)
    if (!r.gm || !act.force) { if (!t || t.actorId !== a.id) fail(`No es el turno de ${a.name}`); if (t!.quickUsed || t!.fullUsed) fail('BOOT UP es una acción completa (p. 71)'); t!.fullUsed = true; t!.actions.push('BOOT UP') }
    delStatus(a, 'shut_down'); r.log('action', `${a.name}: BOOT UP.`, { actorId: a.id })
  },
  self_destruct(r, act) {
    const a = actor(r, act); spend(r, a, 'SELF-DESTRUCT', 'quick', act.force)
    a.meltdownAtTurn = a.turnCount + Math.min(3, Math.max(1, Number(act.inTurns) || 1))
    r.log('action', `${a.name} inicia la autodestrucción: explota al final de su ${a.meltdownAtTurn - a.turnCount === 1 ? 'próximo turno' : `turno dentro de ${a.meltdownAtTurn - a.turnCount}`} (p. 72).`, { actorId: a.id })
  },
  core(r, act) {
    const a = actor(r, act)
    if (!a.cp) fail('Sin CORE POWER (p. 33)')
    const core = a.systems.find(s => s.kind === 'core')
    // Costo del CORE POWER según el dato (`core_system.activation`: Protocol, Quick, Full o Free). El GM puede forzar otro.
    const dataCost = core?.actions?.[0] ? spendOf(core.actions[0].cost) : null
    const cost: Cost = r.gm && ['quick', 'full', 'free', 'protocol'].includes(act.cost) ? act.cost
      : dataCost && dataCost !== 'none' && dataCost !== 'reaction' ? dataCost
      : ['quick', 'full', 'free', 'protocol'].includes(act.cost) ? act.cost : a.ref?.frameId === 'mf_white_witch' ? 'protocol' : 'quick'
    spend(r, a, 'CORE', cost, act.force)
    a.cp = false
    a.usedRound = { ...(a.usedRound ?? {}), core: r.s.round }
    const dur = core?.coreDuration ?? 'instant'
    a.coreActive = dur === 'scene' ? { until: 'scene' } : dur === 'next_turn' ? { until: a.turnCount + 1 } : null
    const how = dur === 'scene' ? ' (activo el resto de la escena)' : dur === 'next_turn' ? ' (activo hasta el fin de su próximo turno)' : ''
    r.log('action', `${a.name} usa su CORE SYSTEM${core ? `: ${core.name}` : ''} — ${({ quick: 'acción rápida', full: 'acción completa', free: 'acción libre', protocol: 'protocolo' } as any)[cost] ?? cost}${how}.${core?.effect ? ` ${core.effect}` : ''}`, { actorId: a.id, ...(core?.effect ? { ref: { effects: { actorId: a.id, key: core.key, part: 'effect', targetIds: [] } } } : {}) })
    hyperactive(r, a)
  },
  /** Rasgo que mueve y ataca en una sola acción (p. ej. AVALANCHE CHARGE del Berserker). */
}

