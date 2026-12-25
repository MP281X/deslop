// The soft parts: the dark limbs between the blocks, and the cape. Laid round what they cover, last, so that nothing comes through.
import {Array, Number, Tuple} from 'effect'

import {PAGES} from './cape.ts'
import type {Net} from './clear.ts'
import type {Cut} from './cut.ts'
import type {Friend} from './friends.ts'
import {Side, foreOf} from './skeleton.ts'
import type {Limb, Sided, Trunk} from './skeleton.ts'

import {across, add, cross, mix, sub, unit} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {NIGHTY, OWN, WHITE} from '#shape/carve.ts'
import {placeBy} from '#shape/pile.ts'

const CORNERS = 6
const LINING = [0, 0.07, 0.15, 0.28, 0.42, 0.57, 0.73, 0.89, 1.05] as const

const THIGH: readonly Girth[] = [
	[-0.06, 0.068, 0.072],
	[0.12, 0.084, 0.088],
	[0.6, 0.07, 0.074],
	[0.98, 0.052, 0.056],
	[1.75, 0.04, 0.04],
	[2, 0.038, 0.038]
]
const SLEEVE: readonly Girth[] = [
	[-0.18, 0.04, 0.04],
	[0.02, 0.066, 0.07],
	[0.55, 0.052, 0.056],
	[1, 0.044, 0.048],
	[1.95, 0.034, 0.034]
]
const TAU = Math.PI * 2

// Along the limb: 0 to 1 the first bone, 1 to 2 the second; then how wide and how deep.
type Girth = readonly [number, number, number]

function limb(cut: Cut, bones: Limb, girths: readonly Girth[], side: Vec3) {
	const first = sub(bones[1], bones[0])
	const second = sub(bones[2], bones[1])
	const d1 = unit(first)
	const d2 = unit(second)
	const rows = Array.map(girths, girth => {
		const u = girth[0]
		const bent = u > 1 ? d2 : unit(add(d1, d2))
		const way = u < 1 ? d1 : bent
		const at = u <= 1 ? add(bones[0], first, u) : add(bones[1], second, Number.decrement(u))
		const x = unit(across(side, way))
		const y = cross(way, x)
		return Array.makeBy(CORNERS, j => {
			const g = ((j + 0.5) / CORNERS) * TAU
			return add(add(at, x, Math.cos(g) * girth[1]), y, Math.sin(g) * girth[2])
		})
	})
	cut.sheet(rows, {
		foot: false,
		head: false,
		tint: NIGHTY,
		uv: (i, j) => [0.65 + (j / CORNERS) * 0.45, 1.94 + (i / girths.length) * 0.4],
		wrap: true
	})
}

type Hoop = readonly [at: Vec3, x: Vec3, z: Vec3, wide: number, deep: number]

function tube(cut: Cut, hoops: readonly Hoop[]) {
	cut.sheet(
		Array.map(hoops, hoop =>
			Array.makeBy(8, j => {
				const g = ((j + 0.5) / 8) * TAU
				return add(add(hoop[0], hoop[1], Math.cos(g) * hoop[3]), hoop[2], Math.sin(g) * hoop[4])
			})
		),
		{
			foot: false,
			head: false,
			tint: NIGHTY,
			uv: (i, j) => [0.65 + (j / 8) * 0.45, 1.94 + (i / hoops.length) * 0.4],
			wrap: true
		}
	)
}

export function dressLimbs(cut: Cut, trunk: Trunk, legs: Sided<Limb>, arms: Sided<Limb>) {
	for (const side of Side.literals) {
		limb(cut, legs[side], THIGH, trunk.hips.x)
		limb(cut, arms[side], SLEEVE, foreOf(trunk.chest, arms[side]).x)
	}
	tube(cut, [
		[placeBy(trunk.chest, [0, 0.33, 0]), trunk.chest.x, trunk.chest.z, 0.052, 0.056],
		[placeBy(trunk.chest, [0, 0.17, 0]), trunk.chest.x, trunk.chest.z, 0.068, 0.066]
	])
	tube(cut, [
		[placeBy(trunk.chest, [0, -0.05, 0]), trunk.chest.x, trunk.chest.z, 0.098, 0.084],
		[
			placeBy(trunk.hips, [0, 0.16, 0]),
			unit(mix(trunk.chest.x, trunk.hips.x, 0.5)),
			unit(mix(trunk.chest.z, trunk.hips.z, 0.5)),
			0.086,
			0.073
		],
		[placeBy(trunk.hips, [0, 0.02, 0]), trunk.hips.x, trunk.hips.z, 0.104, 0.084]
	])
}

function sheetAcross(j: number) {
	return 0.06 + (j / Number.decrement(PAGES.length)) * 1.68
}

function lining(i: number, j: number) {
	return Tuple.make(sheetAcross(j), 1.32 + i * 0.06)
}

// The clasp across his chest.
function clasp(chest: Trunk['chest'], low: number, out: number) {
	return Array.makeBy(5, j => {
		const u = Number.decrement(j / 2)
		const k = 1 - u * u
		return placeBy(chest, [-u * 0.142, 0.226 - 0.052 * k + low, 0.076 + 0.056 * k ** 0.6 + out])
	})
}

export function dressCape(cut: Cut, net: Net, trunk: Trunk, friend: Friend) {
	const last = Number.decrement(net.length)
	cut.sheet(Array.take(net, last), {
		back: {tint: (i, j) => (friend.isMarked(i, j) ? OWN : WHITE), uv: (i, j) => [sheetAcross(j), LINING[i] ?? 0]},
		fold: (i, j) => (i > 1 && j % 2 === 1 ? 0.72 : -1),
		foot: false,
		rim: 1.3,
		tint: OWN,
		uv: lining
	})
	// The lining turned up at the hem: his colour, seen from behind.
	cut.sheet(Array.drop(net, Number.decrement(last)), {
		back: {tint: () => OWN, uv: lining},
		rim: 1.3,
		tint: OWN,
		uv: lining
	})
	cut.sheet([clasp(trunk.chest, 0.016, 0), clasp(trunk.chest, -0.018, 0.006)], {
		rim: 0.9,
		tint: OWN,
		uv: (i, j) => [2 + j * 0.05, 0.3 + i * 0.05]
	})
}
