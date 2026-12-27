// What the rules meet of the foundry: boxes that carry feet or stop them, and the edge all the way round the road.
import {Array, Number, Tuple, pipe} from 'effect'

import {Dice} from './vectors.ts'
import type {frame} from './vectors.ts'

import {add} from '#hero/frames.ts'
import type {PackedSlab} from '#rules/ground.ts'
import {soft} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Where the road's own cross sections give way to those of the bridge.
const ROAD_END = 38
// The first of the bridge after the gate.
const BRIDGE = 44
// The rail stands on the pouring side from here on.
const RAIL_FROM = 13

export type Cut = {
	readonly angle: number
	readonly at: Vec3
	readonly spot: ReturnType<typeof frame>
	readonly width: number
}

export class Decks {
	slabs: readonly PackedSlab[] = []

	// Width, depth and thickness; `at` is the middle of its top.
	add(at: Vec3, size: Vec3, kind: string, angle = 0, slope = 0) {
		this.slabs = [...this.slabs, [...at, ...size, angle, slope, kind]]
	}

	span(from: Vec3, to: Vec3, width: number, thick: number, kind: string, longer = 0) {
		const long = Math.hypot(to[0] - from[0], to[2] - from[2])
		this.add(
			[(to[0] + from[0]) / 2, (to[1] + from[1]) / 2, (to[2] + from[2]) / 2],
			[width, long + longer, thick],
			kind,
			Math.atan2(to[0] - from[0], to[2] - from[2]),
			(to[1] - from[1]) / long
		)
	}

	// A stack of crates: its top follows the topmost one, which lies a little askew.
	freight(
		at: Vec3,
		stack: {readonly rows: number; readonly scale: number; readonly seed: number; readonly yaw: number}
	) {
		const dice = new Dice(stack.seed)
		const top = Array.reduce(Array.range(1, stack.rows), {aside: 0, turn: 0}, () => ({
			aside: dice.roll() * 0.136 * stack.scale,
			turn: stack.yaw + dice.roll() * 0.208 - 0.1
		}))
		const high = (Number.decrement(stack.rows) * 1.111 + 1.073) * stack.scale
		this.add(
			[at[0] + top.aside * Math.cos(stack.yaw), at[1] + high, at[2] - top.aside * Math.sin(stack.yaw)],
			[2 * 0.749 * stack.scale, 2 * 0.588 * stack.scale, high + 0.37],
			'freight',
			top.turn
		)
	}
}

function sideOf(sign: number, at: Vec3, angle: number, width: number) {
	return [at[0] + sign * width * Math.cos(angle), at[1], at[2] - sign * width * Math.sin(angle)] satisfies Vec3
}

// Both edges of the road on either side of the gate, and the low walls of the forecourt.
export function edgesOf(lane: readonly Cut[], points: readonly Vec3[]) {
	function road(sign: number, from: number) {
		return pipe(
			lane,
			Array.drop(from),
			Array.map(one => sideOf(sign, one.at, one.angle, one.width))
		)
	}
	function bridge(sign: number) {
		return Array.flatMap(Array.range(BRIDGE, Number.decrement(points.length)), index =>
			Array.map(Array.fromNullishOr(points[index]), at => {
				const back = points[Number.decrement(index)] ?? at
				const next = points[Number.increment(index)] ?? at
				const width = (2.79 + 1.01 * soft(index - 45, 7, 17)) * 0.956
				return sideOf(sign, at, Math.atan2(back[0] - next[0], back[2] - next[2]), width)
			})
		)
	}
	const left = road(-1, RAIL_FROM)
	const right = road(1, 0)
	const front = left[0] ?? [0, 0, 0]
	const rims: readonly (readonly Vec3[])[] = [
		[
			[-8.75, -0.106, -5.1],
			[-8.75, -0.106, -10.65],
			[-9.19, -0.106, -12.1],
			[-9.19, -0.106, -15.58],
			[-7.47, -0.106, -15.58],
			[front[0], front[1], -15.58],
			front
		],
		[[3.89, 0, -1.4], [4.66, 0, -1.99], ...Array.take(right, 1)]
	]
	return {bridges: [bridge(-1), bridge(1)] as const, rims, sides: [left, right] as const}
}

export type Edges = ReturnType<typeof edgesOf>

// The outline inside which there is something to stand on.
export function outlineOf(edges: Edges) {
	return Array.map(
		[
			[-9.11, 0, 4.24] satisfies Vec3,
			...(edges.rims[0] ?? []),
			...edges.sides[0],
			...edges.bridges[0],
			...Array.reverse(edges.bridges[1]),
			...Array.reverse(edges.sides[1]),
			...Array.reverse(edges.rims[1] ?? []),
			[4.73, 0, 4.24] satisfies Vec3
		],
		at => Tuple.make(at[0], at[2])
	)
}

export type Fence = {
	readonly angle: number
	readonly edges: Edges
	readonly lane: readonly Cut[]
	readonly mouth: Vec3
	readonly points: readonly Vec3[]
}

function addGate(decks: Decks, fence: Fence) {
	const cos = Math.cos(fence.angle)
	const sin = Math.sin(fence.angle)
	// The jambs stay solid along their way back into the arch.
	const passage = pipe(fence.points, Array.drop(ROAD_END), Array.take(7))
	for (const pair of Array.zip(passage, Array.drop(passage, 1))) {
		for (const sign of [-1, 1]) {
			const x = sign * 2.15 * cos
			const z = -sign * 2.15 * sin
			decks.span(
				[pair[0][0] + x, pair[0][1] + 6, pair[0][2] + z],
				[pair[1][0] + x, pair[1][1] + 6, pair[1][2] + z],
				0.84,
				7,
				'guard'
			)
		}
	}
	for (const sign of [-1, 1]) {
		for (const pair of [
			[2.92, -6.14, 2, 2.15],
			[2.95, 1.08, 2.08, 2.38],
			[2.15, 1.23, 0.73, 1.32],
			[1.72, -3.3, 0.57, 1.05]
		] as const) {
			const u = sign * pair[0]
			decks.add(
				[fence.mouth[0] + u * cos + pair[1] * sin, fence.mouth[1] + 5, fence.mouth[2] + pair[1] * cos - u * sin],
				[pair[2], pair[3], 6],
				'guard',
				fence.angle
			)
		}
	}
}

function addRails(decks: Decks, fence: Fence) {
	// The railing is a barrier at the height of a knee, not an unseen wall.
	for (const path of [
		...fence.edges.rims,
		fence.edges.sides[0],
		fence.edges.bridges[0],
		fence.edges.sides[1],
		fence.edges.bridges[1]
	]) {
		for (const pair of Array.zip(path, Array.drop(path, 1))) {
			if (Math.hypot(pair[1][0] - pair[0][0], pair[1][2] - pair[0][2]) >= 0.001) {
				decks.span(add(pair[0], [0, 0.805, 0]), add(pair[1], [0, 0.805, 0]), 0.45, 2.805, 'rim')
			}
		}
	}
}

// Everything a body or a lens must not pass besides what it can see it stands on.
export function addGuards(decks: Decks, fence: Fence) {
	addRails(decks, fence)
	addGate(decks, fence)
	for (const pair of pipe(fence.points, Array.takeRight(1), Array.zip(Array.takeRight(fence.points, 2)))) {
		const yaw = Math.atan2(pair[1][0] - pair[0][0], pair[1][2] - pair[0][2])
		for (const sign of [-1, 1]) {
			const x = sign * 3.59
			decks.add(
				[
					pair[0][0] + x * Math.cos(yaw) + 0.436 * Math.sin(yaw),
					pair[0][1] + 4,
					pair[0][2] - x * Math.sin(yaw) + 0.436 * Math.cos(yaw)
				],
				[1.49, 1.61, 6],
				'guard',
				yaw
			)
		}
	}
	for (const shop of Array.fromNullishOr(fence.lane[24])) {
		decks.add(add(shop.spot(-5.542), [0, 1.15, 0]), [3.82, 1.44, 1.5], 'vat', shop.angle + Math.PI / 2)
	}
	for (const hoist of Array.fromNullishOr(fence.lane[26])) {
		const yaw = hoist.angle + 0.236
		// The pot on it sweeps a little wider than the trough below.
		decks.add(
			[
				hoist.at[0] - 5.254 * Math.cos(yaw) + 0.6 * Math.sin(yaw),
				hoist.at[1] + 6,
				hoist.at[2] + 5.254 * Math.sin(yaw) + 0.6 * Math.cos(yaw)
			],
			[2.43, 2.26, 7],
			'guard',
			yaw
		)
		decks.add(
			[hoist.at[0] - 6.66 * Math.cos(yaw), hoist.at[1] + 4, hoist.at[2] + 6.66 * Math.sin(yaw)],
			[2.4, 3.35, 6],
			'guard',
			yaw
		)
	}
	for (const index of Array.range(0, 4)) {
		decks.add([-9.156 - index * 0.46, 4, -4 - index * 2.79], [2.32, (1.08 + index * 0.13) * 1.52, 6], 'guard')
	}
	decks.add([-8.57, 6, -3.3], [1.35, 12.5, 8], 'guard')
	for (const x of [-5.42, 1.41]) decks.add([x, 5, 3.23], [1.45, 1.27, 6], 'guard')
	decks.add([-3.49, 1.052, -7.77], [1.65, 0.71, 1.33], 'bench', 0.29)
	decks.add([-4.52, 2.02, -7.72], [0.69, 0.76, 2.4], 'smith')
	// The beams in the passage are low enough to meet a hood that jumps, and never a floor.
	decks.add(
		[
			fence.mouth[0] - 3.52 * Math.sin(fence.angle),
			fence.mouth[1] + 5.23,
			fence.mouth[2] - 3.52 * Math.cos(fence.angle)
		],
		[4.13, 7.47, 2.72],
		'vault',
		fence.angle
	)
	// The coal store and the hanging pots come into the yard from its outer wall.
	decks.add([-8.963, 5.1, -12.585], [3.54, 7.64, 6], 'guard')
	decks.add([-8.17, 5.1, -4.022], [1.79, 4.61, 6], 'guard')
	for (const gantry of Array.fromNullishOr(fence.lane[18])) {
		const yaw = gantry.angle - 0.148
		for (const pair of [
			[-5.54, -0.47],
			[4.29, 0.47]
		] as const) {
			decks.add(
				[
					gantry.at[0] + pair[0] * Math.cos(yaw) + pair[1] * Math.sin(yaw),
					gantry.at[1] + 6,
					gantry.at[2] + pair[1] * Math.cos(yaw) - pair[0] * Math.sin(yaw)
				],
				[2.72, 3.54, 8],
				'guard',
				yaw
			)
		}
	}
}
