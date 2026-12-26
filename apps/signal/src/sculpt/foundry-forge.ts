// What the foundry works with: pots of metal, hearths, cranes, the great wheel and the keep behind it, and the houses.
import {Array, Number, Option} from 'effect'

import {CLOTH, FRONT, KILN, WEAR} from './foundry-clay.ts'
import {moved, sideways} from './foundry-kit.ts'
import type {Kit} from './foundry-kit.ts'
import {Dice, OUT, scaled} from './vectors.ts'

import {UP, add, cross, unit} from '#hero/frames.ts'
import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

export type PotOptions = {
	readonly chain: number
	// How far the metal falls out of it.
	readonly fall: number
	// Whether it falls on something that can be seen.
	readonly isCaught?: boolean
	readonly radius: number
	readonly tip: number
}

function buildPour(kit: Kit, pot: PotOptions, start: Vec3) {
	const size = pot.radius
	// Over the lower lip first, then straight down.
	const bend = Number.min(0.28, size / Number.max(0.01, pot.fall))
	function at(share: number) {
		return [
			start[0] + Math.sin(pot.tip) * size * 0.708 * (1 - Math.exp((-share * 4) / bend)),
			start[1] - (pot.fall + start[1]) * share,
			start[2] + 0.12 * Math.sin(pot.tip) * size
		] satisfies Vec3
	}
	Array.reduce([...Array.map([0.035, 0.14, 0.347, 0.552, 0.84, 1], share => share * bend), 1], 0, (last, share) => {
		kit.drum(at(last), at(share), WEAR.glow, {end: 0.119 * size, sides: 7, start: 0.112 * size})
		return share
	})
	if (pot.isCaught !== true) return
	const end = at(1)
	kit.drum(add(end, UP, 0.15), add(end, UP, 0.023), WEAR.glow, {
		cap: Option.none(),
		end: 0.223 * size,
		sides: 9,
		start: 0.117 * size
	})
}

export function buildPot(kit: Kit, pot: PotOptions) {
	const size = pot.radius
	const axis = unit([-Math.sin(pot.tip), Math.cos(pot.tip), -0.074 - 0.263 * Math.sin(pot.tip)])
	const across = unit(cross(axis, OUT))
	const over = unit(cross(across, axis))
	const open = Option.none<number>()
	function at(high: number, x = 0, z = 0) {
		return add(add(scaled(axis, size * high), across, x * size), OUT, z * size)
	}
	function rim(turn: number, reach: number, high: number) {
		return add(add(at(high), across, reach * size * Math.cos(turn)), over, reach * size * Math.sin(turn))
	}
	kit.drum(at(0), at(1.84), WEAR.pot, {cap: open, end: 1.193 * size, rows: [0.143, 0.972], sides: 22, start: size})
	kit.drum(at(0.15), at(0.37), WEAR.iron, {cap: open, end: 1.11 * size, sides: 22, start: 1.061 * size})
	kit.drum(at(1.66), at(1.92), WEAR.iron, {end: 1.269 * size, sides: 22, start: 1.249 * size})
	kit.drum(at(-0.081), at(0.098), WEAR.iron, {cap: open, end: 1.101 * size, sides: 22, start: 1.08 * size})
	kit.drum(at(-0.079), at(0.234), WEAR.clinker, {
		cap: open,
		end: size * 0.845,
		rows: [0.031, 0.798],
		sides: 22,
		start: size * 0.957
	})
	forRange(0, 22, index => {
		const from = (index * 2 * Math.PI) / 22
		const to = (Number.increment(index) * 2 * Math.PI) / 22
		kit.face(
			[rim(from, 1.081, -0.08), rim(to, 1.081, -0.08), rim(to, 0.953, -0.08), rim(from, 0.953, -0.08)],
			WEAR.clinker,
			[
				[index / 22, 0.325],
				[Number.increment(index) / 22, 0.325],
				[Number.increment(index) / 22, 0.718],
				[index / 22, 0.718]
			]
		)
		kit.face([at(0.171), rim(from, 0.931, 0.171), rim(to, 0.931, 0.171)], WEAR.glow)
		if (index % 2 !== 0) return
		kit.beam(rim(from, 1.027, 0.226), rim(from, 1.176, 1.79), size * 0.087, size * 0.074, WEAR.timber)
		kit.drum(rim(from, 1.086, 0.252), rim(from, 1.164, 0.252), WEAR.iron, {
			end: size * 0.051,
			sides: 6,
			start: size * 0.052
		})
	})
	const middle = at(1.023)
	const eye = add(middle, UP, size * 1.624)
	for (const side of [-1, 1]) {
		const pivot = moved(middle, 0, 0, side * size * 1.103)
		kit.drum(middle, moved(pivot, 0, 0, side * size * 0.206), WEAR.timber, {
			end: size * 0.223,
			sides: 9,
			start: size * 0.207
		})
		kit.beam(pivot, moved(eye, 0, 0, side * 0.102 * size), 0.152 * size, 0.101 * size, WEAR.iron)
	}
	forRange(0, Math.ceil(pot.chain / (0.568 * size)), index => {
		const turn = index * Math.PI * 0.5 + 0.32 + 0.096 * Math.sin(index * 1.147)
		kit.ring(
			add(eye, UP, index * 0.568 * size + size * 0.178),
			{
				across: scaled(sideways(turn), 0.254 * size),
				deep: 0.161 * size,
				over: scaled(UP, 0.413 * size),
				parts: 12,
				thick: 0.146 * size
			},
			WEAR.iron
		)
	})
	buildPour(kit, pot, at(0.021, -0.085))
}

export function buildAnvil(kit: Kit) {
	kit.box([0, 0.239, 0], [0.865, 0.471, 0.632], WEAR.brick, {cap: WEAR.road, taper: 0.73})
	kit.box([0, 0.487, 0], [0.763, 0.137, 0.534], WEAR.iron)
	kit.box([0, 0.631, 0], [0.591, 0.22, 0.311], WEAR.iron, {taper: 0.7})
	kit.box([0, 0.786, 0], [0.427, 0.161, 0.305], WEAR.iron, {taper: 1.71})
	kit.box([0, 0.894, 0], [1.012, 0.192, 0.409], WEAR.kerb, {cap: WEAR.iron})
	kit.drum([0.494, 0.881, 0], [0.94, 0.963, 0], WEAR.iron, {end: 0.034, sides: 7, start: 0.17})
	kit.box([-0.027, 1.005, 0.047], [1.113, 0.047, 0.096], WEAR.glow, {yaw: 0.13})
}

export function buildHearth(kit: Kit) {
	kit.box([0, 0.461, 0], [3.921, 1.04, 1.54], WEAR.kerb, {cap: WEAR.iron, taper: 0.923})
	kit.box([0, 1.015, 0], [4.144, 0.221, 1.54], WEAR.timber)
	for (const side of [-1, 1]) {
		kit.box([0, 1.156, side * 0.648], [3.92, 0.166, 0.216], WEAR.iron)
		kit.box([0, 1.117, side * 0.749], [3.91, 0.067, 0.067], WEAR.iron)
	}
	kit.box([0, 1.13, 0], [3.72, 0.079, 1.116], WEAR.glow)
	for (const side of [-1, 1]) {
		kit.box([side * 1.976, 1.102, 0], [0.253, 0.183, 1.529], WEAR.iron)
		kit.box([side * 1.736, 0.371, 0.773], [0.237, 0.746, 0.181], WEAR.timber)
	}
}

// `reach` is how far its arm goes out, below zero to the left.
export function buildCrane(kit: Kit, reach: number) {
	const high = Math.abs(reach)
	const end: Vec3 = [reach, high * 0.917, 0]
	kit.drum([0, 0, 0], [0, 0.91 * high, 0], WEAR.timber, {end: 0.181, sides: 7, start: 0.287})
	kit.box([0, 0.43, 0], [0.924, 0.85, 1.15], WEAR.brick)
	kit.beam([0, 0.61 * high, 0], end, 0.256, 0.311, WEAR.timber)
	kit.beam([0, 0.317 * high, 0], [reach * 0.73, high * 0.831, 0], 0.174, 0.231, WEAR.timber)
	function cable(share: number) {
		return [share * reach, high * (0.881 + 0.036 * share - 0.073 * Math.sin(Math.PI * share)), 0] satisfies Vec3
	}
	forRange(0, 8, index => {
		kit.beam(cable(index / 8), cable(Number.increment(index) / 8), 0.044, 0.043, WEAR.timber)
	})
	kit.drum(moved(end, 0, 0, -0.191), moved(end, 0, 0, 0.191), WEAR.iron, {end: 0.242, sides: 9, start: 0.242})
	kit.beam(end, [reach, high * 0.169, 0], 0.066, 0.066, WEAR.iron)
	kit.drum([reach, 0, 0], [reach, high * 0.158, 0], WEAR.pot, {
		cap: Option.some(WEAR.glow),
		end: high * 0.142,
		sides: 9,
		start: high * 0.117
	})
}

// So far out from the hub of the wheel, and so far round.
function onRim(turn: number, reach: number, z: number) {
	return [reach * Math.cos(turn), reach * Math.sin(turn), z] satisfies Vec3
}

// One of the blocks the wheel's rim is built of.
function buildBlock(
	kit: Kit,
	block: {
		readonly from: number
		readonly half: number
		readonly inner: number
		readonly outer: number
		readonly to: number
	}
) {
	forRange(0, 4, part => {
		const from = block.from + ((block.to - block.from) * part) / 4
		const to = block.from + ((block.to - block.from) * Number.increment(part)) / 4
		for (const z of [block.half, -block.half]) {
			kit.face(
				[
					onRim(from, block.inner, z),
					onRim(from, block.outer, z),
					onRim(to, block.outer, z),
					onRim(to, block.inner, z)
				],
				WEAR.kerb
			)
		}
		for (const reach of [block.outer, block.inner]) {
			kit.face(
				[
					onRim(from, reach, block.half),
					onRim(from, reach, -block.half),
					onRim(to, reach, -block.half),
					onRim(to, reach, block.half)
				],
				WEAR.kerb
			)
		}
	})
	for (const turn of [block.from, block.to]) {
		kit.face(
			[
				onRim(turn, block.inner, -block.half),
				onRim(turn, block.outer, -block.half),
				onRim(turn, block.outer, block.half),
				onRim(turn, block.inner, block.half)
			],
			WEAR.kerb
		)
	}
}

export function buildWheel(kit: Kit) {
	forRange(2, 17, index => {
		const from = (index * 2 * Math.PI) / 17 + 0.0014
		const to = (Number.increment(index) * 2 * Math.PI) / 17 - 0.0014
		buildBlock(kit, {
			from,
			half: 3.88 + 0.34 * Math.sin(9 * index),
			inner: 21.92 + 0.19 * Math.cos(index * 57),
			outer: 30.48 + 0.38 * Math.sin(index * 91),
			to
		})
		if (index % 3 !== 0) return
		const crack = onRim(from + 0.05, 26.3, 4.48)
		kit.beam(onRim(from, 30.35, 4.478), crack, 0.32, 0.13, WEAR.kerb, OUT)
		kit.beam(crack, onRim(from + 0.036, 23.8, 4.4), 0.29, 0.17, WEAR.kerb, OUT)
	})
	// One of its ten spokes has broken away.
	for (const index of Array.filter(Array.range(0, 9), spoke => spoke !== 8)) {
		const spoke = onRim((2 * Math.PI * index) / 10 + Math.PI * 0.5, 1, 0)
		kit.beam(scaled(spoke, 3.911), scaled(spoke, 26.86), 5.87, 5.92, WEAR.kerb, OUT)
		kit.beam(scaled(spoke, 21.998), scaled(spoke, 27.461), 6.39, 7.37, WEAR.kerb, OUT)
		const nail = scaled(spoke, 27.128)
		kit.drum(add(nail, OUT, 4.14), add(nail, OUT, 4.68), WEAR.iron, {end: 0.949, sides: 7, start: 0.849})
	}
	for (const pair of [
		[6.37, 4.319, WEAR.iron],
		[4.863, 5.113, WEAR.kerb],
		[2.861, 5.716, WEAR.glow]
	] as const) {
		kit.drum([0, 0, -pair[1]], [0, 0, pair[1]], pair[2], {end: pair[0], sides: 16, start: pair[0] * 1.067})
	}
}

export function buildKeep(kit: Kit) {
	kit.box([0, 18.212, -12], [54.2, 36.75, 23.88], WEAR.footing)
	forRange(-2, 3, index => {
		const x = index * 10.56
		kit.plate([x, 13.43, 0.017], 10.531, 19.518, index === 0 ? WEAR.shutters : KILN)
		kit.arch([x, 7.8, 0.56], {deep: 1.796, high: 25.466, thick: 1.193, wide: 8.62})
		kit.box([x + 4.87, 18.711, 1.82], [1.83, 33.776, 2.199], WEAR.brick, {cap: WEAR.iron, taper: 0.689})
	})
	kit.box([0, 36.948, -11.72], [56.36, 2.104, 25.35], WEAR.kerb, {cap: WEAR.road})
	kit.plate([-3.47, 12.42, 2.481], 5.56, 21.371, CLOTH.long)
	kit.plate([8.331, 18.63, 2.482], 3.871, 14.751, CLOTH.long)
}

// The bent timbers under the rock over the pouring lane.
export function buildRib(kit: Kit, rib: {readonly deep: number; readonly high: number; readonly wide: number}) {
	function at(index: number, out: number) {
		const turn = (index * Math.PI * 0.5) / 11
		return [
			rib.wide * (1 - Math.cos(turn)) - 0.817 * out * Math.cos(turn),
			rib.high * Math.sin(turn) + 0.912 * out * Math.sin(turn),
			0
		] satisfies Vec3
	}
	kit.box([-0.676, -6.887, 0], [2.29, 14.01, rib.deep * 1.519], WEAR.footing, {cap: WEAR.brick, taper: 0.763})
	forRange(0, 11, index => {
		const next = Number.increment(index)
		kit.beam(at(index, 0), at(next, 0), rib.deep * 0.839, 0.469, WEAR.timber, OUT)
		kit.beam(at(index, 1), at(next, 1), rib.deep, 1.252, WEAR.footing, OUT)
		if (index % 3 === 0) kit.beam(at(index, 0), at(index, 1), rib.deep * 0.919, 0.128, WEAR.iron, OUT)
	})
}

export type HouseOptions = {
	readonly hasChimneys?: boolean
	// Whether it stands so far off that small things are left out.
	readonly isFar?: boolean
	readonly seed: number
	// Which of the five trades works in it.
	readonly trade: number
}

// The chimneys on a roof: the middle of each cap, and how high it stands over the roof.
export function chimneysOf(house: HouseOptions) {
	if (house.hasChimneys !== true) return []
	const dice = new Dice(house.seed)
	return Array.makeBy(2 + (house.trade % 2), index => {
		const x = -3.11 + index * 2.234 + dice.roll() * 0.61
		return {high: 1.097 + dice.roll() * 2.694, x, z: -2.71 - 2.8 * dice.roll()}
	})
}

export const CHIMNEY_CAP: Vec3 = [0.784, 0.193, 1.014]

export function chimneyTop(chimney: {readonly high: number}) {
	return 5.969 + chimney.high
}

function buildLoft(kit: Kit, house: HouseOptions) {
	for (const side of [-1, 1]) {
		kit.arch(
			[side * 2.186, 0.009, 0.033],
			{deep: 0.581, high: 4.7, thick: 0.372, wide: 3.54},
			{parts: house.isFar === true ? 5 : 10}
		)
		kit.box([2.31 + side * 0.487, 3.436, 0.703], [0.068, 3.728, 0.073], WEAR.iron)
	}
	kit.beam([2.31, 5.408, -0.323], [2.31, 5.408, 1.89], 0.21, 0.356, WEAR.timber)
	kit.box([2.31, 1.573, 0.754], [1.348, 0.812, 1.138], WEAR.pot, {cap: WEAR.clinker, taper: 1.292})
}

function buildLeanTo(kit: Kit) {
	kit.face(
		[
			[-4, 0.032 + 2.55, 1.52],
			[2, 2.631, 1.42],
			[2, 3.781, -0.039],
			[-4, 3.797, -0.044]
		],
		CLOTH.short
	)
	kit.box([-1, 0.126, 0.543], [6, 0.249, 1.531], WEAR.timber, {cap: WEAR.road})
	for (const x of [-3.91, 1.9]) kit.beam([x, 0.129, 1.194], [x + 0.062, 2.71, 1.313], 0.112, 0.154, WEAR.timber)
	kit.beam([2.313, 4.931, 0.111], [4.34, 2.637, 0.111], 0.159, 0.163, WEAR.iron)
}

function buildBalcony(kit: Kit, house: HouseOptions) {
	kit.box([-0.57, 2.325, 0.538], [7.875, 0.513, 1.733], WEAR.kerb)
	kit.plate([0.525, 1.363, 1.422], 2.42, 2.15, CLOTH.long)
	forRange(-3, 3, index => {
		kit.box([index * 1.336, 3.039, 1.32], [0.139, 1.11, 0.164], WEAR.timber)
	})
	kit.box([-0.622, 3.561, 1.32], [7.246, 0.168, 0.201], WEAR.timber)
	if (house.isFar === true) return
	for (const x of [-3.8, 2.6]) kit.beam([x, 1.4, -0.01], [x, 2.143, 1.27], 0.246, 0.3, WEAR.footing)
}

function buildPipes(kit: Kit, house: HouseOptions) {
	for (const pair of [
		[
			[-0.646, 0.009, 0.044],
			[-0.646, 3.741, 0.044]
		],
		[
			[-0.646, 3.74, 0.044],
			[3.27, 3.74, 0.044]
		],
		[
			[3.27, 3.74, 0.044],
			[3.27, 5.843, 0.044]
		]
	] as const) {
		kit.drum(pair[0], pair[1], WEAR.timber, {end: 0.294, sides: house.isFar === true ? 5 : 9, start: 0.296})
	}
	if (house.isFar === true) return
	for (const y of [1.01, 2.891]) {
		kit.drum([-0.646, y, 0.044], [-0.646, y + 0.196, 0.044], WEAR.iron, {end: 0.347, sides: 8, start: 0.347})
	}
}

function buildKiln(kit: Kit) {
	kit.plate([-1.99, 0.1, 0.041], 2.834, 3.581, WEAR.shutters)
	for (const x of [-3.989, 0.38, 3.94]) {
		kit.box([x, 2.98, 0.062], [0.698, 6.041, 0.911], WEAR.footing, {cap: WEAR.iron, taper: 0.73})
	}
	kit.box([2.327, 4.63, 0.379], [3.721, 0.321, 1.343], WEAR.brick)
}

const TRADES = [buildLoft, buildLeanTo, buildBalcony, buildPipes, buildKiln] as const
const FRONTS = [FRONT, Number.increment(FRONT), FRONT + 2, FRONT + 3, KILN] as const
const FLANKS = [KILN, WEAR.brick, WEAR.gatefront, Number.increment(FRONT), FRONT] as const

export function buildHouse(kit: Kit, house: HouseOptions) {
	const front = FRONTS[house.trade] ?? FRONT
	const flank = FLANKS[house.trade] ?? KILN
	kit.box([0, 2.799, -3.69], [9.37, 5.596, 6.964], WEAR.brick)
	kit.plate([0, 0.034, -0.181], 9.34, 5.472, front)
	kit.box([0, 5.756, -3.6], [9.61, 0.488, 7.23], WEAR.kerb, {cap: WEAR.road})
	for (const side of [-1, 1]) {
		kit.box([side * 4.429, 2.727, -0.188], [0.576, 5.481, 0.617], WEAR.brick, {cap: WEAR.iron, taper: 0.853})
		kit.plate([4.704 * side, 0.051, -3.587], 6.78, 5.249, flank, {yaw: side * Math.PI * 0.5})
	}
	TRADES[house.trade]?.(kit, house)
	for (const chimney of chimneysOf(house)) {
		kit.box([chimney.x, 6 + 0.5 * chimney.high, chimney.z], [0.711, chimney.high, 0.897], WEAR.brick, {
			cap: WEAR.iron,
			taper: 0.813
		})
		kit.box([chimney.x, chimneyTop(chimney), chimney.z], CHIMNEY_CAP, WEAR.iron)
	}
}
