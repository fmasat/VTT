/** Motor de combate de Lancer — parte `attacks` (separado de engine.ts; ver engine.ts para la API). */
import type { CombatContext, CombatViewer } from '@vtt/core'
import { d3, die, parseDice, rollAccuracy, rollCheck, rollDamage, type Rng } from '../dice'
import { buildDeployed, buildSection, tagOf } from '../build'
import { automationFor, moveOptionsFor } from '../automations'
import { Tactical, alive, cellOf, parse, type Cover } from '../geo'
import { CONDITIONS, STATUSES, type Combatant, type CombatState, type ConditionId, type DamagePacket, type DamagePart, type DamageType, type Pending, type Side, type StatusId, type TurnState, type WeaponState } from '../types'
import { pinHit, pinReach, pinned } from './pins'
import { immuneKnockback, Run, canReact, delCond, delStatus, evasionOf, fail, fmtAcc, fmtSigned, hasCond, hasStatus, spend } from './core'
import { addHeat, applyPacket, halfUp } from './damage'
import { bonusAuto, interruptForMimic, lungeDest, moveBy } from './talents'

// ============================================================ ataques (p. 64–67, 70–71, 104–105)
export const usable = (w: WeaponState) => !w.destroyed && w.loaded && w.charged && w.uses !== 0
export const rangeOf = (w: WeaponState, type: string) => w.range.find(x => x.type === type)?.val
export const isMelee = (w: WeaponState) => /melee/i.test(w.wtype)
/** THREAT por defecto 1 (p. 64). */
export const threatOf = (w: WeaponState) => Number(rangeOf(w, 'Threat') ?? 1)
export const patternOf = (w: WeaponState) => w.range.find(x => ['Blast', 'Burst', 'Cone', 'Line'].includes(x.type))

interface AttackSpec { weapon: string; targets: string[]; center?: string; aim?: string; damageType?: string; aux?: boolean }
interface AttackOpts { acc?: number; diff?: number; consumeLockOn?: boolean; bonusDamage?: { type: string; val: string | number }[]; ignoreRange?: boolean; /** Ataque hecho como reacción (SUPERIOR SENTINEL). */ reaction?: boolean }

export function attackAccuracy(r: Run, a: Combatant, target: Combatant, w: WeaponState | null, kind: 'melee' | 'ranged' | 'tech', cover: Cover, opts: AttackOpts) {
  const why: string[] = [], parts: { label: string; v: number; auto: boolean }[] = []
  let net = 0
  const add = (v: number, label: string, auto = true) => { if (!v) return; net += v; parts.push({ label, v, auto }); why.push(v > 0 ? (v === 1 ? label : `${fmtSigned(v)} ${label}`) : (v === -1 ? label : `${v} ${label}`)) }
  if (opts.acc) { net += opts.acc; why.push(`+${opts.acc} acc manual`) }
  if (opts.diff) { net -= opts.diff; why.push(`+${opts.diff} dif manual`) }
  if (w) {
    if (w.accuracy) add(w.accuracy, 'acc del arma')
    if (tagOf(w.tags, 'tg_accurate')) add(1, 'ACCURATE')
    if (tagOf(w.tags, 'tg_inaccurate')) add(-1, 'INACCURATE')
  }
  // SUPERIOR SENTINEL (Archer, p. 288): "+1 Accuracy on all attacks made as reactions (e.g., Overwatch)"
  if (opts.reaction && a.systems.some(s => s.id === 'npcf_superior_sentinel_archer' && !s.destroyed)) add(1, 'SUPERIOR SENTINEL')
  if (hasCond(a, 'impaired')) add(-1, 'IMPAIRED')
  if (kind === 'ranged' && r.t.engagedWith(a).length) add(-1, 'ENGAGED')
  if (kind === 'ranged' && !(w && tagOf(w.tags, 'tg_seeking'))) {
    if (cover === 'soft') add(-1, 'cobertura blanda')
    if (cover === 'hard') add(-2, 'cobertura dura')
  }
  if (hasStatus(target, 'prone') && kind !== 'tech') add(1, 'objetivo PRONE')
  if (target.braceUntilTurn !== null) add(-1, 'objetivo con BRACE')
  const lock = hasCond(target, 'lock_on') && opts.consumeLockOn !== false
  if (lock) add(1, 'consume LOCK ON')
  return { net, why, lock, parts }
}

/** Valida y resuelve un ataque con un arma contra uno o más objetivos. Devuelve los impactos (el daño se aplica después). */
export function resolveWeaponAttack(r: Run, a: Combatant, w: WeaponState, spec: AttackSpec, opts: AttackOpts, mode: string) {
  const targets = spec.targets.map(id => r.get(id))
  if (!targets.length) fail('Elegí al menos un objetivo')
  if (!usable(w)) fail(`${w.name} no se puede usar (${w.destroyed ? 'destruida' : !w.loaded ? 'sin recargar (LOADING)' : !w.charged ? 'sin recargar (Recharge)' : 'sin usos (LIMITED)'})`)
  if (hasCond(a, 'jammed')) fail(`${a.name} está JAMMED: solo IMPROVISED ATTACK, GRAPPLE o RAM (p. 78)`)
  const melee = isMelee(w), pattern = patternOf(w)
  const smart = !!tagOf(w.tags, 'tg_smart'), arcing = !!tagOf(w.tags, 'tg_arcing'), seeking = !!tagOf(w.tags, 'tg_seeking')
  if (tagOf(w.tags, 'tg_ordnance')) {
    const t = r.s.turn
    if (mode === 'overwatch') fail('Las armas ORDNANCE no sirven para OVERWATCH (p. 105)')
    if (t && t.actorId === a.id && (t.moved || t.actions.length > 1)) fail('ORDNANCE: solo antes de moverte o tomar otra acción en el turno (p. 105)')
    if (targets.some(x => r.t.adjacent(a, x))) fail('ORDNANCE: no se puede usar contra objetivos enganchados con vos (p. 105)')
  }
  if (targets.length > 1 && !pattern) fail(`${w.name} ataca a un solo objetivo`)
  // alcance, área y línea de visión
  let origin: { cells: string[]; base: number; size: number } | null = null
  if (r.t.hasMap && !opts.ignoreRange) {
    if (!a.cell) fail(`${a.name} no está en el mapa`)
    const range = Number(rangeOf(w, 'Range') ?? 0), threat = threatOf(w)
    if (pattern) {
      // Áreas (p. 64): se elige el punto (centro del BLAST o dirección de LINE/CONE); entran todos los que toca el área
      const aim = spec.center ?? spec.aim ?? null
      if (pattern.type !== 'Burst' && !aim) fail(`${pattern.type.toUpperCase()}: elegí ${pattern.type === 'Blast' ? 'el centro' : 'la dirección'} del área`)
      if (pattern.type === 'Blast') {
        const cc = parse(aim!); if (!cc) fail('Centro inválido')
        const d = Math.min(...r.t.cells(a).map(k => r.t.dist(parse(k)!, cc!)))
        if (d > Math.max(range, melee ? threat : 0)) fail(`El centro del BLAST está fuera de alcance (${d} > ${range})`)
        const s2 = r.t.sight(r.t.profile(a), { cells: [aim!], base: r.t.elev(aim!), size: 1 })
        if (!s2.los && !arcing && !seeking) fail('No hay línea de visión al centro del BLAST (p. 64)')
        origin = { cells: [aim!], base: r.t.elev(aim!), size: 0.5 }   // cobertura y visión desde el centro del BLAST (p. 64)
      }
      const area = r.t.area(a, pattern.type, pattern.val, aim)
      for (const x of targets) if (!x.cell || !r.t.inArea(x, area)) fail(`${x.name} no está dentro del ${pattern.type.toUpperCase()} ${pattern.val}`)
    } else {
      const x = targets[0], d = r.t.between(a, x)
      if (d === null) fail(`${x.name} no está en el mapa`)
      // PINNING SPIRE: el objetivo considera a la witch dentro del alcance melee (la línea de visión se sigue pidiendo)
      const max = melee ? (pinReach(r, a, x) ? Infinity : threat) : range
      if (mode === 'overwatch' && d! > threat) fail(`OVERWATCH: ${x.name} no está dentro de la THREAT ${threat}`)
      if (mode !== 'overwatch' && d! > max) fail(`${x.name} está a ${d}; ${w.name} llega a ${max} (${melee ? 'THREAT' : 'RANGE'})`)
    }
  }
  const multi = targets.length > 1
  // Daño: una sola tirada para todos los objetivos de un área (p. 64); bonus a la mitad si hay varios objetivos (p. 67)
  const hits: { target: Combatant; crit: boolean; packet: DamagePacket }[] = []
  const rolls: any[] = []
  const isNpc = a.kind === 'npc'
  const dmgEntries = w.damage.map(d => ({ ...d, type: (/variable/i.test(String(d.type)) ? spec.damageType ?? w.damageTypeOptions?.[0] ?? 'Kinetic' : spec.damageType && w.damageTypeOptions?.includes(spec.damageType) ? spec.damageType : d.type) as DamageType }))
  let sharedNormal: { type: DamageType; amount: number; dice: any }[] | null = null
  let sharedCrit: { type: DamageType; amount: number; dice: any }[] | null = null
  let overkillHeat = 0
  const roll = (crit: boolean) => {
    const out = dmgEntries.map(d => {
      if (isNpc) return { type: d.type, amount: Number(d.val) || 0, dice: null }
      const x = rollDamage(r.rng, d.val, { crit, overkill: !!tagOf(w.tags, 'tg_overkill') }); overkillHeat += x.overkillHeat
      return { type: d.type, amount: x.total, dice: x }
    })
    if (!spec.aux && opts.bonusDamage?.length) for (const b of opts.bonusDamage) {
      const x = isNpc ? { total: Number(b.val) || 0 } : rollDamage(r.rng, b.val, { crit })
      const type = (['Kinetic', 'Explosive', 'Energy'].includes(String(b.type)) ? b.type : 'Kinetic') as DamageType  // bonus: solo cinético/explosivo/energía (p. 67)
      out.push({ type, amount: multi ? halfUp(x.total) : x.total, dice: null })
    }
    return out
  }
  const ap = !!tagOf(w.tags, 'tg_ap')
  const reliable = Number(tagOf(w.tags, 'tg_reliable')?.val ?? 0) || 0
  for (const x of targets) {
    if (!alive(x)) fail(`${x.name} ya está destruido`)
    if (x.id === a.id) fail('No podés atacarte a vos mismo (p. 65)')
    if (hasStatus(x, 'hidden') && !pattern) fail(`${x.name} está HIDDEN: no se lo puede atacar directamente, solo con áreas (p. 69)`)
    const sight = origin && r.t.hasMap
      ? (() => { const s3 = r.t.sight(origin!, r.t.profile(x)); return { los: s3.los, cover: s3.cover } })()
      : r.t.sightBetween(a, x)
    if (!sight.los && !arcing && !seeking && r.t.hasMap && !opts.ignoreRange) fail(`Sin línea de visión a ${x.name} (p. 65)`)
    const ignoresCover = !!x.section || (melee && !tagOf(w.tags, 'tg_thrown')) || seeking // la estructura no se cubre con sí misma
    // UNDERSIZE (SQUAD, p. 323): siempre cobertura blanda, nunca dura; lo que ignora cobertura la sigue ignorando
    const cover: Cover = ignoresCover ? 'none' : x.squad ? 'soft' : sight.cover
    const acc = attackAccuracy(r, a, x, w, melee ? 'melee' : 'ranged', cover, opts)
    // INVISIBLE: 50 % de fallar antes de tirar (p. 65)
    const reliableHit = () => hits.push({ target: x, crit: false, packet: { parts: [{ type: dmgEntries[0]?.type ?? 'Kinetic', amount: reliable, ap }], source: `${w.name} de ${a.name} (RELIABLE ${reliable})`, attackerId: a.id, area: !!pattern } })
    if (hasStatus(x, 'invisible') && die(r.rng, 2, `INVISIBLE: 1 = falla (${x.name})`) === 1) {
      r.log('attack', `${a.name} → ${x.name} con ${w.name}: falla por INVISIBLE (50 %).${reliable ? ` RELIABLE: igual hace ${reliable} de daño (p. 105).` : ''}`, { actorId: a.id })
      if (reliable) reliableHit()   // RELIABLE: "always does X damage, even if it misses" (p. 105)
      missed(r, x)
      continue
    }
    const bonus = isNpc ? (w.attackBonus ?? 0) : a.stats.attackBonus
    const ck = rollCheck(r.rng, bonus, acc.net, `${a.name} → ${x.name} (${w.name})`)
    const def = smart ? (x.stats.edef || 8) : evasionOf(x)
    const hit = ck.total >= def
    const crit = hit && !isNpc && ck.total >= 20 && !x.immune.some(i => /critical/i.test(i))   // críticos: 20+ (p. 64); los NPC no hacen críticos (p. 281)
    if (acc.lock) delCond(x, 'lock_on')
    const accTxt = acc.why.length ? ` [${acc.why.join(', ')}]` : ''
    r.log('attack', `${a.name} → ${x.name} con ${w.name}: ${ck.total} (d20 ${ck.d20} ${fmtSigned(bonus)}${ck.acc.dice.length ? ` ${fmtAcc(ck.acc)}` : ''}) vs ${smart ? 'E-DEF' : 'EVASION'} ${def} → ${hit ? (crit ? '¡CRÍTICO!' : 'impacta') : 'falla'}${accTxt}`, { actorId: a.id, rolls: ck })
    if (hit) {
      if (crit) sharedCrit ??= roll(true); else sharedNormal ??= roll(false)
      const parts = (crit ? sharedCrit! : sharedNormal!).map(p => ({ type: p.type, amount: p.amount, ap: ap || p.type === 'Burn' }))
      if (reliable && parts[0] && parts[0].amount < reliable) parts[0].amount = reliable   // RELIABLE: nunca menos de X (p. 105)
      hits.push({ target: x, crit, packet: { parts, source: `${w.name} de ${a.name}`, attackerId: a.id, onHit: w.onHit, area: !!pattern } })
      pinHit(r, a, x)
      const kb = immuneKnockback(x) || pinned(r, x) ? 0 : Number(tagOf(w.tags, 'tg_knockback')?.val ?? 0)
      if (!kb && tagOf(w.tags, 'tg_knockback')) r.log('info', `${x.name} ${pinned(r, x) ? 'no se puede mover (PINNING SPIRE)' : 'es inmune a KNOCKBACK'}.`, { actorId: x.id })
      if (kb && r.s.turn?.actorId === a.id) r.s.turn.knockback[x.id] = (r.s.turn.knockback[x.id] ?? 0) + kb
      if (kb) r.log('info', `KNOCKBACK ${kb}: ${a.name} puede empujar a ${x.name} (p. 105).`, { actorId: a.id })
      if (w.onHit) r.log('info', `On hit (${w.name}): ${w.onHit}`, { actorId: a.id, ref: { effects: { actorId: a.id, key: w.key, part: 'onHit', targetIds: [x.id] } } })
    } else {
      if (reliable) {
        r.log('info', `RELIABLE ${reliable}: ${w.name} falla pero igual hace ${reliable} de daño a ${x.name} (p. 105).`, { actorId: a.id })
        reliableHit()
      }
      missed(r, x)
    }
    // Kraul Rifle: el objetivo queda arponeado hasta el fin de su próximo turno
    if (hit && w.id === 'mw_kraul_rifle') a.marks = { ...(a.marks ?? {}), kraul: x.id, kraulUntil: x.turnCount + 1 }
  }
  rolls.push(sharedNormal, sharedCrit)
  const dmgLog = (lbl: string, xs: typeof sharedNormal) => xs && r.log('roll', `Daño${lbl ? ' ' + lbl : ''}${multi ? ' (una tirada para todos)' : ''}: ${xs.map(p => `${p.amount} ${p.type}${p.dice ? ` (${p.dice.expr}: ${p.dice.dice.join(', ')}${p.dice.dice.length !== p.dice.kept.length ? ` → ${p.dice.kept.join(', ')}` : ''})` : ''}`).join(' + ')}`, { actorId: a.id })
  dmgLog('', sharedNormal); dmgLog('crítico', sharedCrit)
  // costo del arma
  if (tagOf(w.tags, 'tg_loading')) w.loaded = false
  if (w.uses !== null) w.uses = Math.max(0, w.uses - 1)
  if (w.recharge !== null) w.charged = false
  const self = Number(tagOf(w.tags, 'tg_heat_self')?.val ?? 0)
  if (self) addHeat(r, a, self, `HEAT ${self} (SELF) de ${w.name}`)
  if (overkillHeat) addHeat(r, a, overkillHeat, `OVERKILL de ${w.name}`)
  if (w.effect) r.log('info', `${w.name}: ${w.effect}`, { actorId: a.id })
  delStatus(a, 'hidden')
  return hits
}

/** Aplica impactos; los PJ que pueden reaccionar con BRACE quedan pendientes (p. 73). Los NPC no hacen BRACE (p. 280). */
export function deliver(r: Run, hits: { target: Combatant; packet: DamagePacket }[]) {
  for (const h of hits) {
    if (!alive(h.target)) continue
    if (h.target.kind === 'pc' && canReact(r, h.target, 'brace') && h.packet.parts.some(p => p.amount > 0)) {
      r.s.pending.push({ id: `p${r.s.logSeq + 1}_${h.target.id.slice(0, 4)}`, kind: 'brace', targetId: h.target.id, attackerId: h.packet.attackerId ?? '', packet: h.packet, label: h.packet.source })
      r.log('pending', `${h.target.name} puede reaccionar con BRACE antes de recibir el daño.`, { actorId: h.target.id })
    } else applyPacket(r, h.target, h.packet)
  }
}

export function attackAction(r: Run, a: Combatant, act: any) {
  const mode: string = act.mode ?? 'skirmish'
  const specs: AttackSpec[] = Array.isArray(act.attacks) ? act.attacks : []
  if (!specs.length) fail('Falta el arma y el objetivo')
  const ws = specs.map(sp => { const w = a.weapons.find(x => x.key === sp.weapon); if (!w) fail('Arma no encontrada'); return w! })
  if (!['skirmish', 'overwatch', 'free', 'barrage'].includes(mode)) fail('Modo de ataque desconocido')
  if (a.kind === 'pc' && new Set(specs.map(sp => sp.weapon)).size !== specs.length) fail('No se puede usar la misma arma dos veces en un ataque')
  // El límite es por MONTAJES (p. 70–71): SKIRMISH usa un montaje y BARRAGE hasta dos. En cada montaje dispara un arma
  // principal y, opcionalmente, otra AUXILIARY del mismo montaje como "auxiliar extra" (sin bonus de daño).
  const byMount = new Map<string, number[]>()
  // Los NPC no tienen montajes: su BARRAGE es "hasta dos armas" (p. 280), así que cada arma cuenta como un montaje propio
  specs.forEach((sp, i) => { const k = a.kind === 'pc' ? ws[i].mount || ws[i].key : `#${i}`; byMount.set(k, [...(byMount.get(k) ?? []), i]) })
  const maxMounts = mode === 'barrage' ? 2 : 1
  if (byMount.size > maxMounts) fail(mode === 'barrage' ? 'BARRAGE: armas de hasta dos montajes (p. 71)' : 'SKIRMISH: armas de un solo montaje (p. 70)')
  const isAux = specs.map(() => false)
  for (const idx of byMount.values()) {
    if (idx.length > 2) fail('Por montaje: un arma principal y, como mucho, un auxiliar extra (p. 70–71)')
    if (idx.length === 1) continue // un arma sola en su montaje es la principal, aunque se haya marcado como auxiliar
    const [i, j] = idx
    // el auxiliar extra: el marcado como tal; si no, el AUXILIARY que no es la principal (si los dos lo son, el segundo)
    const extra = specs[j].aux && ws[j].size === 'Auxiliary' ? j : specs[i].aux && ws[i].size === 'Auxiliary' ? i : ws[j].size === 'Auxiliary' ? j : ws[i].size === 'Auxiliary' ? i : -1
    if (extra < 0) fail(`${ws[i].name} y ${ws[j].name} están en el mismo montaje: la segunda arma tiene que ser AUXILIARY (p. 70)`)
    isAux[extra] = true
  }
  const tagged = specs.map((sp, i) => ({ sp: { ...sp, aux: isAux[i] }, w: ws[i] }))
  const primaries = tagged.filter(x => !x.sp.aux), auxes = tagged.filter(x => x.sp.aux)
  if (mode !== 'barrage' && primaries.some(p => p.w.size === 'Superheavy')) fail('Las armas SUPERHEAVY solo se disparan con BARRAGE (p. 70)')
  if (mode === 'barrage' && primaries.some(p => p.w.size === 'Superheavy') && primaries.length > 1) fail('BARRAGE con SUPERHEAVY: solo esa arma (+ auxiliar extra de su montaje) (p. 71)')
  if (mode === 'overwatch' && specs.length > 1) fail('OVERWATCH: un arma')
  const opts = moveOptionsFor(a)
  // Lunge (p. 96), criterio del usuario: primero las armas de rango, después vuela hasta 3 hacia el objetivo y resuelve el melee
  const lungeWs = act.lunge ? tagged.filter(x => x.w.size === 'Auxiliary' && isMelee(x.w)) : []
  if (act.lunge) {
    if (!opts.some(o => o.key === 'lunge')) fail('No tiene Lunge')
    if (!lungeWs.length) fail('Lunge: hace falta un arma AUXILIARY melee en el ataque')
    if (a.usedRound?.lunge === r.s.round) fail('Lunge: 1/round')
    if (hasCond(a, 'immobilized') || hasCond(a, 'stunned')) fail(`${a.name} no puede moverse`)
  }
  const lb = act.lockbreaker as { when: 'before' | 'after' | 'none'; to?: string } | undefined
  if (lb?.when === 'before' && !opts.some(o => o.key === 'lockbreaker')) fail('No tiene Lockbreaker')
  if (lb?.when === 'before' && mode !== 'skirmish' && mode !== 'overwatch') fail('Lockbreaker: con SKIRMISH (p. 99)')
  // Battlefield Awareness (Mimic Mesh): quien protege al objetivo puede moverse antes de que se resuelva
  if (interruptForMimic(r, a, [...new Set(specs.flatMap(sp => sp.targets ?? []))], { ...act, type: 'attack', id: a.id })) return
  if (mode !== 'overwatch') spend(r, a, mode === 'barrage' ? 'BARRAGE' : mode === 'free' ? 'ATAQUE LIBRE' : 'SKIRMISH', mode === 'barrage' ? 'full' : mode === 'free' ? 'free' : 'quick', act.force)
  if (lb?.when === 'before') moveBy(r, a, bonusAuto(opts.find(o => o.key === 'lockbreaker')!), 'Lockbreaker', lb.to)
  const all: { target: Combatant; packet: DamagePacket }[] = []
  const crits = new Set<string>()
  const fire = (x: typeof tagged[number]) => { const hs = resolveWeaponAttack(r, a, x.w, x.sp, act.options ?? {}, mode); if (hs.some(h => h.crit)) crits.add(x.w.id); all.push(...hs) }
  const order = [...primaries, ...auxes]
  for (const x of order) if (!lungeWs.includes(x)) fire(x)
  if (lungeWs.length) {
    const tgt = r.get(lungeWs[0].sp.targets[0])
    ;(a.usedRound ??= {}).lunge = r.s.round
    const to = lungeDest(r, a, tgt)
    if (to) moveBy(r, a, bonusAuto(opts.find(o => o.key === 'lunge')!), 'Lunge', to)
    else r.log('info', `Lunge: ${a.name} no necesita (o no puede) acercarse más a ${tgt.name}.`, { actorId: a.id })
    for (const x of lungeWs) fire(x)
  }
  deliver(r, all)
  // recordatorio: talentos y armas que dan movimiento después de atacar (Lockbreaker, Fold Knife en crítico, Wind Stance…)
  const used = new Set(tagged.map(x => x.w.id))
  offerMoves(r, a, opts.filter(o =>
    o.trigger === 'attack' ? !!o.weapon && used.has(o.weapon)
      : o.trigger === 'crit' ? !!o.weapon && crits.has(o.weapon)
        : o.trigger === 'skirmish' && (mode === 'skirmish' || mode === 'overwatch') && (!lb || lb.when === 'after')))
}
/** Acrobatics (p. 89): cuando un ataque le falla a alguien que vuela, puede volar 2 como reacción. */
function missed(r: Run, x: Combatant) {
  if (!x.flying || !alive(x)) return
  offerMoves(r, x, moveOptionsFor(x).filter(o => o.trigger === 'miss'))
}
/** Deja en el registro la oferta de moverse (la app la muestra a quien controla al personaje; nunca mueve sola). */
export function offerMoves(r: Run, a: Combatant, opts: ReturnType<typeof moveOptionsFor>) {
  if (!opts.length) return
  r.log('info', `${a.name} puede moverse: ${opts.map(o => `${o.name}${o.distance === null ? '' : ` (${o.distance === 'speed' ? 'SPEED' : o.distance})`}`).join(', ')}.`, { actorId: a.id, ref: { moveOffer: { actorId: a.id, keys: opts.map(o => o.key) } } } as any)
}


// ============================================================ rasgos automatizados (mover + atacar)
/** Destinos válidos de una carga (línea recta o libre) para un rasgo automatizado. */
export function chargeReach(r: Run, a: Combatant, auto: NonNullable<ReturnType<typeof automationFor>>) {
  const dist = chargeDistance(a, auto)
  if (auto.teleport || auto.reposition) return r.t.teleportTargets(a, dist, { los: auto.los })
  const mover = auto.fly && !a.flying ? { ...a, flying: true, hover: false } : a   // vuelo solo para este movimiento
  if (auto.straight) return r.t.straightLines(mover, dist, { ignoreEngagement: auto.ignoreReactions, passThrough: !!(auto as any).passThrough })
  const m = r.t.reachable(mover, dist, { disengage: auto.ignoreReactions })
  return new Map([...m.entries()].map(([k, v]) => [k, { ...v, path: r.t.path(m, k) }]))
}
/** Distancia del movimiento otorgado: SPEED o fija, más el extra de otro rasgo (p. ej. SUPERIOR RAM). */
export function chargeDistance(a: Combatant, auto: NonNullable<ReturnType<typeof automationFor>>) {
  const base = auto.distance === 'speed' ? a.stats.speed : auto.distance
  return base + (auto.bonus && a.systems.some(s => s.id === auto.bonus!.feature) ? auto.bonus.add : 0)
}
/** Celdas de una plantilla con origen en una celda (SIZE 1). */
export function templateCells(t: Tactical, pattern: string, val: number, origin: string, aim: string | null, source?: Combatant | null) {
  if (!parse(origin)) fail('Origen inválido')
  // BURST desde un token: se mide desde toda su huella, así un SIZE 2 o 3 genera un área más amplia (p. 64)
  const fake = source?.cell ? { ...source, id: '__tpl', deployed: false } : { id: '__tpl', cell: origin, stats: { size: 1 }, deployed: false } as any
  const cells = t.area(fake, pattern, val, pattern === 'Blast' ? (aim ?? origin) : aim)
  if (pattern === 'Burst') for (const k of t.cells(fake)) cells.add(k)
  return cells
}
export const isCharacter = (c: Combatant) => c.kind === 'pc' || c.kind === 'npc' || c.kind === 'pilot'
