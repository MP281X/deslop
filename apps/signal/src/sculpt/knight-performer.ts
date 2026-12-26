// Lays a recorded performer under a move: turned to the front, seen at the frames asked for, and read into the columns of `knight-keys.ts`.
import {Array, Number} from 'effect'

import {CHEST, DEGREE, FEET, HEAD, Keys, PELVIS, unitOf} from './knight-keys.ts'
import {smoothLine, through} from './knight-lines.ts'
import type {Points} from './knight-lines.ts'
import type {Take} from './knight-takes.ts'
import {frame, scaled} from './vectors.ts'

import {UP, add, cross} from '#hero/frames.ts'
import {FOOT, PART} from '#hero/row.ts'
import {clamp, soft} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const SIDES = ['Right', 'Left'] as const

function headingOf(way: Vec3) {
	return Math.atan2(way[0], way[2]) / DEGREE
}

function middleOf(one: readonly Vec3[], other: readonly Vec3[]) {
	return Array.zipWith(one, other, (a, b) => scaled(add(a, b), 0.5))
}

export type PerformOptions = {
	// Which way the performer looks, in degrees; without it, the way they walk.
	readonly face?: number
	// Which frame of the recording is seen when.
	readonly frames: Points
	readonly take: Take
	readonly times: readonly number[]
}

class Performer {
	private readonly face: number
	private readonly frames: readonly number[]
	private readonly take: Take

	constructor(options: PerformOptions) {
		const line = through(options.frames)
		this.take = options.take
		this.frames = Array.map(options.times, at => line(at))
		this.face = options.face ?? this.walk()
	}

	private walk() {
		const hips = middleOf(this.take.place('LeftUpLeg'), this.take.place('RightUpLeg'))
		return headingOf(add(hips[Number.decrement(hips.length)] ?? UP, hips[0] ?? UP, -1))
	}

	private front(list: readonly Vec3[]) {
		const turn = frame([0, 0, 0], -this.face * DEGREE)
		return Array.map(list, at => turn(...at))
	}

	private sample(values: readonly number[]) {
		const line = smoothLine(Array.range(0, Number.decrement(values.length)), values)
		return Array.map(this.frames, line)
	}

	private seen(list: readonly Vec3[]) {
		const [x, y, z] = Array.map([0, 1, 2], axis => this.sample(Array.map(list, at => at[axis] ?? 0)))
		return Array.map(this.frames, (_frame, row) => [x?.[row] ?? 0, y?.[row] ?? 0, z?.[row] ?? 0] satisfies Vec3)
	}

	joint(name: string) {
		return this.seen(this.front(this.take.place(name)))
	}

	// Half way between a joint of the left and that of the right.
	middle(name: string) {
		return this.seen(this.front(middleOf(this.take.place(`Left${name}`), this.take.place(`Right${name}`))))
	}

	// Which way the line between them looks.
	heading(name: string) {
		const left = this.front(this.take.place(`Left${name}`))
		const right = this.front(this.take.place(`Right${name}`))
		return this.sample(Array.zipWith(left, right, (a, b) => headingOf(cross(add(a, b, -1), UP))))
	}

	look() {
		return this.sample(Array.map(this.front(this.take.ahead('Head')), headingOf))
	}

	// How far that line leans to the side.
	roll(name: string) {
		return Array.zipWith(this.joint(`Left${name}`), this.joint(`Right${name}`), (a, b) =>
			Math.asin(unitOf(add(a, b, -1))[1])
		)
	}
}

export function perform(options: PerformOptions) {
	const performer = new Performer(options)
	const keys = new Keys(options.times)
	const hips = performer.middle('UpLeg')
	const chest = performer.middle('Arm')
	const spine = performer.joint('Spine')
	const lean = Array.zipWith(chest, hips, (high, low) => Math.atan2(high[2] - low[2], high[1] - low[1]))
	keys.lay(CHEST.yaw, performer.heading('Arm'))
	keys.lay(CHEST.lean, lean)
	keys.lay(CHEST.roll, performer.roll('Arm'))
	keys.lay(HEAD.yaw, performer.look())
	keys.lay(PART.lead, lean)
	keys.lay(PELVIS.yaw, performer.heading('UpLeg'))
	keys.lay(PELVIS.roll, performer.roll('UpLeg'))
	keys.tune(
		[CHEST.yaw, DEGREE],
		[HEAD.yaw, DEGREE],
		[PELVIS.yaw, DEGREE],
		[HEAD.lean, 0.45, 0, CHEST.lean],
		[HEAD.roll, 0.3, 0, CHEST.roll],
		[PELVIS.lean, 0.77, 0, CHEST.lean],
		[CHEST.lean, 1.06],
		[PART.two, 0, 1]
	)
	keys.edit(PART.lead, value => clamp(0.01 + 0.095 * value, 0, 0.1))
	keys.edit(PART.waist, (_value, row) => {
		const low = add(spine[row] ?? UP, hips[row] ?? UP, -1)
		return Math.atan2(low[2], low[1]) - (lean[row] ?? 0)
	})
	keys.place(PART.hips, (_at, row) => hips[row] ?? UP)
	const middle = [keys.mean(PART.hips), 0, keys.mean(PART.hips + 2)] satisfies Vec3
	const [right, left] = [performer.joint('RightHand'), performer.joint('LeftHand')]
	keys.aim((_at, row) => add(right[row] ?? UP, left[row] ?? UP, -1))
	Array.forEach(SIDES, (side, index) => {
		const foot = FEET[index] ?? FEET[0]
		const ankle = performer.joint(`${side}Foot`)
		const toes = performer.joint(`${side}ToeBase`)
		const knee = performer.joint(`${side}Leg`)
		const elbow = performer.joint(`${side}ForeArm`)
		const hand = performer.joint(`${side}Hand`)
		keys.place(foot, (_at, row) => {
			const [x, y, z] = ankle[row] ?? UP
			return [x - keys.read(row, PART.hips), y + 0.025, z - keys.read(row, PART.hips + 2)]
		})
		const pointed = Array.zipWith(toes, ankle, (to, from) => unitOf(add(to, from, -1)))
		keys.edit(foot + FOOT.yaw, (_value, row) => clamp(headingOf(pointed[row] ?? UP), -80, 80) * DEGREE)
		keys.edit(foot + FOOT.pitch, (_value, row) => clamp(-Math.asin((pointed[row] ?? UP)[1]) - 0.24, -0.6, 1.65))
		keys.edit(foot + FOOT.stands, (_value, row) => soft((0.176 - keys.read(row, Number.increment(foot))) / 0.045))
		keys.place(foot + FOOT.knee, (_at, row) => add(knee[row] ?? UP, hips[row] ?? UP, -1))
		keys.place(PART.elbows + 3 * index, (_at, row) => add(elbow[row] ?? UP, chest[row] ?? UP, -1))
		// Every arm of the knight is as long below its elbow.
		keys.place(PART.hand + 3 * index, (_at, row) => {
			const from = elbow[row] ?? UP
			return add(add(from, chest[row] ?? UP, -1), unitOf(add(hand[row] ?? UP, from, -1)), 0.31)
		})
	})
	keys.place(PART.hips, at => add(at, middle, -1))
	return keys
}
