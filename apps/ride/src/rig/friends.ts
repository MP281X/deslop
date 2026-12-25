// Eight friends, told apart by colour, by what is painted on the back of the cape, and by one small thing on the hood. One entry each.
import {Array, Function, Number, Tuple} from 'effect'

import {BIG} from './shell.ts'

import {add, cross, mix, sub, unit} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {DUSK, NIGHTY, OWN, concrete, fin, leather, plate, ring, steel} from '#shape/carve.ts'
import {HOME, within} from '#shape/pile.ts'
import type {Pile, PolyOptions} from '#shape/pile.ts'

const TURN = 1.22
const LOUDLY: PolyOptions = {pen: 0.8, tint: OWN}

// Where on the moon's rim its corner lies.
function arc(i: number) {
	return -0.45 + (i / 7) * (Math.PI + 0.9)
}

export type Friend = {
	readonly colour: Vec3
	// The cells of the cape's back that carry his colour: rows go down, columns from his left.
	readonly isMarked: (row: number, column: number) => boolean
	readonly thing: (pile: Pile) => void
}

function horns(pile: Pile) {
	for (const side of [-1, 1]) {
		pile.loft(
			Array.map(
				[
					[0.118, 0.15, 0.02, 0.052],
					[0.19, 0.225, 0.015, 0.046],
					[0.222, 0.32, 0.02, 0.034],
					[0.196, 0.42, 0.045, 0.006]
				] as const,
				horn =>
					Array.map(ring(0, horn[3], horn[3], 5), p =>
						Tuple.make(side * (horn[0] + p[0] * 0.8), horn[1] + p[0] * 0.5, horn[2] + p[1])
					)
			),
			concrete,
			LOUDLY
		)
	}
}

function leaves(pile: Pile) {
	const foot: Vec3 = [0, 0.235, 0.02]
	const tip: Vec3 = [0.012, 0.345, 0.015]
	const way = unit(sub(tip, foot))
	const x = unit(cross([0.3, 0.2, 1], way))
	const y = cross(way, x)
	function round(p: Vec3, r: number) {
		return Array.map(ring(0, r, r * 0.7, 4), q => add(add(p, x, q[0]), y, q[1]))
	}
	pile.loft([round(foot, 0.02), round(mix(foot, tip, 0.5), 0.016), round(tip, 0.004)], concrete, {
		pen: 0.9,
		tint: NIGHTY
	})
	for (const l of [0.22, -0.17]) {
		pile.poly(
			[
				[0.006, 0.325, 0.015],
				[l * 0.42, 0.4, 0.085],
				[l, 0.43, 0.01],
				[l * 0.45, 0.392, -0.06],
				[l * 0.5, 0.352, 0.012]
			],
			[
				[0, 1, 2, 3],
				[0, 1, 4],
				[1, 2, 4],
				[2, 3, 4],
				[3, 0, 4]
			],
			concrete,
			LOUDLY
		)
	}
}

function crown(pile: Pile) {
	for (const spike of [
		[-1.25, 0.1],
		[-0.42, 0.19],
		[0.42, 0.13],
		[1.25, 0.2]
	] as const) {
		const x = Math.sin(spike[0]) * 0.13
		const y = 0.25 - Math.abs(spike[0]) * 0.055
		const z = 0.04 - 0.05 * Math.cos(spike[0])
		pile.poly(
			[
				[x - 0.052, y - 0.05, z + 0.026],
				[x + 0.052, y - 0.05, z + 0.026],
				[x + Math.sin(spike[0]) * 0.03, y + spike[1], z],
				[x + 0.052, y - 0.05, z - 0.026],
				[x - 0.052, y - 0.05, z - 0.026]
			],
			[
				[0, 1, 2],
				[1, 3, 2],
				[3, 4, 2],
				[4, 0, 2],
				[0, 1, 3, 4]
			],
			concrete,
			LOUDLY
		)
	}
}

// Right through.
function arrow(pile: Pile) {
	const c = Math.cos(TURN)
	const s = Math.sin(TURN)
	// The pile is a brush: its frame is where it draws.
	const brush = pile
	brush.frame = within(brush.frame, {
		at: [0, 0.1, -0.04],
		x: [c * 0.94, c * 0.34, -s],
		y: [-0.34, 0.94, 0],
		z: [s * 0.94, s * 0.34, c]
	})
	pile.loft([ring(-0.4, 0.013, 0.013, 5), ring(0.36, 0.013, 0.013, 5)], leather, {pen: 0.7, tint: DUSK})
	pile.loft([ring(0.33, 0.044, 0.018, 4), ring(0.45, 0.003, 0.003, 4)], steel, {pen: 0.8})
	for (const side of [-1, 1]) {
		fin(
			pile,
			[
				[0, side * 0.01, -0.24],
				[0, side * 0.072, -0.3],
				[0, side * 0.072, -0.43],
				[0, side * 0.01, -0.38]
			],
			0.008
		)
	}
}

export const FRIENDS: readonly [Friend, ...(readonly Friend[])] = [
	// Bare: a hood with a mask in it.
	{colour: [1, 0.27, 0.09], isMarked: Function.constFalse, thing: Function.constVoid},
	{
		colour: [0.1, 0.62, 0.6],
		isMarked: (i, j) => i > 1 && (j === 3 || j === 4),
		thing: pile => {
			fin(
				pile,
				Array.map(
					[
						[0, 0],
						[0.1, -0.015],
						[0.23, -0.115],
						[0.34, -0.25],
						[0.2, -0.215],
						[0.17, -0.175],
						[0.1, -0.15],
						[0.03, -0.075]
					] as const,
					p => Tuple.make(0.17 + p[0] * 0.16, p[0] + 0.1, p[1] - 0.01)
				),
				0.01
			)
		}
	},
	{
		colour: [0.96, 0.74, 0.16],
		isMarked: i => i < 4,
		thing: pile => {
			const outer = Array.makeBy(8, i => Tuple.make(Math.cos(arc(i)) * 0.155, Math.sin(arc(i)) * 0.155))
			const inner = Array.makeBy(8, i =>
				Tuple.make(
					Math.cos(arc(i)) * 0.105,
					Math.sin(arc(i)) * 0.112 + 0.05 * (1 - Math.abs(Number.decrement(i / 3.5))) - 0.012
				)
			)
			const outline = [...outer, ...Array.reverse(inner)]
			function at(z: number) {
				return Array.map(outline, p => Tuple.make(p[0], p[1] + 0.318, z))
			}
			plate(
				pile,
				at(-0.058),
				at(-0.022),
				Array.makeBy(7, i => [i, Number.increment(i), 14 - i, 15 - i]),
				{...LOUDLY, soft: 0.6}
			)
		}
	},
	{colour: [0.2, 0.38, 0.92], isMarked: (_, j) => j > 3, thing: horns},
	{
		colour: [0.94, 0.42, 0.62],
		isMarked: i => i === 3 || i === 5,
		thing: pile => {
			pile.loft(
				Array.map(
					[
						[0.205, 0.03],
						[0.235, 0.08],
						[0.295, 0.098],
						[0.355, 0.078],
						[0.385, 0.028]
					] as const,
					(b, i) => Array.map(ring(0, b[1], b[1], 7, i * 0.2), p => Tuple.make(p[0], b[0], p[1] - 0.095))
				),
				concrete,
				{...LOUDLY, soft: 0.9}
			)
		}
	},
	{colour: [0.5, 0.74, 0.16], isMarked: (i, j) => i > 2 && i < 6 && j > 1 && j < 6, thing: leaves},
	{colour: [0.52, 0.26, 0.78], isMarked: (i, j) => i > 0 && (j === 1 || j === 6), thing: crown},
	{colour: [0.15, 0.13, 0.2], isMarked: i => i > 4, thing: arrow}
]

export function friendOf(tone: number) {
	return FRIENDS[tone % FRIENDS.length] ?? FRIENDS[0]
}

export function wear(friend: Friend) {
	return (pile: Pile) => {
		const brush = pile
		brush.frame = within(BIG, HOME)
		friend.thing(brush)
		brush.frame = HOME
	}
}
