/** Motor de combate de Lancer — parte `h-activate` (separado de engine.ts; ver engine.ts para la API). */
import type { CombatContext, CombatViewer } from '@vtt/core'
import { d3, die, parseDice, rollAccuracy, rollCheck, rollDamage, type Rng } from '../dice'
import { buildDeployed, buildSection, tagOf } from '../build'
import { automationFor } from '../automations'
import { moveBy, respondInterrupt } from './talents'
import { respondForced } from './forced'
import { Tactical, alive, cellOf, parse, type Cover } from '../geo'
import { CONDITIONS, STATUSES, type Combatant, type CombatState, type ConditionId, type DamagePacket, type DamagePart, type DamageType, type Pending, type Side, type StatusId, type TurnState, type WeaponState } from '../types'
import { Cost, Handler, SKILL_NAMES, actor, addCond, addStatus, canReact, check, delStatus, fail, forbid, hasCond, hasStatus, onTurn, spend, useReaction } from './core'
import { addHeat, applyPacket, armamentRedundancy, traumaSystem } from './damage'
import { dangerousCheck } from './turns'
import { chargeDistance, chargeReach, deliver, isCharacter, resolveWeaponAttack, templateCells, usable } from './attacks'
import { dragGrappled, freeAdjacent } from './grapple'
import { resumeMoves } from './tech'
import { MOVING_TARGET, endSuppress } from './suppress'
import { CONDITION_NAMES, Run } from './core'
import type { ProposedEffect } from '../effects'
import { isTechCost, spendOf, type AbilityAction } from '../abilities'
import { freqCheck, freqMark } from './core'

/** Acciones: rasgos, pilotos a pie, desplegables y reacciones. */
export const H_ACTIVATE: Record<string, Handler> = {
  charge(r, act) {
    const a = actor(r, act), s = a.systems.find(x => x.key === act.system)
    if (!s) fail('Rasgo no encontrado')
    const auto = automationFor(s!.id); if (!auto) fail(`${s!.name} no tiene automatización: activalo y resolvelo a mano`)
    if (s!.destroyed) fail(`${s!.name} está destruido`)
    if (!s!.charged) fail(`${s!.name}: sin recargar (Recharge ${s!.recharge}+)`)
    const destroyed = a.statuses.includes('destroyed')
    if (destroyed && !auto!.onDestroyed) fail(`${a.name} está destruido`)
    const selfMoves = !destroyed && !auto!.onDestroyed && (!auto!.ally || !!auto!.ally.self)
    if (selfMoves && !auto!.ally && hasCond(a, 'immobilized')) fail(`${a.name} está IMMOBILIZED`)
    if (!destroyed && !auto!.onDestroyed && hasCond(a, 'stunned')) fail(`${a.name} está STUNNED (p. 78)`)
    if (auto!.boost && hasCond(a, 'slowed')) fail('SLOWED: no puede hacer BOOST (p. 78)')
    if (r.s.pending.length) fail('Hay reacciones pendientes')
    if ((s as any).uses === 0) fail(`${s!.name}: sin usos (LIMITED)`)
    const cost = auto!.cost ?? (tagOf(s!.tags, 'tg_full_action') ? 'full' : tagOf(s!.tags, 'tg_free_action') ? 'free' : tagOf(s!.tags, 'tg_protocol') ? 'protocol' : tagOf(s!.tags, 'tg_reaction') ? 'reaction' : 'quick')
    const cfreq = ((s as any).actions as AbilityAction[] | undefined)?.[0]?.freq
    if (cfreq && !(act.force && r.gm)) freqCheck(r, a, `${s!.key}#0`, cfreq, s!.name)
    if (auto!.onDestroyed) { if (!r.gm) fail('Este rasgo lo dispara el GM cuando el NPC es destruido') }
    else if (cost === 'reaction') { if (!canReact(r, a, s!.name) && !(act.force && r.gm)) fail(`${a.name} no puede reaccionar ahora`); useReaction(r, a, s!.name) }
    else if (cost === 'none') { if (!r.gm) r.control(a) }
    else spend(r, a, s!.name, cost, act.force)
    // 1) movimiento (de aliados: se elige a quién y a dónde, uno por uno, antes de seguir el turno)
    if (auto!.ally) {
      const moves: { target: string; to?: string }[] = Array.isArray(act.moves) ? act.moves : act.target ? [{ target: act.target, to: act.to }] : []
      if (!moves.length) fail('Elegí al aliado que se mueve')
      if (moves.length > auto!.ally.count) fail(`${s!.name}: hasta ${auto!.ally.count} aliado${auto!.ally.count === 1 ? '' : 's'}`)
      if (new Set(moves.map(m => m.target)).size !== moves.length) fail('Cada aliado se mueve una sola vez')
      for (const m of moves) {
        const x = r.get(String(m.target))
        if (x.id === a.id && !auto!.ally.self) fail(`${s!.name} mueve a un aliado, no a ${a.name}`)
        if (x.side !== a.side || !alive(x)) fail(`${x.name} no es un aliado en pie`)
        if (auto!.ally.boost && hasCond(x, 'slowed')) fail(`${x.name} está SLOWED: no puede hacer BOOST (p. 78)`)
        if (hasCond(x, 'immobilized') || hasCond(x, 'stunned')) fail(`${x.name} no puede moverse`)
        if (r.t.hasMap && x.id !== a.id && x.cell && a.cell) {
          if (auto!.ally.sensors) { const d = r.t.between(a, x); if (d !== null && d > a.stats.sensors) fail(`${x.name} está fuera de SENSORS`) }
          if (auto!.ally.los && !r.t.sightBetween(a, x).los) fail(`Sin línea de visión a ${x.name}`)
        }
        moveBy(r, x, auto!, s!.name, m.to)
        if (auto!.ally.boost) delStatus(x, 'hidden')
      }
    } else if (r.t.hasMap && a.cell) {
      const to = String(act.to ?? a.cell)
      if (to !== a.cell) {
        const reach = chargeReach(r, a, auto!), node = reach.get(to)
        if (!node) fail(auto!.teleport ? `Fuera de alcance${auto!.los ? ' o sin línea de visión' : ''} (${chargeDistance(a, auto!)})` : auto!.straight ? `Tiene que ser en línea recta, sin atravesar obstáculos ni enemigos, y hasta ${chargeDistance(a, auto!)} casillas` : 'No llega a esa casilla')
        if (!node!.end) fail('No puede terminar en una casilla ocupada (p. 62)')
        const prev = a.cell
        a.cell = to
        const how = auto!.teleport ? 'se teletransporta' : auto!.fly ? 'vuela' : 'se mueve'
        r.log('move', `${a.name} usa ${s!.name}: ${how} ${node!.cost}${auto!.straight ? ' en línea recta' : ''}${auto!.ignoreReactions ? ', sin provocar reacciones ni quedar frenado por el enfrentamiento' : ''} (no gasta su movimiento estándar).`, { actorId: a.id })
        if (!a.flying && !auto!.fly && !auto!.teleport) for (const k of node!.path.slice(1)) if (r.t.marks(k).includes('dangerous')) { dangerousCheck(r, a); break }
        if (!auto!.teleport) dragGrappled(r, a, prev)
      } else r.log('move', `${a.name} usa ${s!.name} sin moverse${auto!.optional || auto!.kind === 'move' ? ' (omite el movimiento)' : ''}.`, { actorId: a.id })
    }
    if (auto!.boost) delStatus(a, 'hidden')              // BOOST hace perder HIDDEN (p. 69)
    if (auto!.after?.status) { addStatus(a, auto!.after.status); r.log('action', `${a.name} queda ${auto!.after.status.toUpperCase()} (${s!.name}).`, { actorId: a.id }) }
    if (s!.recharge !== null) s!.charged = false
    if (s!.uses !== null) s!.uses = Math.max(0, s!.uses - 1)
    if (cfreq) freqMark(r, a, `${s!.key}#0`, cfreq)
    // 2) movimiento otorgado: sigue el resto del efecto (lo revisa y aplica quien juega con "Efectos…")
    if (auto!.kind === 'move') {
      const rest = [auto!.note, s!.effect].filter(Boolean).join(' · ')
      if (rest) r.log('action', `${s!.name}: ${rest}`, { actorId: a.id, ...(s!.effect ? { ref: { effects: { actorId: a.id, key: s!.key, part: 'effect', targetIds: [] } } } : {}) })
      return
    }
    // 3) ataque
    const w = auto!.weapon ? a.weapons.find(x => auto!.weapon!.test(x.name)) : undefined
    if (!w) { r.log('action', `${a.name} no tiene el arma del rasgo: el ataque lo resuelve el GM.`, { actorId: a.id }); return }
    let targetId: string | null = act.target ?? null
    if (auto!.target === 'random_adjacent') {
      const adj = r.s.combatants.filter(o => o.id !== a.id && alive(o) && o.cell && isCharacter(o) && r.t.adjacent(a, o))
      if (!adj.length) { r.log('action', `${a.name} termina la carga sin nadie adyacente: no ataca.`, { actorId: a.id }); return }
      const pick = adj.length === 1 ? adj[0] : adj[die(r.rng, adj.length, `${a.name}: objetivo al azar de ${s!.name} (${adj.map((o, i) => `${i + 1} ${o.name}`).join(', ')})`) - 1]
      targetId = pick.id
      r.log('action', `${s!.name}: el objetivo al azar es ${pick.name}${pick.side === a.side ? ' (¡un aliado!)' : ''}.`, { actorId: a.id })
    }
    if (!targetId) { r.log('action', `${a.name} no eligió objetivo: no ataca.`, { actorId: a.id }); return }
    if (!usable(w)) { r.log('action', `${w.name} no se puede usar ahora: no ataca.`, { actorId: a.id }); return }
    deliver(r, resolveWeaponAttack(r, a, w, { weapon: w.key, targets: [targetId] }, act.options ?? {}, 'free'))
  },
  activate(r, act) {
    const a = actor(r, act), s = a.systems.find(x => x.key === act.system) ?? a.weapons.find(x => x.key === act.system)
    if (!s) fail('Sistema no encontrado')
    if (s!.id === 'ms_pinning_spire') fail('PINNING SPIRE: usá su botón para elegir al objetivo')
    if (s!.destroyed) fail(`${s!.name} está destruido`)
    if ((s as any).uses === 0) fail(`${s!.name}: sin usos (LIMITED)`)
    if (!s!.charged) fail(`${s!.name}: sin recargar (Recharge ${s!.recharge}+)`)
    // Acción declarada por el dato oficial (abilities.ts): el costo, la frecuencia y el calor los pone el servidor.
    const acts = (s as any).actions as AbilityAction[] | undefined
    const idx = act.action === undefined || act.action === null ? 0 : Number(act.action)
    const A = acts?.[idx]
    if (acts && !A) fail(`${s!.name}: acción inexistente`)
    if ((s as any).kind === 'core' && !A?.coreActive) fail('El CORE POWER se usa con el botón Core System')
    if (A?.coreActive && !a.coreActive) fail(`${A.name}: solo con el CORE POWER activo`)
    if (A && isTechCost(A.cost) && !(r.gm && act.force)) fail(`${A.name} es una acción de tech (${A.cost === 'invade' ? 'INVADE' : A.cost === 'full_tech' ? 'FULL TECH' : 'QUICK TECH'}): usala desde Tech`)
    const gmCost = r.gm && ['quick', 'full', 'free', 'protocol', 'reaction', 'none'].includes(act.cost) && act.cost !== (A ? spendOf(A.cost) : undefined) ? act.cost as Cost : null
    const cost: Cost = gmCost ?? (A ? spendOf(A.cost) as Cost : ['quick', 'full', 'free', 'protocol', 'reaction', 'none'].includes(act.cost) ? act.cost : 'quick')
    const label = A && A.name !== s!.name ? `${s!.name}: ${A.name}` : s!.name
    const fkey = `${s!.key}#${idx}`
    if (A?.freq && !gmCost) freqCheck(r, a, fkey, A.freq, label)
    if (cost === 'reaction') { if (!canReact(r, a, label) && !(act.force && r.gm)) fail(`${a.name} no puede reaccionar ahora`); useReaction(r, a, label) }
    else if (cost === 'none') { if (!r.gm) r.control(a) }
    else spend(r, a, `ACTIVATE ${label}`, cost, act.force)
    if (A?.freq) freqMark(r, a, fkey, A.freq)
    const secondary = !!A && (A.deactivate || /^deactivate\b/i.test(A.name))
    if (s!.uses !== null && !secondary && cost !== 'none') s!.uses = Math.max(0, s!.uses - 1)
    if (s!.recharge !== null && !secondary && cost !== 'none') s!.charged = false
    if (A?.deactivate) { a.coreActive = null; r.log('action', `${a.name} desactiva el CORE POWER.`, { actorId: a.id }); return }
    // p. ej. Initiative del Everest: "1/scene, puede tomar una acción rápida como acción libre"
    if (act.grantQuick && r.s.turn && onTurn(r, a)) r.s.turn.overchargeFree++
    const costName = ({ quick: 'acción rápida', full: 'acción completa', free: 'acción libre', protocol: 'protocolo', reaction: 'reacción', none: 'pasivo' } as Record<string, string>)[cost]
    const text = A?.detail || s!.effect
    r.log('action', `${a.name} ${cost === 'none' ? 'aplica' : 'activa'} ${label} (${costName})${act.grantQuick ? ' (+1 acción rápida como acción libre)' : ''}${s!.uses !== null ? ` (quedan ${s!.uses})` : ''}.${text ? ` ${text}` : ''}`, { actorId: a.id, ...(text ? { ref: { effects: { actorId: a.id, key: s!.key, part: 'effect', targetIds: [] } } } : {}) })
    // Calor propio (tg_heat_self): al usar el sistema, no al desactivarlo ni en lo pasivo
    const heat = (s as any).heatSelf as number | undefined
    if (heat && !secondary && cost !== 'none') addHeat(r, a, heat, `${s!.name} (HEAT ${heat} self)`)
  },
  /**
   * Aplica efectos revisados y confirmados por el jugador o el GM (propuestos con la consulta `effects` a partir del texto
   * oficial). Cada efecto trae su objetivo. Usa las primitivas del motor: daño y calor (ARMOR, RESISTANCE, etc.),
   * condiciones (respetan inmunidades), estados, OVERSHIELD, HP, calor que se limpia, KNOCKBACK y salvaciones.
   */
  apply_effects(r, act) {
    const a = r.get(act.id)
    if (!r.gm) r.control(a)
    const list: any[] = Array.isArray(act.effects) ? act.effects.slice(0, 30) : []
    if (!list.length) fail('No hay efectos para aplicar')
    const source = String(act.source ?? 'efecto').slice(0, 80)
    r.log('action', `${a.name} aplica efectos de ${source} (revisados por ${r.gm ? 'el GM' : 'el jugador'}).`, { actorId: a.id })
    for (const e of list) applyEffect(r, a, e, source)
  },
  skill_check(r, act) {
    const a = actor(r, act)
    if (!SKILL_NAMES[act.skill]) fail('Habilidad desconocida')
    spend(r, a, 'SKILL CHECK', act.free ? 'free' : 'full', act.force)
    check(r, a, act.skill, Number(act.target) || 10, { acc: Number(act.acc) || 0, label: act.label ? `${act.label} (${SKILL_NAMES[act.skill]})` : undefined })
  },
  /** Salvación pedida por un efecto: no consume acciones. */
  save(r, act) {
    const a = r.get(act.id); if (!r.gm) r.control(a)
    if (!SKILL_NAMES[act.skill]) fail('Habilidad desconocida')
    check(r, a, act.skill, Number(act.target) || 10, { save: true, acc: Number(act.acc) || 0, label: act.label ? `${act.label} (${SKILL_NAMES[act.skill]} save)` : `${SKILL_NAMES[act.skill]} save` })
  },
  roll(r, act) {
    const a = act.id ? r.get(act.id) : null; if (a && !r.gm) r.control(a)
    const e = parseDice(String(act.expr ?? '')); if (!e || e.count > 50) fail('Expresión de dados inválida (p. ej. 2d6+3)')
    const x = rollDamage(r.rng, String(act.expr))
    r.log('roll', `${a ? a.name + ': ' : ''}${act.label ? act.label + ' — ' : ''}${act.expr} = ${x.total}${x.dice.length ? ` (${x.dice.join(', ')})` : ''}`, { actorId: a?.id, gmOnly: !!act.gmOnly && r.gm })
  },
  resolve_choice(r, act) {
    const a = r.get(act.id); if (!r.gm) r.control(a)
    const ch = a.pendingChoices.find(x => x.id === act.choiceId); if (!ch) fail('No hay esa elección pendiente')
    if (act.redundancy) {
      const ar = armamentRedundancy(a)
      if (ch!.kind !== 'trauma_mount') fail('Armament Redundancy solo evita la destrucción de armas')
      if (!ar) fail('Armament Redundancy no está disponible hasta la próxima FULL REPAIR')
      ar!.uses = 0
      r.log('structure', `${a.name}: Armament Redundancy evita la destrucción de armas (Dustgrave p. 72).`, { actorId: a.id })
    } else if (ch!.kind === 'trauma_mount') {
      const ws = a.weapons.filter(w => w.mount === act.mount && !w.destroyed && !w.integrated)
      if (!ws.length) fail('Ese montaje no tiene armas destruibles')
      ws.forEach(w => { w.destroyed = true })
      r.log('structure', `${a.name}: System Trauma destruye ${ws.map(w => w.name).join(', ')}.`, { actorId: a.id })
    } else {
      const s = a.systems.find(x => x.key === act.system && traumaSystem(x))
      if (!s) fail('Sistema inválido'); s!.destroyed = true
      r.log('structure', `${a.name}: System Trauma destruye ${s!.name}.`, { actorId: a.id })
    }
    a.pendingChoices = a.pendingChoices.filter(x => x !== ch)
  },
  repair_item(r, act) {
    if (!r.gm) forbid('Solo el GM'); const a = r.get(act.id)
    const it = [...a.weapons, ...a.systems].find(x => x.key === act.key); if (!it) fail('No encontrado')
    it!.destroyed = false; if ('loaded' in it!) (it as WeaponState).loaded = true; it!.charged = true; if (act.refill && it!.maxUses !== null) it!.uses = it!.maxUses
    r.log('gm', `GM repara/recarga ${it!.name} de ${a.name}.`, { actorId: a.id })
  },


  // ---- vuelo (p. 63)
  fly(r, act) {
    const c = r.get(act.id); r.control(c)
    if (act.on && (hasCond(c, 'immobilized') || hasCond(c, 'stunned'))) fail('No puede despegar: IMMOBILIZED o STUNNED')
    c.flying = !!act.on; c.hover = !!act.hover
    if (c.flying) { delStatus(c, 'prone'); c.altitude = Math.max(0, Math.round(Number(act.altitude ?? c.altitude ?? 1))) } else c.altitude = 0
    r.log('flight', c.flying ? `${c.name} vuela${c.hover ? ' (estacionario)' : ''} a altura ${c.altitude}: pasa por encima de los obstáculos${c.hover ? '' : ' en línea recta'}, inmune a PRONE; si no se mueve en su turno, cae (p. 63).` : `${c.name} deja de volar.`, { actorId: c.id })
  },
  retry_meltdown(r, act) {
    const c = actor(r, act)
    if (c.meltdownAtTurn === null || c.stress <= 0) fail('No hay una fusión que se pueda evitar')
    spend(r, c, 'evitar la fusión', 'full', act.force)
    // errata del FAQ (p. 81): la fusión se evita repitiendo el chequeo de ENGINEERING como acción completa
    if (check(r, c, 'eng', 10, { label: 'Evitar la fusión: ENGINEERING' }).success) { c.meltdownAtTurn = null; addStatus(c, 'exposed'); r.log('stress', `${c.name} estabiliza el reactor: queda EXPOSED.`, { actorId: c.id }) }
  },

  // ---- pilotos (p. 71, 74–75)
  dismount(r, act) {
    const m = actor(r, act); const p = m.linkId ? r.get(m.linkId) : null
    if (m.kind !== 'pc' || !p || !p.mounted) fail('No hay un piloto adentro')
    if (hasStatus(m, 'destroyed')) { if (!onTurn(r, m) && !r.gm) fail(`No es el turno de ${m.name}`) } else spend(r, m, 'DISMOUNT', 'full', act.force)
    const cell = r.t.hasMap ? freeAdjacent(r, m, p!, act.cell) : null
    p!.mounted = false; p!.deployed = true; p!.cell = cell; p!.revealed = true; m.mounted = false
    r.log('action', `${p!.name} se baja de ${m.name}${hasStatus(m, 'destroyed') ? ' destruido' : ''} (DISMOUNT, p. 71).`, { actorId: m.id })
  },
  mount(r, act) {
    const p = actor(r, act); const m = act.target ? r.get(act.target) : p.linkId ? r.get(p.linkId) : null
    if (p.kind !== 'pilot' || !m) fail('Elegí el mecha')
    if (p.mounted) fail('Ya está montado')
    if (!alive(m!)) fail(`${m!.name} está destruido`)
    if (r.t.hasMap && !r.t.adjacent(p, m!)) fail('Tiene que estar adyacente al mecha (p. 71)')
    spend(r, p, 'MOUNT', 'full', act.force)
    if (m!.id !== p.linkId) fail('Por ahora solo se puede montar el propio mecha (para otros, el GM ajusta)')
    p.mounted = true; p.cell = null; m!.mounted = true
    r.log('action', `${p.name} sube a ${m!.name} (MOUNT, p. 71).`, { actorId: p.id })
  },
  eject(r, act) {
    const m = actor(r, act); const p = m.linkId ? r.get(m.linkId) : null
    if (m.kind !== 'pc' || !p || !p.mounted) fail('No hay un piloto adentro')
    if (m.ejected) fail('EJECT es de un solo uso hasta la próxima FULL REPAIR (p. 71)')
    if (!hasStatus(m, 'destroyed')) spend(r, m, 'EJECT', 'quick', act.force)
    let cell: string | null = null
    if (r.t.hasMap) {
      if (!act.cell) fail('Elegí dónde cae el piloto (hasta 6 casillas)')
      const d = Math.min(...r.t.cells(m).map(k => r.t.dist(parse(k)!, parse(act.cell)!)))
      if (d > 6) fail('EJECT: hasta 6 casillas (p. 71)')
      if (!r.t.fits(p!, act.cell)) fail('Esa casilla no está libre')
      cell = act.cell
    }
    p!.mounted = false; p!.deployed = true; p!.cell = cell; p!.revealed = true; m.mounted = false; m.ejected = true
    addCond(r, m, 'impaired', 'manual', 'eject')
    r.log('action', `${p!.name} se eyecta de ${m.name} (EJECT): el mecha queda IMPAIRED hasta la próxima FULL REPAIR (p. 71).`, { actorId: m.id })
  },
  jockey(r, act) {
    const p = actor(r, act)
    if (p.kind !== 'pilot') fail('JOCKEY es una acción de pilotos a pie')
    const opt = String(act.option ?? 'damage')
    if (!['distract', 'shred', 'damage'].includes(opt)) fail('Opción de JOCKEY: distract, shred o damage')
    spend(r, p, 'JOCKEY', 'full', act.force)
    let m: Combatant
    if (p.jockeyOn) m = r.get(p.jockeyOn)
    else {
      m = r.get(act.target)
      if (r.t.hasMap && !r.t.adjacent(p, m)) fail('JOCKEY: adyacente al mecha (p. 75)')
      const a = rollCheck(r.rng, p.stats.attackBonus, 0, `${p.name}: JOCKEY (GRIT)`), b = rollCheck(r.rng, m.stats.hull, 0, `${m.name}: HULL contra JOCKEY`)
      const ok = a.total >= b.total
      r.log('check', `${p.name} intenta trepar a ${m.name}: GRIT ${a.total} vs HULL ${b.total} → ${ok ? 'sube' : 'no lo logra'} (p. 75).`, { actorId: p.id })
      if (!ok) return
      p.jockeyOn = m.id; m.jockeyOn = p.id; p.cell = null
    }
    if (opt === 'distract') { addCond(r, m, 'impaired'); addCond(r, m, 'slowed'); r.log('status', `JOCKEY (Distract): ${m.name} queda IMPAIRED y SLOWED hasta el fin de su próximo turno.`, { actorId: p.id }) }
    if (opt === 'shred') addHeat(r, m, 2, `JOCKEY (Shred) de ${p.name}`)
    if (opt === 'damage') applyPacket(r, m, { parts: [{ type: 'Kinetic', amount: 4, ap: false }], source: `JOCKEY (Damage) de ${p.name}` })
  },
  shake_off(r, act) {
    const m = actor(r, act); if (!m.jockeyOn) fail('No tiene a nadie encima')
    const p = r.get(m.jockeyOn!)
    spend(r, m, 'sacarse al piloto', 'full', act.force)
    const a = rollCheck(r.rng, m.stats.hull, 0, `${m.name}: HULL para sacárselo`), b = rollCheck(r.rng, p.stats.attackBonus, 0, `${p.name}: GRIT para seguir agarrado`)
    const ok = a.total >= b.total
    r.log('check', `${m.name} intenta sacarse a ${p.name}: HULL ${a.total} vs GRIT ${b.total} → ${ok ? 'lo tira' : 'sigue encima'} (p. 75).`, { actorId: m.id })
    if (ok) { p.jockeyOn = null; m.jockeyOn = null; p.cell = r.t.hasMap ? freeAdjacent(r, m, p) : null }
  },
  jump_off(r, act) {
    const p = actor(r, act); if (!p.jockeyOn) fail('No está encima de un mecha')
    const m = r.get(p.jockeyOn!); p.jockeyOn = null; m.jockeyOn = null; p.cell = r.t.hasMap ? freeAdjacent(r, m, p, act.cell) : null
    r.log('move', `${p.name} se baja de ${m.name} (p. 75).`, { actorId: p.id })
  },
  fight(r, act) {
    const p = actor(r, act); if (p.kind !== 'pilot') fail('FIGHT es la acción de ataque de los pilotos a pie (p. 74)')
    const w = p.weapons.find(x => x.key === act.weapon); if (!w) fail('Arma no encontrada')
    spend(r, p, 'FIGHT', 'full', act.force)
    deliver(r, resolveWeaponAttack(r, p, w!, { weapon: w!.key, targets: act.targets ?? [act.target], center: act.center, aim: act.aim }, act.options ?? {}, 'fight'))
  },
  reload(r, act) {
    const p = actor(r, act); const w = p.weapons.find(x => x.key === act.weapon); if (!w) fail('Arma no encontrada')
    if (p.kind !== 'pilot') fail('RELOAD es para armas de piloto; los mechas recargan con STABILIZE (p. 71, 75)')
    spend(r, p, 'RELOAD', 'quick', act.force); w!.loaded = true
    r.log('action', `${p.name} recarga ${w!.name}.`, { actorId: p.id })
  },

  // ---- drones y desplegables (p. 105)
  deploy_item(r, act) {
    const o = actor(r, act)
    const kind = act.kind === 'drone' ? 'drone' : 'object'
    const cost: Cost = ['quick', 'full', 'free', 'protocol', 'none'].includes(act.cost) ? act.cost : 'quick'
    spend(r, o, `desplegar ${act.name || kind}`, cost, act.force)
    const item = buildDeployed(o, { kind, name: String(act.name || (kind === 'drone' ? 'Dron' : 'Desplegable')), size: act.size, hp: act.hp, evasion: act.evasion, edef: act.edef, armor: act.armor, systemKey: act.system })
    const ap = act.area?.pattern, av = Math.max(1, Math.min(10, Math.round(Number(act.area?.val) || 1)))
    if (ap === 'Burst' || ap === 'Blast') item.overlay = true
    if (r.t.hasMap) {
      if (!act.cell) fail('Elegí dónde se despliega')
      const range = Math.max(1, Number(act.range) || 1)
      const d = Math.min(...r.t.cells(o).map(k => r.t.dist(parse(k)!, parse(act.cell)!)))
      if (d > range) fail(`Fuera de alcance: ${d} > ${range} (por defecto, adyacente)`)
      if (!r.t.fits(item, act.cell)) fail('No entra ahí')
      item.cell = act.cell
    }
    r.s.combatants.push(item)
    // Área que acompaña al desplegable (p. ej. RAZOR SWARMS: BURST 1 alrededor del enjambre). Queda en el mapa mientras exista el token.
    if (r.t.hasMap && item.cell && (ap === 'Burst' || ap === 'Blast')) {
      const list = (r.s.templates ??= [])
      list.push({ id: `t${r.s.logSeq + 1}_${list.length}`, ownerId: r.ctx.viewer.userId, pattern: ap, val: av, origin: item.cell, aim: null, cells: [...templateCells(r.t, ap, av, item.cell, null, ap === 'Burst' ? item : null)], color: o.side === 'hostile' ? '#e5484d' : '#2ec4d6', itemId: item.id })
      if (list.length > 40) list.shift()
    }
    if (act.system) { const sy = o.systems.find(x => x.key === act.system); if (sy && sy.uses !== null) sy.uses = Math.max(0, sy.uses - 1) }
    r.log('place', `${o.name} despliega ${item.name} (${kind === 'drone' ? `dron: EVASION ${item.stats.evasion}, ${item.stats.hp} HP` : `objeto: EVASION ${item.stats.evasion}, ${item.stats.hp} HP`}).`, { actorId: o.id })
  },
  // ---- respuestas a lo pendiente (reacciones)
  respond(r, act) {
    const p = r.s.pending.find(x => x.id === act.pendingId); if (!p) fail('Esa reacción ya no está pendiente')
    if (p!.kind === 'brace') {
      const c = r.get(p!.targetId); if (!r.gm) r.control(c)
      r.s.pending = r.s.pending.filter(x => x !== p)
      if (act.choice === 'brace') {
        if (!canReact(r, c, 'brace')) fail(`${c.name} ya no puede reaccionar`)
        useReaction(r, c, 'brace'); c.braceUntilTurn = c.turnCount + 1; addStatus(c, 'braced')
        r.log('reaction', `${c.name}: BRACE — resistencia a todo el daño del ataque; +1 dificultad para atacarlo y turno restringido hasta el fin de su próximo turno (p. 73).`, { actorId: c.id })
        applyPacket(r, c, p!.packet, { brace: true })
      } else applyPacket(r, c, p!.packet)
      return resumeMoves(r)
    }
    if (p!.kind === 'interrupt') return respondInterrupt(r, p!, act)
    if (p!.kind === 'forced_attack') return respondForced(r, p!, act)
    // overwatch
    const ow = p as Extract<Pending, { kind: 'overwatch' }>
    const opp = ow.opportunities.find(o => o.combatantId === act.id); if (!opp) fail('Ese combatiente no tiene OVERWATCH disponible acá')
    const o = r.get(opp!.combatantId); if (!r.gm) r.control(o)
    ow.opportunities = ow.opportunities.filter(x => x !== opp)
    if (act.choice === 'moving_target') {
      if (!canReact(r, o, MOVING_TARGET)) fail(`${o.name} ya no puede reaccionar`)
      if (!opp!.movingTarget?.includes(act.weapon)) fail('Esa arma no alcanza')
      useReaction(r, o, MOVING_TARGET)
      r.log('reaction', `${o.name}: MOVING TARGET contra ${r.get(ow.moverId).name}.`, { actorId: o.id })
      const hits = resolveWeaponAttack(r, o, o.weapons.find(w => w.key === act.weapon)!, { weapon: act.weapon, targets: [ow.moverId], center: r.get(ow.moverId).cell ?? undefined }, { ...(act.options ?? {}), reaction: true }, 'free')
      endSuppress(r, o.id, 'usó MOVING TARGET')
      deliver(r, hits)
    } else if (act.choice === 'overwatch') {
      if (!canReact(r, o, 'overwatch')) fail(`${o.name} ya no puede reaccionar`)
      if (!opp!.weaponKeys.includes(act.weapon)) fail('Esa arma no alcanza (THREAT)')
      useReaction(r, o, 'overwatch')
      r.log('reaction', `${o.name}: OVERWATCH contra ${r.get(ow.moverId).name} (p. 73).`, { actorId: o.id })
      const hits = resolveWeaponAttack(r, o, o.weapons.find(w => w.key === act.weapon)!, { weapon: act.weapon, targets: [ow.moverId] }, { ...(act.options ?? {}), reaction: true }, 'overwatch')
      deliver(r, hits)
    } else r.log('reaction', `${o.name} no ${opp!.movingTarget ? 'reacciona' : 'hace OVERWATCH'}.`, { actorId: o.id, gmOnly: o.kind === 'npc' })
    resumeMoves(r)
  }
}

const amountOf = (r: Run, v: any, label: string) => {
  if (typeof v === 'number') return Math.max(0, Math.round(v))
  const t = String(v ?? '').trim()
  if (/^\d+$/.test(t)) return Number(t)
  if (/d/i.test(t)) { const x = rollDamage(r.rng, t, {}); r.log('roll', `${label}: ${t} → ${x.total}`); return x.total }
  return 0
}
const SKILLS = ['hull', 'agi', 'sys', 'eng']
function applyEffect(r: Run, a: Combatant, e: ProposedEffect & { targetId?: string; saveTarget?: number }, source: string) {
  const x = r.get(String(e.targetId ?? a.id))
  if (!alive(x) && e.kind !== 'heal') { r.log('info', `${x.name} ya no está en juego: se omite.`, { actorId: x.id }); return }
  switch (e.kind) {
    case 'damage': {
      const type = (['Kinetic', 'Explosive', 'Energy', 'Burn'].includes(String(e.damageType)) ? e.damageType : 'Kinetic') as DamageType
      const n = amountOf(r, e.amount, `${source}: daño`); if (n > 0) applyPacket(r, x, { parts: [{ type, amount: n, ap: !!e.ap || type === 'Burn' }], source, attackerId: a.id })
      return
    }
    case 'heat': { const n = amountOf(r, e.amount, `${source}: calor`); if (n > 0) applyPacket(r, x, { parts: [{ type: 'Heat', amount: n, ap: true }], source }); return }
    case 'condition': {
      if (!e.condition || !CONDITIONS.includes(e.condition)) fail('Condición desconocida')
      addCond(r, x, e.condition!, e.until === 'manual' ? 'manual' : 'next', source)
      if (x.conditions.some(c => c.id === e.condition)) r.log('status', `${x.name}: +${CONDITION_NAMES[e.condition!]}${e.until !== 'manual' ? ' (hasta el fin de su próximo turno)' : ''} — ${source}.`, { actorId: x.id })
      return
    }
    case 'status': {
      if (!e.status || !STATUSES.includes(e.status)) fail('Estado desconocido')
      if (e.status === 'prone' && x.flying) { r.log('info', `${x.name} vuela: no queda PRONE (p. 63).`, { actorId: x.id }); return }
      if (x.immune.some(i => i.toLowerCase() === e.status)) { r.log('info', `${x.name} es inmune a ${e.status!.toUpperCase()}.`, { actorId: x.id }); return }
      addStatus(x, e.status!); r.log('status', `${x.name}: +${e.status!.toUpperCase()} — ${source}.`, { actorId: x.id }); return
    }
    case 'overshield': { const n = amountOf(r, e.amount, `${source}: OVERSHIELD`); x.overshield = Math.max(x.overshield, n); r.log('status', `${x.name}: OVERSHIELD ${x.overshield} (no se acumula: queda el mayor, p. 105) — ${source}.`, { actorId: x.id }); return }
    case 'heal': { const n = amountOf(r, e.amount, `${source}: HP`); const before = x.hp; x.hp = Math.min(x.stats.hp, x.hp + n); r.log('status', `${x.name} recupera ${x.hp - before} HP — ${source}.`, { actorId: x.id }); return }
    case 'clear_heat': { const n = e.amount === 'all' ? x.heat : amountOf(r, e.amount, `${source}: calor`); const before = x.heat; x.heat = Math.max(0, x.heat - n); if (e.amount === 'all') delStatus(x, 'exposed'); r.log('status', `${x.name} limpia ${before - x.heat} de calor — ${source}.`, { actorId: x.id }); return }
    case 'knockback': {
      if (x.immune.some(i => i.toLowerCase() === 'knockback')) { r.log('info', `${x.name} es inmune a KNOCKBACK.`, { actorId: x.id }); return }
      const n = Math.max(0, Number(e.amount) || 0)
      if (r.s.turn && r.s.turn.actorId === a.id) { r.s.turn.knockback[x.id] = (r.s.turn.knockback[x.id] ?? 0) + n; r.log('info', `KNOCKBACK ${n}: ${a.name} puede empujar a ${x.name} (arrastrá su token) — ${source}.`, { actorId: a.id }) }
      else r.log('info', `Empuje de ${n} casillas sobre ${x.name}: lo mueve el GM (no es el turno de ${a.name}) — ${source}.`, { actorId: x.id })
      return
    }
    case 'save': {
      const sv = e.save; if (!sv || !SKILLS.includes(sv.skill)) fail('Salvación inválida')
      const target = Number(e.saveTarget) || a.stats.save || 10
      const ok = check(r, x, sv!.skill, target, { save: true, label: `Salvación de ${source}` }).success
      const inner = (sv!.effects ?? []).filter((y: any) => y.checked !== false)
      if (!ok) { for (const y of inner) applyEffect(r, a, { ...y, targetId: x.id }, source); return }
      // CHAFF (template GRUNT, Core): "they never take damage when they succeed on a save"
      if (sv!.halfOnSuccess && x.kind === 'npc' && (x.ref.templateIds ?? []).includes('npct_grunt')) { r.log('info', `${x.name} salvó: un Grunt no recibe daño al superar una salvación (CHAFF).`, { actorId: x.id }); return }
      if (sv!.halfOnSuccess) for (const y of inner.filter((y: any) => y.kind === 'damage')) { const n = amountOf(r, y.amount, `${source}: daño`); applyEffect(r, a, { ...y, amount: Math.ceil(n / 2), targetId: x.id }, `${source} (mitad: salvó)`) }
      return
    }
    default: fail(`Efecto desconocido: ${(e as any).kind}`)
  }
}

