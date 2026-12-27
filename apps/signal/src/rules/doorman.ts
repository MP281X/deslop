// The lock holds until somebody answers. The answer opens the door for everyone, not just the target.
import {Array, Number, Option, Order, pipe} from 'effect'

import type {Blow} from './body.ts'
import type {Answered, Cut, Foe, Rival} from './foe.ts'
import {clamp, nextDice, shown, wrap} from './math.ts'
import {GATE, WHOLE, cooling, cracked} from './threshold.ts'
import {ATTACKS, DT, EDGE, HZ, strengthFor, ticksIn} from './timings.ts'

const FIRST: readonly Blow[] = ['slam', 'sweep', 'shove', 'late', 'slide', 'drop', 'shove', 'slam', 'sweep', 'late']
const SECOND: readonly Blow[] = [
	'jab',
	'arm',
	'crush',
	'hook',
	'slide',
	'drop',
	'jab',
	'arm',
	'crush',
	'hook',
	'arm',
	'jab'
]
export const IRON = 360
const CHANGE = ticksIn(1.4)

export function doorman(dice: number, blow = 0) {
	return {
		...GATE,
		action: 'idle',
		age: 0,
		alone: 0,
		attack: 'slam',
		blow,
		dice,
		floor: WHOLE,
		hp: IRON,
		isDodged: false,
		kind: 'doorman',
		lasts: 0,
		opened: 'parry',
		recoil: {left: 0, x: 0, z: 0},
		reels: 0,
		second: 0,
		sequence: 0,
		side: 1,
		stop: 0,
		target: 0,
		wait: 60,
		yaw: 0.09
	} satisfies Foe
}

function rest(foe: Foe, wait: number) {
	return {...foe, action: 'idle', age: 0, isDodged: false, wait} satisfies Foe
}

function ready(foe: Foe, standing: Array.NonEmptyReadonlyArray<Rival>) {
	const dice = nextDice(foe.dice)
	const target = Array.min(
		standing,
		Order.mapInput(
			Order.Number,
			(one: Rival) => (one.id === foe.target ? 2 : 0) + shown(Math.imul(dice, Number.increment(one.id * 2)))
		)
	)
	const list = foe.second > 0 ? SECOND : FIRST
	const attack = list[foe.sequence % list.length] ?? 'slide'
	return {
		...foe,
		action: 'attack',
		age: 0,
		attack,
		blow: Number.increment(foe.blow),
		dice,
		sequence: Number.increment(foe.sequence),
		target: target.id
	} satisfies Foe
}

function warning(foe: Foe, standing: Array.NonEmptyReadonlyArray<Rival>) {
	const spec = ATTACKS[foe.attack]
	const one = pipe(
		standing,
		Array.findFirst(rival => rival.id === foe.target),
		Option.getOrElse(() => Array.headNonEmpty(standing))
	)
	if (foe.age * DT < spec.warn - 0.32) {
		const turn = wrap(Math.atan2(one.x - foe.x, one.z - foe.z) - foe.yaw)
		return {...foe, target: one.id, yaw: wrap(foe.yaw + clamp(turn, -0.068, 0.068))} satisfies Foe
	}
	if (foe.age === ticksIn(spec.warn + spec.active * EDGE.foe)) {
		const reach = foe.attack === 'drop' ? 1.65 : 2.52
		const floor = cracked(foe.floor, {x: foe.x + Math.sin(foe.yaw) * reach, z: foe.z + Math.cos(foe.yaw) * reach})
		return {...foe, floor} satisfies Foe
	}
	if (foe.age * DT < spec.warn + spec.active) return foe
	if (foe.isDodged) return {...foe, action: 'open', age: 0, lasts: ticksIn(spec.dodged), opened: 'dodge'} satisfies Foe
	if (foe.age * DT < spec.warn + spec.active + spec.recover) return foe
	return rest(foe, foe.sequence > 6 && foe.sequence % 2 === 1 ? 4 : 31)
}

function fallen(before: Foe, rivals: readonly Rival[], alone: number) {
	const near = Array.some(rivals, one => Math.hypot(one.x - before.x, one.z - before.z) < 12)
	if (!near && alone > 8 * HZ) return doorman(before.dice, before.blow)
	return {
		...before,
		age: Number.increment(before.age),
		alone: near ? 0 : alone,
		floor: cooling(before.floor)
	} satisfies Foe
}

export function stepDoor(before: Foe, rivals: readonly Rival[]) {
	const standing = Array.filter(rivals, one => one.isEngaged && one.isStanding)
	const alone = Array.isReadonlyArrayNonEmpty(standing) ? 0 : Number.increment(before.alone)
	if (before.action === 'fallen') return fallen(before, rivals, alone)
	if (alone > 2 * HZ) return before.alone > 2 * HZ ? before : {...doorman(before.dice, before.blow), alone}
	const floor = cooling(before.floor)
	if (before.stop > 0) return {...before, floor, stop: Number.decrement(before.stop)} satisfies Foe
	const foe = {
		...before,
		age: Number.increment(before.age),
		alone,
		floor,
		reels: Number.max(0, Number.decrement(before.reels))
	} satisfies Foe
	if (!Array.isReadonlyArrayNonEmpty(standing)) return rest(foe, 60)
	if (foe.action === 'open') return foe.age < foe.lasts ? foe : rest(foe, 27)
	if (foe.action === 'attack') return warning(foe, standing)
	if (foe.age <= foe.wait) return foe
	return ready(foe, standing)
}

export function cutDoor(foe: Foe, cut: Cut, crowd: number) {
	if (foe.action !== 'open') return {damage: 0, foe, result: 'blocked'} as const
	const plain = cut.isHeavy ? 28 : 17
	const damage = cut.isLoaded ? 48 : plain
	const hp = Number.max(0, foe.hp - damage / strengthFor(crowd))
	const hit = {...foe, hp, reels: 26} satisfies Foe
	if (hp <= 0) {
		return {damage, foe: {...hit, action: 'fallen', age: 0, alone: 0} satisfies Foe, result: 'felled'} as const
	}
	return {
		damage,
		foe: foe.second === 0 && hp <= IRON / 2 ? {...rest(hit, CHANGE), second: 1, sequence: 0} : hit,
		result: 'landed'
	} as const
}

export function answerDoor(foe: Foe, answer: Answered) {
	if (answer.how === 'dodge') return {...foe, isDodged: true} satisfies Foe
	if (answer.how === 'parry' && ATTACKS[foe.attack].sign === 'white') {
		return {...foe, action: 'open', age: 0, lasts: ticksIn(1.48), opened: 'parry'} satisfies Foe
	}
	return foe
}
