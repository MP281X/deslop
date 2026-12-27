// The enemy: its whole state is a plain value, and one step makes the next, so any machine can go back and work it out again.
import {Array, Match, Number, Option, Order, Schema, Struct} from 'effect'

import {AttackKey, FoeKind} from './body.ts'
import type {FoeView, Sign} from './body.ts'
import {IRON, answerDoor, cutDoor, stepDoor} from './doorman.ts'
import {clamp, lerp, nextDice, shown, wrap} from './math.ts'
import {standOn, toWorld} from './place.ts'
import type {Place} from './place.ts'
import {ATTACKS, DT, EDGE, HZ, strengthFor, ticksIn} from './timings.ts'

const LIFE = 446
const HOME = {x: 0.93, yaw: 0.31, z: -1.42}
// Steps a light cut jolts it while it is open.
const JOLT = 26
// Nearer than this the two bodies push each other away.
export const APART = 1.89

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
	ink: Schema.Int,
	isDodged: Schema.Boolean,
	kind: FoeKind,
	// Steps an opening or a stagger lasts.
	lasts: Schema.Int,
	opened: Schema.Literals(['dodge', 'parry']),
	recoil: Schema.Struct({left: Schema.Int, x: Schema.Finite, z: Schema.Finite}),
	// Steps left of the jolt a light cut gives it while it is open.
	reels: Schema.Int,
	scars: Schema.Array(Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Int])).check(
		Schema.isMaxLength(8)
	),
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
		ink: 0,
		isDodged: false,
		kind: 'reaper',
		lasts: 0,
		opened: 'parry',
		recoil: {left: 0, x: 0, z: 0},
		reels: 0,
		scars: [],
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

// Whether its blow reaches somebody: coarse arc for the gate.
export function isWithin(foe: Foe, _id: number, at: {readonly x: number; readonly z: number}) {
	const way = wayTo(foe, at)
	const attack = ATTACKS[foe.attack]
	return way.far <= attack.reach && Math.abs(wrap(way.yaw - foe.yaw)) <= attack.arc
}

function rested(foe: Foe, from: number, to: number, _crowd: number) {
	const dice = nextDice(foe.dice)
	return {...foe, action: 'idle', age: 0, dice, wait: ticksIn(lerp(from, to, shown(dice)))} satisfies Foe
}

function attacking(foe: Foe) {
	const turn = nextDice(foe.dice)
	const dice = nextDice(turn)
	const share = shown(dice)
	// Never two red ones in a row.
	const isWhite = ATTACKS[foe.attack].sign === 'white'
	const white = share < 0.42 || (!isWhite && share < 0.55) ? 'overhead' : 'hookSweep'
	const follow =
		foe.hp < (LIFE * 2) / 3 && isWhite && (foe.blow === 2 || foe.attack === 'hookSweep' || share > 0.53)
			? 'redLunge'
			: white
	const last = foe.hp < 146 ? 'overhead' : follow
	const after = foe.blow === 1 ? 'hookSweep' : last
	const isTurned = shown(turn) < 0.4
	return {
		...foe,
		action: 'attack',
		age: 0,
		attack: foe.blow === 0 ? 'overhead' : after,
		blow: Number.increment(foe.blow),
		dice,
		isDodged: false,
		second: 0,
		sequence: 0,
		side: isTurned === (foe.side === 1) ? -1 : 1
	} satisfies Foe
}

function stalking(foe: Foe, target: Rival) {
	const way = wayTo(foe, target)
	const waited = {...foe, wait: Number.decrement(foe.wait)}
	if (waited.wait > 0 && !target.isWhiffing) return waited
	const swing = attacking(waited)
	// Take off for a marked landing. Once in the air there is no tracking.
	const red = swing.attack === 'redLunge'
	const retreat = foe.hp < 146 && !red
	const range = red ? 1.13 : 1.9
	const flank = retreat ? 1.18 : 0.61
	const run = clamp(way.far - (retreat ? 3.94 : range), -1.74, 2.77)
	const across = (foe.blow === 0 ? 0 : foe.side) * (red ? 1.23 : flank)
	const x = run * way.x + across * way.z
	const z = run * way.z - across * way.x
	return {
		...swing,
		lasts: Number.round(10_000 * wrap(Math.atan2(target.x - foe.x - x, target.z - foe.z - z) - foe.yaw), 0),
		recoil: {left: 0, x, z}
	}
}

function striking(foe: Foe, _target: Rival, crowd: number) {
	const attack = ATTACKS[foe.attack]
	function travel(t: number) {
		return clamp((t / attack.warn - 0.32) / 0.51)
	}
	const since = secondsOf(foe)
	if (since < attack.warn) {
		const step = travel(since) - travel(since - DT)
		return {
			...foe,
			x: foe.x + step * foe.recoil.x,
			yaw: wrap(foe.yaw + step * foe.lasts * 0.0001),
			z: foe.z + step * foe.recoil.z
		}
	}
	if (since < attack.warn + attack.active) return foe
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

function acting(foe: Foe, standing: readonly Rival[]) {
	const crowd = Number.max(1, standing.length)
	const isLost = !Array.some(standing, rival => rival.id === foe.target)
	const dice = nextDice(foe.dice)
	// After every rest whoever is near, but not always the same one.
	const liking = Order.mapInput(Order.Number, (rival: Rival) => {
		const taste = shown(Math.imul(dice, Number.increment(rival.id * 2)))
		return (
			wayTo(foe, rival).far * 0.48 -
			Math.abs(wrap(wayTo(foe, rival).yaw - foe.yaw)) * 0.52 +
			(rival.id === foe.target ? 1.6 : 0) +
			taste * 2.4
		)
	})
	const aimed =
		Array.isReadonlyArrayNonEmpty(standing) && (isLost || (foe.action === 'idle' && foe.age === 1))
			? ({...foe, dice, target: Array.min(standing, liking).id} satisfies Foe)
			: foe
	const target = Array.findFirst(standing, rival => rival.id === aimed.target)
	return Match.value(aimed.action).pipe(
		Match.when('idle', () =>
			Option.match(target, {onNone: () => ({...aimed, wait: 64}), onSome: rival => stalking(aimed, rival)})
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
	if (foe.sequence > 0 && foe.stop === 1) return {...foe, sequence: 0, stop: 0}
	if (foe.stop > 0) return {...foe, stop: Number.decrement(foe.stop)} satisfies Foe
	if (foe.action === 'fallen') {
		return {...recoiled(foe), age: Number.increment(foe.age)} satisfies Foe
	}
	const engaged = Array.filter(rivals, Struct.get('isEngaged'))
	const standing = Array.filter(engaged, Struct.get('isStanding'))
	const alone = Array.isReadonlyArrayNonEmpty(standing) ? 0 : Number.increment(foe.alone)
	// Once the last of us has lain that long it has its strength again.
	const isGathered = alone === 2.5 * HZ && Array.isReadonlyArrayNonEmpty(engaged)
	// Untouched at home it would only work out the same again.
	if (alone > 1200 && Array.isReadonlyArrayEmpty(engaged)) return {...foe, alone} satisfies Foe
	// Keep the landings on the flat iron platform.
	const free = acting(
		{
			...recoiled(foe),
			age: Number.increment(foe.age),
			alone,
			hp: isGathered ? LIFE : foe.hp,
			ink: isGathered ? 0 : foe.ink,
			reels: Number.max(0, Number.decrement(foe.reels)),
			scars: isGathered ? [] : foe.scars
		} satisfies Foe,
		standing
	)
	const home = toWorld(place.site, HOME.x, HOME.z)

	const k = Number.min(1, 2.1 / Number.max(0.01, Math.hypot(free.x - home[0], free.z - home[2])))
	const at = standOn(
		place,
		{x: home[0] + (free.x - home[0]) * k, y: free.y, z: home[2] + (free.z - home[2]) * k},
		0.519
	)
	return {...free, x: at[0], y: at[1], z: at[2]} satisfies Foe
}

export type How = typeof How.Type
export const How = Schema.Literals(['crush', 'dodge', 'fall', 'hurt', 'catch', 'parry', 'pin', 'release'])

// What one of us did to the enemy or about its blow, at which step. `n` counts the deeds of whoever did it.
// A dropped movement sample may shift the replayed landing. Preserve the
// contact bearing from the tick of the bind and of the flanking strike.
const Done = {
	bearing: Schema.Finite,
	by: Schema.Int,
	n: Schema.Int,
	tick: Schema.Int,
	x: Schema.Finite,
	z: Schema.Finite
}
export type Deed = typeof Deed.Type
export const Deed = Schema.TaggedUnion({
	Answered: {...Done, blow: Schema.Int, how: How},
	// A heavy blow is loaded by a good defence.
	Cut: {...Done, isHeavy: Schema.Boolean, isLoaded: Schema.Boolean},
	Painted: {...Done, yaw: Schema.Finite}
})
export type Cut = typeof Deed.cases.Cut.Type
export type Answered = typeof Deed.cases.Answered.Type

// A timed release magnifies the next blow. A Catch leaves the opening for the one saved.
function opening(foe: Foe, cut: Cut) {
	if (foe.second === 1) return 0.26
	if (foe.second === 3) return 2.45
	if (foe.second === 4 && cut.by === foe.target) return 2.16
	return 1
}

function landed(foe: Foe, cut: Cut, crowd: number, options: {readonly hinge: boolean}) {
	const power = cut.isHeavy ? 38 : 21
	const damage = options.hinge ? 174 : power * opening(foe, cut)
	const hp = Number.max(0, foe.hp - damage / strengthFor(crowd))
	const waiting = foe.second === 4 && cut.by !== foe.target ? 4 : 1
	const pause = Number.max(foe.stop > 20 ? 0 : foe.stop, ticksIn(cut.isHeavy ? 0.125 : 0.083))
	return {
		damage,
		foe: {
			...foe,
			action: hp <= 0 ? 'fallen' : 'open',
			age: hp <= 0 || options.hinge ? 0 : foe.age,
			hp,
			lasts: options.hinge ? 94 : foe.lasts,
			recoil: {left: 0, x: 0, z: 0},
			reels: JOLT,
			second: options.hinge || foe.second === 2 ? 2 : waiting,
			sequence: 0,
			stop: options.hinge ? 24 : pause
		} satisfies Foe,
		result: hp <= 0 ? 'felled' : 'landed'
	} as const
}

// What a cut that reached it does, and what the one who cut feels of it.
export function cutFoe(foe: Foe, cut: Cut, crowd: number) {
	if (foe.action === 'fallen') return {damage: 0, foe, result: 'missed'} as const
	if (foe.kind === 'doorman') return cutDoor(foe, cut, crowd)
	const pin = foe.sequence > 0 && foe.stop > 0
	const side = Math.abs(wrap(cut.bearing - foe.recoil.x))
	const hinge = pin && cut.by !== foe.sequence && side > 0.53
	if (!hinge && foe.action !== 'open') return {damage: 0, foe, result: 'blocked'} as const
	// One clean riposte per opening. The rest glance off unless a bind tore the armour.
	return landed(foe, cut, crowd, {hinge})
}
function riposte(foe: Foe, answer: Answered, crowd: number) {
	const reward = answer.how === 'catch' ? 56 : 12
	const catchDamage = answer.how === 'release' ? 0 : reward
	const saved = answer.how === 'catch' ? 4 : 0
	const hp = Number.max(0, foe.hp - catchDamage / strengthFor(crowd))
	const timed = answer.how === 'release' && foe.stop >= 32 && foe.stop <= 65
	return {
		...foe,
		action: hp === 0 ? 'fallen' : 'open',
		age: 0,
		hp,
		lasts: answer.how === 'release' ? 69 : 126,
		opened: 'parry',
		second: timed ? 3 : saved,
		sequence: 0,
		stop: answer.how === 'catch' ? 31 : 12
	} satisfies Foe
}

export function answerFoe(foe: Foe, answer: Answered, crowd: number): Foe {
	if (foe.action !== 'attack' || foe.blow !== answer.blow) return foe
	if (foe.kind === 'doorman') return answerDoor(foe, answer)
	if (foe.sequence > 0 && (answer.how !== 'release' || answer.by !== foe.sequence)) return foe
	if (answer.how === 'pin') {
		return {...foe, recoil: {left: 0, x: answer.bearing, z: 0}, sequence: answer.by, stop: 108}
	}
	if (answer.how === 'dodge') return {...foe, isDodged: true}
	if (answer.how !== 'parry' && answer.how !== 'catch' && answer.how !== 'release') return foe
	return riposte(foe, answer, crowd)
}
// The enemy as it is drawn at this step.
export function viewOf(foe: Foe) {
	const since = secondsOf(foe)
	const warn = ATTACKS[foe.attack].warn
	const length = foe.kind === 'doorman' ? ATTACKS[foe.attack].active + 0.54 : 0.81
	const turning = foe.action === 'idle' && foe.wait === ticksIn(1.4) ? clamp(since / 1.1) : 1
	const leap = foe.kind === 'reaper' && foe.action === 'attack' ? clamp((since / warn - 0.32) / 0.51) : 0
	const lift = foe.hp < 146 ? 0.84 : 0.317
	const door = foe.second === 0 ? 0 : turning
	const height = 4 * leap * (1 - leap) * (foe.attack === 'redLunge' ? 1.31 : lift)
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
		at: [foe.x, foe.y + height, foe.z],
		attack: foe.attack,
		fallen: foe.action === 'fallen' ? secondsOf(foe) : 0,
		floor: foe.floor,
		hp: foe.hp,
		isGuarding: foe.action === 'guard',
		kind: foe.kind,
		most: foe.kind === 'doorman' ? IRON : LIFE,
		progress: Option.map(pose.progress, share => clamp(share)),
		second: foe.kind === 'reaper' ? foe.sequence : door,
		sign: signOf(foe),
		stop: foe.stop * DT,
		yaw: foe.yaw
	} satisfies FoeView
}
