// The enemy: its whole state is a plain value, and one step makes the next, so any machine can go back and work it out again.
import {Array, Match, Number, Option, Order, Schema, Struct, pipe} from 'effect'

import {AttackKey, FoeKind} from './body.ts'
import type {FoeView, Sign} from './body.ts'
import {IRON, answerDoor, cutDoor, stepDoor} from './doorman.ts'
import {clamp, lerp, nextDice, shown, wrap} from './math.ts'
import {standOn, toWorld} from './place.ts'
import type {Place} from './place.ts'
import {ATTACKS, DT, EDGE, HEAVY, HZ, LIGHT, STOPS, strengthFor, ticksIn} from './timings.ts'

const LIFE = 120
const HOME = {x: 2.93, yaw: 0.31, z: 0.79}
// Steps a light cut jolts it while it is open.
const JOLT = 26
// Nearer than this the two bodies push each other away.
export const APART = 1.76

export type Foe = typeof Foe.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- A step copies this plain record 120 times a second and must not run its checks.
export const Foe = Schema.Struct({
	action: Schema.Literals(['attack', 'fallen', 'guard', 'hurt', 'idle', 'open']),
	age: Schema.Int,
	// Steps since anybody stood against it, or while it lies since anybody was near.
	alone: Schema.Int,
	attack: AttackKey,
	// Counts its attacks, so an answer names the one it means.
	blow: Schema.Int,
	dice: Schema.Int,
	floor: Schema.Array(Schema.Int).check(Schema.isMaxLength(12)),
	hp: Schema.Finite,
	isDodged: Schema.Boolean,
	kind: FoeKind,
	// Steps an opening or a stagger lasts.
	lasts: Schema.Int,
	opened: Schema.Literals(['dodge', 'parry']),
	recoil: Schema.Struct({left: Schema.Int, x: Schema.Finite, z: Schema.Finite}),
	// Steps left of the jolt a light cut gives it while it is open.
	reels: Schema.Int,
	second: Schema.Int,
	sequence: Schema.Int,
	side: Schema.Literals([-1, 1]),
	stop: Schema.Int,
	// Whom it is after; 0 is nobody.
	target: Schema.Int,
	wait: Schema.Int,
	x: Schema.Finite,
	y: Schema.Finite,
	yaw: Schema.Finite,
	z: Schema.Finite
})

// One of us as the enemy sees them.
export type Rival = {
	readonly id: number
	readonly isEngaged: boolean
	readonly isStanding: boolean
	readonly isWhiffing: boolean
	readonly x: number
	readonly z: number
}

export function newFoe(place: Place, dice: number) {
	const at = toWorld(place.site, HOME.x, HOME.z)
	return {
		action: 'idle',
		age: 0,
		alone: 0,
		attack: 'redLunge',
		blow: 0,
		dice,
		floor: [],
		hp: LIFE,
		isDodged: false,
		kind: 'reaper',
		lasts: 0,
		opened: 'parry',
		recoil: {left: 0, x: 0, z: 0},
		reels: 0,
		second: 0,
		sequence: 0,
		side: 1,
		stop: 0,
		target: 0,
		wait: 50,
		x: at[0],
		y: at[1],
		yaw: wrap(place.site.yaw + HOME.yaw),
		z: at[2]
	} satisfies Foe
}

type Way = {readonly far: number; readonly x: number; readonly yaw: number; readonly z: number}

export function wayTo(from: {readonly x: number; readonly z: number}, to: {readonly x: number; readonly z: number}) {
	const x = to.x - from.x
	const z = to.z - from.z
	const far = Number.max(Math.hypot(x, z), 1e-6)
	return {far, x: x / far, yaw: Math.atan2(x, z), z: z / far} satisfies Way
}

function moved(foe: Foe, way: Way, by: number) {
	return {...foe, x: foe.x + way.x * by, z: foe.z + way.z * by} satisfies Foe
}

// Seconds into what it is doing.
export function secondsOf(foe: Foe) {
	return foe.age * DT
}

export function signOf(foe: Foe) {
	return foe.action === 'attack' && secondsOf(foe) < ATTACKS[foe.attack].warn
		? Option.some(ATTACKS[foe.attack].sign)
		: Option.none<Sign>()
}

// The blade is where it can meet somebody.
export function isCutting(foe: Foe) {
	const attack = ATTACKS[foe.attack]
	const since = secondsOf(foe) - attack.warn
	return foe.action === 'attack' && since >= EDGE.foe * attack.active && since < attack.active
}

// Whether its blow reaches somebody: its target anywhere within its length, others only inside its arc.
export function isWithin(foe: Foe, id: number, at: {readonly x: number; readonly z: number}) {
	const way = wayTo(foe, at)
	const attack = ATTACKS[foe.attack]
	return (
		way.far <= attack.reach &&
		((foe.kind === 'reaper' && foe.target === id) || Math.abs(wrap(way.yaw - foe.yaw)) <= attack.arc)
	)
}

function rested(foe: Foe, from: number, to: number, crowd: number) {
	const dice = nextDice(foe.dice)
	return {
		...foe,
		action: 'idle',
		age: 0,
		dice,
		wait: ticksIn(lerp(from, to, shown(dice)) / (1 + 0.35 * Number.decrement(crowd)))
	} satisfies Foe
}

function attacking(foe: Foe) {
	const turn = nextDice(foe.dice)
	const dice = nextDice(turn)
	const share = shown(dice)
	// Never two red ones in a row.
	const isWhite = ATTACKS[foe.attack].sign === 'white'
	const white = share < 0.42 || (!isWhite && share < 0.55) ? 'overhead' : 'hookSweep'
	const isTurned = shown(turn) < 0.4
	return {
		...foe,
		action: 'attack',
		age: 0,
		attack: isWhite && share >= 0.74 ? 'redLunge' : white,
		blow: Number.increment(foe.blow),
		dice,
		isDodged: false,
		side: isTurned === (foe.side === 1) ? -1 : 1
	} satisfies Foe
}

function stalking(foe: Foe, target: Rival) {
	const way = wayTo(foe, target)
	const waited = {...foe, wait: Number.decrement(foe.wait), yaw: way.yaw} satisfies Foe
	if (way.far <= 2.75 && (waited.wait <= 0 || target.isWhiffing)) return attacking(waited)
	if (way.far > 2.3) return moved(waited, way, 3.1 * DT)
	if (way.far < 1.6) return moved(waited, way, -1.395 * DT)
	return moved(waited, {...way, x: -way.z, z: way.x}, foe.side * 0.65 * DT)
}

function striking(foe: Foe, target: Rival, crowd: number) {
	const attack = ATTACKS[foe.attack]
	const since = secondsOf(foe)
	const way = wayTo(foe, target)
	if (since < attack.warn) {
		const facing = {...foe, yaw: way.yaw} satisfies Foe
		return since < attack.warn * 0.65 && way.far > attack.reach - 0.45 ? moved(facing, way, 2.015 * DT) : facing
	}
	if (since < attack.warn + attack.active) {
		return way.far > 1.13 ? moved(foe, way, (attack.lunge / attack.active) * DT) : foe
	}
	if (foe.isDodged) {
		return {
			...foe,
			action: 'open',
			age: 0,
			isDodged: false,
			lasts: ticksIn(attack.dodged),
			opened: 'dodge'
		} satisfies Foe
	}
	return since >= attack.warn + attack.active + attack.recover ? rested(foe, 0.32, 0.62, crowd) : foe
}

// Nobody to fight: it follows whoever left for a moment, then walks home.
function returning(foe: Foe, rivals: readonly Rival[], place: Place) {
	const at = toWorld(place.site, HOME.x, HOME.z)
	const left = pipe(
		rivals,
		Array.findFirst(rival => rival.id === foe.target && rival.isStanding && foe.alone < 107),
		Option.filter(rival => wayTo(foe, rival).far > 2.28)
	)
	const way = wayTo(
		foe,
		Option.getOrElse(left, () => ({x: at[0], z: at[2]}))
	)
	if (way.far < 0.02) return {...foe, wait: 64} satisfies Foe
	return {
		...moved(foe, way, Number.min((Option.isSome(left) ? 3.4 : 2.46) * DT, way.far)),
		wait: 64,
		yaw: foe.yaw + wrap(way.yaw - foe.yaw) * (1 - Math.exp(-8 * DT))
	} satisfies Foe
}

function acting(foe: Foe, rivals: readonly Rival[], standing: readonly Rival[], place: Place) {
	const crowd = Number.max(1, standing.length)
	const isLost = !Array.some(standing, rival => rival.id === foe.target)
	const dice = nextDice(foe.dice)
	// After every rest whoever is near, but not always the same one.
	const liking = Order.mapInput(Order.Number, (rival: Rival) => {
		const taste = shown(Math.imul(dice, Number.increment(rival.id * 2)))
		return wayTo(foe, rival).far + (rival.id === foe.target ? 1.6 : 0) + taste * 2.4
	})
	const aimed =
		Array.isReadonlyArrayNonEmpty(standing) && (isLost || (foe.action === 'idle' && foe.age === 1))
			? ({...foe, dice, target: Array.min(standing, liking).id} satisfies Foe)
			: foe
	const target = Array.findFirst(standing, rival => rival.id === aimed.target)
	return Match.value(aimed.action).pipe(
		Match.when('idle', () =>
			Option.match(target, {onNone: () => returning(aimed, rivals, place), onSome: rival => stalking(aimed, rival)})
		),
		Match.when('attack', () =>
			Option.match(target, {
				onNone: () => rested(aimed, 0.32, 0.62, crowd),
				onSome: rival => striking(aimed, rival, crowd)
			})
		),
		Match.when('guard', () => (secondsOf(aimed) >= 0.14 ? attacking(aimed) : aimed)),
		Match.when('hurt', () => (aimed.age >= aimed.lasts ? rested(aimed, 0.22, 0.44, crowd) : aimed)),
		Match.when('open', () => (aimed.age >= aimed.lasts ? rested(aimed, 0.32, 0.62, crowd) : aimed)),
		Match.when('fallen', () => aimed),
		Match.exhaustive
	)
}

function recoiled(foe: Foe) {
	if (foe.recoil.left <= 0) return foe
	const fade = Math.exp(-11 * DT)
	return {
		...foe,
		recoil: {left: Number.decrement(foe.recoil.left), x: foe.recoil.x * fade, z: foe.recoil.z * fade},
		x: foe.x + foe.recoil.x * 6.5 * DT,
		z: foe.z + foe.recoil.z * 6.5 * DT
	} satisfies Foe
}

export function stepFoe(foe: Foe, rivals: readonly Rival[], place: Place) {
	if (foe.kind === 'doorman') return stepDoor(foe, rivals)
	if (foe.stop > 0) return {...foe, stop: Number.decrement(foe.stop)} satisfies Foe
	if (foe.action === 'fallen') {
		const alone = Array.some(rivals, rival => wayTo(foe, rival).far < 12) ? 0 : Number.increment(foe.alone)
		if (alone > 8 * HZ) return {...newFoe(place, foe.dice), blow: foe.blow} satisfies Foe
		return {...recoiled(foe), age: Number.increment(foe.age), alone} satisfies Foe
	}
	const engaged = Array.filter(rivals, Struct.get('isEngaged'))
	const standing = Array.filter(engaged, Struct.get('isStanding'))
	const alone = Array.isReadonlyArrayNonEmpty(standing) ? 0 : Number.increment(foe.alone)
	// Once the last of us has lain that long it has its strength again.
	const isGathered = alone === 2.5 * HZ && Array.isReadonlyArrayNonEmpty(engaged)
	// Untouched at home it would only work out the same again.
	if (alone > 1200 && Array.isReadonlyArrayEmpty(engaged)) return {...foe, alone} satisfies Foe
	// Half of an overlap is the enemy's to give way, the other half ours.
	const free = Array.reduce(
		standing,
		acting(
			{
				...recoiled(foe),
				age: Number.increment(foe.age),
				alone,
				hp: isGathered ? LIFE : foe.hp,
				reels: Number.max(0, Number.decrement(foe.reels))
			} satisfies Foe,
			rivals,
			standing,
			place
		),
		(one, rival) => {
			const way = wayTo(rival, one)
			return way.far < APART ? moved(one, way, (APART - way.far) / 2) : one
		}
	)
	const at = standOn(place, free, 0.519)
	return {...free, x: at[0], y: at[1], z: at[2]} satisfies Foe
}

export type How = typeof How.Type
export const How = Schema.Literals(['crush', 'dodge', 'fall', 'hurt', 'parry'])

// What one of us did to the enemy or about its blow, at which step. `n` counts the deeds of whoever did it.
const Done = {by: Schema.Int, n: Schema.Int, tick: Schema.Int, x: Schema.Finite, z: Schema.Finite}
export type Deed = typeof Deed.Type
export const Deed = Schema.TaggedUnion({
	Answered: {...Done, blow: Schema.Int, how: How},
	// A heavy blow is loaded by a good defence.
	Cut: {...Done, isHeavy: Schema.Boolean, isLoaded: Schema.Boolean}
})
export type Cut = typeof Deed.cases.Cut.Type
export type Answered = typeof Deed.cases.Answered.Type

// Nothing stops it in the middle of a blow.
function isPoised(foe: Foe) {
	return foe.action === 'attack' && secondsOf(foe) < ATTACKS[foe.attack].warn + ATTACKS[foe.attack].active
}

function damageOf(foe: Foe, cut: Cut) {
	if (!cut.isHeavy) {
		if (isPoised(foe)) return 4
		return foe.action === 'open' ? LIGHT.openDamage : LIGHT.damage
	}
	if (cut.isLoaded) return foe.action === 'open' ? HEAVY.openDamage : HEAVY.damage
	if (isPoised(foe)) return 8
	return foe.action === 'open' ? 30 : 16
}

function staggered(foe: Foe, cut: Cut, crowd: number) {
	const left = foe.lasts - foe.age
	// One or two light cuts fit into an opening; the loaded answer ends it.
	if (foe.action === 'open' && !cut.isHeavy && left > ticksIn(0.38)) {
		return {...foe, age: crowd > 1 ? foe.age : foe.age + ticksIn(0.22), reels: JOLT} satisfies Foe
	}
	// Several of us cannot hold it in one stagger.
	if (crowd > 1 && (foe.action === 'hurt' || foe.action === 'open')) return {...foe, reels: JOLT} satisfies Foe
	return {...foe, action: 'hurt', age: 0, lasts: ticksIn(cut.isHeavy && cut.isLoaded ? 0.48 : 0.3)} satisfies Foe
}

function guarded(foe: Foe, cut: Cut, crowd: number) {
	const way = wayTo(cut, foe)
	return {
		...(foe.action === 'guard' ? foe : ({...foe, action: 'guard', age: 0, target: cut.by} satisfies Foe)),
		recoil: {left: ticksIn(0.14), x: way.x * 0.24, z: way.z * 0.24},
		stop: crowd > 1 ? 0 : ticksIn(STOPS.blocked)
	} satisfies Foe
}

// What a cut that reached it does, and what the one who cut feels of it.
export function cutFoe(foe: Foe, cut: Cut, crowd: number) {
	const way = wayTo(cut, foe)
	if (foe.action === 'fallen') return {damage: 0, foe, result: 'missed'} as const
	if (foe.kind === 'doorman') return cutDoor(foe, cut, crowd)
	if (!cut.isHeavy && (foe.action === 'idle' || foe.action === 'guard')) {
		return {damage: 0, foe: guarded(foe, cut, crowd), result: 'blocked'} as const
	}
	const damage = damageOf(foe, cut)
	const knock = foe.action === 'open' ? 0.72 : 0.35
	const by = cut.isHeavy ? 1.35 : knock
	const landed = cut.isHeavy ? STOPS.heavy : STOPS.light
	const hit = {
		...foe,
		hp: Number.max(0, foe.hp - damage / strengthFor(crowd)),
		recoil: {left: ticksIn(cut.isHeavy ? 0.28 : 0.18), x: way.x * by, z: way.z * by},
		stop: crowd > 1 ? 0 : ticksIn(landed)
	} satisfies Foe
	if (hit.hp <= 0) {
		return {damage, foe: {...hit, action: 'fallen', age: 0, alone: 0} satisfies Foe, result: 'felled'} as const
	}
	return {damage, foe: isPoised(foe) ? hit : staggered(hit, cut, crowd), result: 'landed'} as const
}

// What one of us did about its blow.
export function answerFoe(foe: Foe, answer: Answered, crowd: number) {
	if (foe.action !== 'attack' || foe.blow !== answer.blow) return foe
	if (foe.kind === 'doorman') return answerDoor(foe, answer)
	const way = wayTo(foe, answer)
	if (answer.how === 'dodge') return answer.by === foe.target ? ({...foe, isDodged: true} satisfies Foe) : foe
	if (answer.how === 'parry') {
		return {
			...foe,
			action: 'open',
			age: 0,
			lasts: ticksIn(0.96),
			opened: 'parry',
			recoil: {left: ticksIn(0.24), x: way.x * -0.85, z: way.z * -0.85},
			stop: crowd > 1 ? 0 : ticksIn(STOPS.parried)
		} satisfies Foe
	}
	const stop = ticksIn(answer.how === 'fall' ? STOPS.fall : STOPS.hurt)
	return {
		...foe,
		recoil: {left: ticksIn(0.1), x: way.x * -0.18, z: way.z * -0.18},
		stop: crowd > 1 ? 0 : stop
	} satisfies Foe
}

// The enemy as it is drawn at this step.
export function viewOf(foe: Foe) {
	const since = secondsOf(foe)
	const warn = ATTACKS[foe.attack].warn
	const length = foe.kind === 'doorman' ? ATTACKS[foe.attack].active + 0.54 : 0.41
	const turning = foe.action === 'idle' && foe.wait === ticksIn(1.4) ? clamp(since / 1.1) : 1
	const pose = Match.value(foe.action).pipe(
		Match.when('idle', () => ({action: 'idle', progress: Option.none<number>()}) as const),
		Match.when('attack', () =>
			since < warn
				? ({action: 'warn', progress: Option.some(since / warn)} as const)
				: ({action: 'strike', progress: Option.some((since - warn) / length)} as const)
		),
		Match.when('open', () => {
			if (foe.reels > 0) return {action: 'stagger', progress: Option.some(0.7 * (1 - foe.reels / JOLT))} as const
			if (foe.opened === 'parry' && since < 0.31) {
				return {action: 'deflect', progress: Option.some(since / 0.31)} as const
			}
			return {action: 'stagger', progress: Option.some(0.28 + (0.64 * foe.age) / foe.lasts)} as const
		}),
		Match.when('hurt', () => ({action: 'stagger', progress: Option.some(since / 0.37)}) as const),
		Match.when('guard', () => ({action: 'deflect', progress: Option.some(since / 0.16)}) as const),
		Match.when('fallen', () => ({action: 'fall', progress: Option.some(since / 0.78)}) as const),
		Match.exhaustive
	)
	return {
		action: pose.action,
		at: [foe.x, foe.y, foe.z],
		attack: foe.attack,
		fallen: foe.action === 'fallen' ? secondsOf(foe) : 0,
		floor: foe.floor,
		hp: foe.hp,
		isGuarding: foe.action === 'guard',
		kind: foe.kind,
		most: foe.kind === 'doorman' ? IRON : LIFE,
		progress: Option.map(pose.progress, share => clamp(share)),
		second: foe.second === 0 ? 0 : turning,
		sign: signOf(foe),
		stop: foe.stop * DT,
		yaw: foe.yaw
	} satisfies FoeView
}
