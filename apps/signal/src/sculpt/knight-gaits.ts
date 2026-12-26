// How the knight stands, walks, runs and stops, out of recordings of people doing that. Frames of the takes are in `#hero/SOURCES.md`.
import {Function, Number} from 'effect'

import {CHEST, FEET, HEAD, PELVIS} from './knight-keys.ts'
import type {Keys} from './knight-keys.ts'
import {blurred, evenly, through} from './knight-lines.ts'
import {perform} from './knight-performer.ts'
import type {Take} from './knight-takes.ts'
import {add, between} from './vectors.ts'

import {FOOT, PART} from '#hero/row.ts'
import {clamp, forRange, lerp, soft} from '#rules/math.ts'

// How far the ankle is above the floor.
const ANKLE = 0.125
// The right boot, then the left one half a stride later.
const BOOTS: readonly Boot[] = [
	{foot: FEET[0], late: 0, side: -1},
	{foot: FEET[1], late: 0.5, side: 1}
]
// How the running boot rolls from its heel over its toes, by the share of a stride since it landed.
const ROLL = through([
	[-0.14, -0.15],
	[-0.048, -0.1],
	[0, -0.038],
	[0.066, 0.008],
	[0.15, 0.16],
	[0.23, 0.7],
	[0.31, 1.23],
	[0.4, 1.53],
	[0.86, 0]
])
const WALK_ROLL = through([
	[-0.095, -0.28],
	[0, -0.165],
	[0.105, 0],
	[0.34, 0],
	[0.45, 0.141],
	[0.584, 0.89],
	[0.74, 0.52],
	[0.91, -0.28]
])
// Where a boot is around its middle while on guard, by the share of a stride since it was under the hips.
const PACE = through([
	[-0.5, 0],
	[-0.406, 0.222],
	[-0.32, 0.314],
	[-0.245, 0.294],
	[0, 0],
	[0.245, -0.294],
	[0.32, -0.314],
	[0.41, -0.216],
	[0.5, 0]
])

type Boot = {readonly foot: number; readonly late: number; readonly side: number}

export type ClipOptions = {
	readonly count?: number
	readonly end: number
	readonly face?: number
	readonly start: number
}

// The share of a stride since a moment, counted from `early` before it.
function phaseOf(at: number, early: number) {
	return at + early - Math.floor(at + early) - early
}

// A piece of a take in even time. Its hips stay in place.
export function clip(take: Take, cut: ClipOptions) {
	const keys: Keys = perform({
		...cut,
		frames: [
			[0, cut.start],
			[1, cut.end]
		],
		take,
		times: evenly(cut.count ?? 37)
	})
	const last = Number.decrement(keys.count)
	for (const part of [PART.hips, PART.hips + 2]) {
		const [from, to] = [keys.read(0, part), keys.read(last, part)]
		keys.edit(part, (value, row) => clamp(value - (from * (1 - keys.time(row)) + to * keys.time(row)), -0.095, 0.095))
	}
	return keys
}

function landRunning(keys: Keys) {
	for (const boot of BOOTS) {
		keys.edit(boot.foot, value => boot.side * (0.077 + 0.51 * Math.abs(value)))
		keys.tune(
			[Number.increment(boot.foot), 1, 0.024],
			[boot.foot + 2, 1.085],
			[boot.foot + FOOT.knee, 1, boot.side * 0.047]
		)
		keys.edit(boot.foot + FOOT.yaw, value => clamp(value, -0.23, 0.23))
		forRange(0, keys.count, row => {
			const since = phaseOf(keys.time(row) - boot.late, 0.14)
			const held = soft((since + 0.106) / 0.103) * soft((0.395 - since) / 0.151)
			const pitch = ROLL(since)
			const [cos, sin] = [Math.cos(pitch), Math.sin(pitch)]
			const lift = 0.036 * soft((since - 0.26) / 0.16) * soft((0.79 - since) / 0.2)
			const high = ANKLE * cos + (sin > 0 ? 0.18 * sin : -ANKLE * sin)
			const ahead = 0.22 - 3.54 * since + 0.18 * (1 - cos) + ANKLE * sin
			keys.put(row, boot.foot + FOOT.stands, soft((since + 0.023) / 0.033) * soft((0.27 - since) / 0.045))
			keys.put(row, boot.foot + FOOT.pitch, lerp(keys.read(row, boot.foot + FOOT.pitch), pitch, held))
			keys.put(row, Number.increment(boot.foot), lerp(keys.read(row, Number.increment(boot.foot)), high, held) + lift)
			keys.put(row, boot.foot + 2, lerp(keys.read(row, boot.foot + 2), ahead, held))
		})
	}
}

export function runOf(take: Take) {
	const keys: Keys = perform({
		frames: [
			[0, 40],
			[0.5, 81],
			[1, 121]
		],
		take,
		times: evenly(39)
	})
	const [from, to] = [keys.read(0, PART.hips + 2), keys.read(Number.decrement(keys.count), PART.hips + 2)]
	function late(row: number) {
		return keys.time(row) - 0.5
	}
	keys.edit(PART.hips + 2, (value, row) => value - (keys.time(row) * (to - from) + from))
	keys.edit(Number.increment(PART.hips), (value, row) => 0.919 + (value - 0.91) * 1.6 - 0.115 * late(row))
	keys.edit(CHEST.lean, (value, row) => value + 0.208 * late(row) + 0.182)
	keys.tune(
		[PART.hips, 1.35 * 1.47],
		[PELVIS.yaw, 1.9, -0.105 * 1.9],
		[CHEST.yaw, 1.68, -0.015 * 1.68 - 0.038],
		[PELVIS.lean, 0.73, 0.062, CHEST.lean],
		[HEAD.lean, 0.46, 0.049, CHEST.lean],
		[CHEST.lean, 1, 0.108],
		[PELVIS.roll, 1.2],
		[CHEST.roll, 1.23 * 1.44],
		[HEAD.yaw, 0.68],
		[PART.lead, 0, 0.081],
		[PART.free, 1, 0.139],
		[Number.increment(PART.free), 1, -0.096],
		[PART.free + 2, 1.55, 0.074],
		[PART.elbows + 3, 1, 0.15],
		[PART.elbows + 5, 1.41],
		[CHEST.yaw, 1.16]
	)
	keys.edit(CHEST.roll, (value, row) => value + 0.33 * keys.read(row, CHEST.yaw))
	keys.carry(Function.constant(1))
	keys.edit(PART.blade, (value, row) => value - 0.136 + 0.48 * keys.read(row, CHEST.yaw))
	keys.edit(
		Number.increment(PART.blade),
		(value, row) => value + 0.235 + 0.4 * (keys.read(row, Number.increment(PART.free)) + 0.18)
	)
	keys.edit(PART.hand, (value, row) => value + 0.038 + keys.read(row, PART.hand + 2) * 0.11)
	keys.cycle(9)
	landRunning(keys)
	return keys
}

export function stopOf(take: Take) {
	const keys: Keys = perform({
		frames: [
			[0, 72],
			[0.18, 104],
			[0.32, 128],
			[0.7, 188],
			[1, 248]
		],
		take,
		times: evenly(36)
	})
	keys.tune(
		[Number.increment(PART.hips), 1, 0.05],
		[PART.hips + 2, 0],
		[PELVIS.yaw, 0.7],
		[CHEST.yaw, 0.8],
		[CHEST.lean, 1, 0.123],
		[PELVIS.lean, 0.67, 0, CHEST.lean],
		[HEAD.yaw, 0.65],
		[HEAD.lean, 1, 0.075],
		[PART.free, 1, 0.04]
	)
	keys.sway(PART.hips + 2, [
		[0, -0.24],
		[0.22, 0.015],
		[0.42, 0.122],
		[0.68, 0.057],
		[1, 0]
	])
	keys.step(FEET[0], [
		[0, -0.15, 0.237, 0.02, 3, -10, 0],
		[0.14, -0.185, 0.14, 0.42, 12, -7, 0],
		[0.2, -0.19, ANKLE, 0.437, 19, 0, 1],
		[0.67, -0.19, ANKLE, 0.437, 19, 0, 1],
		[0.85, -0.22, 0.193, 0.18, 2, 4, 0],
		[1, -0.218, ANKLE, 0.059, -6, 0, 1]
	])
	keys.step(FEET[1], [
		[0, 0.2, ANKLE, -0.05, 25, 0, 1],
		[0.28, 0.225, ANKLE, -0.215, 59, 0, 1],
		[0.66, 0.225, ANKLE, -0.215, 59, 0, 1],
		[0.9, 0.238, ANKLE, -0.18, 26, 0, 1],
		[1, 0.238, ANKLE, -0.18, 23, 0, 1]
	])
	keys.carry(row => 1 - soft((keys.time(row) - 0.05) / 0.75))
	return keys
}

export function guardOf(take: Take) {
	const keys: Keys = perform({
		face: 0,
		frames: [
			[0, 12],
			[0.42, 39],
			[1, 60]
		],
		take,
		times: evenly(52)
	})
	const middle = keys.mean(Number.increment(PART.hips))
	keys.stand()
	keys.edit(Number.increment(PART.hips), value => 0.963 + (value - middle) * 0.9)
	keys.tune(
		[PART.hips + 2, 0.48],
		[CHEST.lean, 0.18, 0.143],
		[PELVIS.lean, 0, 0.09],
		[CHEST.yaw, 0.85],
		[HEAD.lean, 0.19, 0.097],
		[HEAD.yaw, 0.4]
	)
	keys.place(PART.hand, at => between(at, [-0.042, -0.438, 0.43], 0.92))
	keys.aim(at => between(at, [0.14, 0.365, 0.92], 0.95))
	keys.cycle(18)
	return keys
}

// The weight goes from heel to toe instead of swaying about the middle.
export function idleOf(take: Take) {
	const keys: Keys = clip(take, {count: 85, end: 2928, face: -85, start: 2472})
	keys.tune(
		[PART.hips, 1.09],
		[Number.increment(PART.hips), 1, 0.024],
		[PART.hips + 2, 0.48],
		[CHEST.lean, 0.24, 0.022],
		[PELVIS.lean, 0.24],
		[CHEST.roll, 0.68],
		[CHEST.yaw, 0.51, -0.115],
		[PELVIS.yaw, 0.48],
		[HEAD.yaw, 0.29],
		[HEAD.lean, 0.44, 0.045, CHEST.lean],
		[PART.lead, 0, 0.024]
	)
	keys.lay(HEAD.yaw, blurred(keys.column(HEAD.yaw), 3.8))
	keys.place(PART.free, at => add(between(at, [0.374, -0.67, 0.092], 0.54), [0.086, 0, 0.06]))
	keys.pose(
		Number.increment(PART.hips),
		[
			[0, 1.036],
			[0.25, 1.045],
			[0.5, 1.033],
			[0.71, 1.041],
			[1, 1.036]
		],
		0.62
	)
	keys.stand([-0.218, 0.059, -6], [0.238, -0.18, 23])
	keys.carry(Function.constant(0))
	keys.cycle(18)
	return keys
}

export function walkOf(take: Take) {
	const keys: Keys = clip(take, {count: 51, end: 282, face: 92, start: 136})
	keys.tune(
		[Number.increment(PART.hips), 1, 0.016],
		[CHEST.lean, 1, 0.23],
		[PELVIS.lean, 1, 0.175],
		[CHEST.yaw, 1.46],
		[HEAD.lean, 1, 0.118],
		[PART.lead, 0, 0.035],
		[PART.free, 1, 0.083],
		[PART.free + 2, 1, 0.15]
	)
	for (const boot of BOOTS) {
		const foot = boot.foot
		keys.tune([foot, 1, boot.side * 0.059], [Number.increment(foot), 1, 0.009])
		keys.edit(foot + FOOT.yaw, value => clamp(value, -0.24, 0.24))
		forRange(0, keys.count, row => {
			const since = phaseOf(keys.time(row) - boot.late, 0.094)
			const stands = soft((since + 0.04) / 0.065) * soft((0.565 - since) / 0.09)
			const pitch = lerp(keys.read(row, foot + FOOT.pitch), WALK_ROLL(since), 0.84)
			const ahead = 0.315 - since * 1.52 + ANKLE * Math.sin(pitch)
			keys.put(row, foot + FOOT.stands, stands)
			keys.put(row, foot + FOOT.pitch, pitch)
			keys.put(row, Number.increment(foot), lerp(keys.read(row, Number.increment(foot)), ANKLE, stands))
			keys.put(row, foot + 2, lerp(keys.read(row, foot + 2), ahead, stands))
		})
	}
	keys.carry(Function.constant(0.17))
	keys.cycle(9)
	return keys
}

export function startOf(take: Take) {
	const keys: Keys = clip(take, {count: 25, end: 186, face: 90, start: 128})
	keys.edit(CHEST.lean, (value, row) => value + 0.183 + 0.31 * soft(keys.time(row) / 0.7))
	keys.edit(Number.increment(PART.hips), (value, row) => value - 0.075 * soft(keys.time(row) / 0.64))
	keys.tune(
		[PELVIS.lean, 0.65, 0, CHEST.lean],
		[HEAD.lean, 0.45, 0, CHEST.lean],
		[HEAD.yaw, 0.3],
		[PART.free, 1, 0.086],
		[PART.free + 2, 1, 0.12],
		[FEET[0], 1, -0.085],
		[FEET[1], 1, 0.085]
	)
	keys.carry(row => 0.3 + 0.7 * soft(keys.time(row) / 0.48))
	return keys
}

export function turnOf(take: Take) {
	const keys: Keys = clip(take, {end: 136, start: 26})
	keys.tune(
		[CHEST.yaw, 1, -0.21],
		[CHEST.lean, 1, 0.22],
		[PELVIS.lean, 1, 0.11],
		[CHEST.roll, 1, -0.286],
		[PELVIS.roll, 1, -0.105],
		[Number.increment(PART.hips), 1, 0.01],
		[PART.free, 1, 0.124],
		[PART.free + 2, 1, 0.15],
		[PART.lead, 0, 0.075]
	)
	keys.carry(Function.constant(0.84))
	return keys
}

type PaceOptions = {
	// How much lower the boots swing than the performer's feet.
	readonly bias: number
	readonly isForward?: boolean
	readonly isSideways?: boolean
	// When the right boot is under the hips.
	readonly under: number
}

function paceFoot(keys: Keys, boot: Boot, gait: PaceOptions) {
	const isSideways = gait.isSideways === true
	const [aside, ahead] = [keys.mean(boot.foot), keys.mean(boot.foot + 2)]
	keys.edit(Number.increment(boot.foot), value => Number.max(ANKLE, value - gait.bias))
	keys.edit(boot.foot, value => 0.222 * boot.side + (value - aside) * (isSideways ? 1.15 : 0.51))
	keys.edit(boot.foot + 2, value => 0.152 * boot.side + (value - ahead) * 0.75)
	keys.tune([boot.foot + FOOT.yaw, 0.37], [boot.foot + FOOT.pitch, 0.55])
	if (isSideways) keys.tune([boot.foot + 2, 0.36, boot.side * 0.119])
	const way = (gait.isForward === true ? 1 : -1) * (isSideways ? 0.8 : 1)
	const middle = (isSideways ? 0.247 : 0.152) * boot.side
	forRange(0, keys.count, row => {
		const since = phaseOf(keys.time(row) - gait.under - boot.late, 0.5)
		const swing = soft((Math.abs(since) - 0.208) / 0.104)
		const lift = 0.027 + clamp(keys.read(row, Number.increment(boot.foot)) - ANKLE, 0, 0.118)
		const along = middle + PACE(since) * way
		// Going sideways a boot is set wider still.
		keys.put(row, isSideways ? boot.foot : boot.foot + 2, isSideways ? along * 0.78 + boot.side * 0.098 : along)
		keys.put(row, boot.foot + FOOT.stands, 1 - swing)
		keys.put(
			row,
			Number.increment(boot.foot),
			ANKLE + swing * lift * (0.8 + 0.2 * soft((Math.abs(since) - 0.288) / 0.113))
		)
	})
}

// Steps on guard, retimed so that each boot is set down when it bears weight.
function paceOf(keys: Keys, gait: PaceOptions) {
	const middle = keys.mean(Number.increment(PART.hips))
	keys.edit(Number.increment(PART.hips), value => 0.926 + (value - middle) * 1.14)
	keys.tune(
		[CHEST.yaw, 0.48, -0.24],
		[PELVIS.yaw, 0.56, -0.123],
		[HEAD.yaw, 0.18],
		[HEAD.lean, 0.25, 0.12],
		[CHEST.lean, 0.38, 0.19],
		[PELVIS.lean, 0.29],
		[PART.lead, 0, 0.038]
	)
	keys.tremble(0.17, () => [-0.077, 1.103, 0.51])
	keys.waver(0.13, [0.16, 0.33, 0.92])
	for (const boot of BOOTS) paceFoot(keys, boot, gait)
	keys.cycle(4)
	return keys
}

export function forwardOf(take: Take) {
	return paceOf(clip(take, {count: 39, end: 282, face: 92, start: 136}), {bias: 0.016, isForward: true, under: 0.244})
}

export function backOf(take: Take) {
	return paceOf(clip(take, {count: 39, end: 288, face: -90, start: 138}), {bias: 0.014, under: 0.742})
}

export function sidewaysOf(take: Take) {
	return paceOf(clip(take, {count: 39, end: 303, face: 180, start: 115}), {bias: 0.148, isSideways: true, under: 0.602})
}
