// The living ink that fills the armour: a volume along the back and the limbs that seals the hollow joints, and drawn strands that fray past its edge.
import {Array, Function, Number, Schema, Struct} from 'effect'

import {BufferGeometry, Float32BufferAttribute} from 'three'

import {joinPatches, patchOf} from './patch.ts'
import file from './spirit.json' with {type: 'json'}

const NONE = [0, 0, 0, 0, 0, 0] as const
// Of the three strands past each joint: how wide, how far down, and how far out on an arm and a leg.
const STRANDS = [
	{arm: 58, down: 0, leg: 66, wide: 0.105},
	{arm: -28, down: 58, leg: -28, wide: 0.068},
	{arm: 48, down: -103, leg: 104, wide: 0.084}
]

const Ring = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite])
// Rings of the volume, in millimetres and pixels of the painted sheet. The waist: bone, height, half width, half depth, down the sheet, half its width there.
// A limb: height, half width, half depth, down the sheet, its middle there, half its width there.
// oxlint-disable-next-line effecttsgo/schema-sync -- This file is part of the code, and the ink needs it before anything is drawn.
const RINGS = Schema.decodeUnknownSync(
	Schema.Struct({arm: Schema.Array(Ring), thigh: Schema.Array(Ring), waist: Schema.Array(Ring)})
)(file)

type Point = {
	// Which way the stroke lies, and how strongly it moves.
	readonly brush: readonly [number, number, number]
	// The bone it follows, and what it is: 0 waist, 1 arm, 2 leg, 3 strand.
	readonly part: readonly [number, number]
	readonly place: readonly [number, number, number]
	readonly uv: readonly [number, number]
}

function waistOf(face: number) {
	return patchOf<Point>({
		columns: 15,
		cut: 'spirit',
		isHole: Function.constFalse,
		pointAt: (column, row) => {
			const ring = RINGS.waist[row] ?? NONE
			const angle = (column / 15 - 0.5) * Math.PI
			const x = Math.sin(angle)
			const z = Math.cos(angle)
			const down = Math.sin(Math.PI * Number.min(1, row / 13))
			const frayed = row > 13 ? 32 * Math.sin(7 * x + row) * Math.sin((3.14 * (row - 13)) / 3) : 0
			return {
				brush: [x, z, 1],
				part: [ring[0], 0],
				place: [
					x * ring[2],
					ring[1] + frayed,
					z * ring[3] * face * (1 + 0.035 * down) + 18 + 9 * Math.sin(Math.PI * Number.min(1, row / 12))
				],
				uv: [320 + x * ring[5], ring[4]]
			}
		},
		rows: Number.decrement(RINGS.waist.length)
	})
}

type Limb = {readonly bone: number; readonly isLeg: boolean; readonly side: number}

function limbOf(limb: Limb, face: number) {
	const rings = limb.isLeg ? RINGS.thigh : RINGS.arm
	return patchOf<Point>({
		columns: 9,
		cut: 'spirit',
		isHole: Function.constFalse,
		pointAt: (column, row) => {
			const ring = rings[row] ?? NONE
			const angle = (column / 9 - 0.5) * Math.PI
			const x = Math.sin(angle)
			const z = Math.cos(angle)
			const inward = limb.isLeg ? 0 : -limb.side * 21 * (1 - Number.min(1, row / 6))
			const frayed = row > 7 ? 19 * Math.cos(8 * x + limb.bone) * Math.sin((3.14 * (row - 7)) / 4) : 0
			return {
				brush: [x, z, Number.max(0, 1.3 - row * 0.07)],
				part: [limb.bone, limb.isLeg ? 2 : 1],
				place: [x * ring[1] + inward, ring[0] + frayed, face * z * ring[2]],
				uv: [320 + (ring[4] - 320) * limb.side + x * ring[5], ring[3]]
			}
		},
		rows: Number.decrement(rings.length)
	})
}

// Drawn past the outer edge of the joint, each on its own.
function strandOf(limb: Limb, index: number) {
	const strand = STRANDS[index] ?? {arm: 0, down: 0, leg: 0, wide: 0}
	return patchOf<Point>({
		columns: 4,
		cut: 'spirit',
		isHole: Function.constFalse,
		pointAt: (column, row) => {
			const across = column / 4
			const down = row / 6
			const height = (limb.isLeg ? -269 : -203) - strand.down - down * (limb.isLeg ? 198 : 177)
			return {
				brush: [
					(across - 0.5) * strand.wide * limb.side,
					(limb.isLeg ? 0.067 : 0.036) * (1 - down),
					limb.bone * 3 + index * 3
				],
				part: [limb.bone, 3],
				place: [limb.side * (limb.isLeg ? strand.leg : strand.arm), height - (limb.isLeg ? 0 : 32), 24],
				uv: [across, down]
			}
		},
		rows: 6
	})
}

export function spiritGeometry() {
	const limbs = Array.map([0, 1, 2, 3], index => {
		const isLeg = index % 2 === 1
		const side = index < 2 ? -1 : 1
		return {bone: 17 + (side < 0 ? 0 : 1) + (isLeg ? 2 : 0), isLeg, side} satisfies Limb
	})
	const ink = joinPatches([
		waistOf(1),
		waistOf(-1),
		...Array.flatMap(limbs, limb => [
			limbOf(limb, -1),
			limbOf(limb, 1),
			...Array.map([0, 1, 2], index => strandOf(limb, index))
		])
	])
	const geometry = new BufferGeometry()
	geometry.setAttribute('brush', new Float32BufferAttribute(Array.flatMap(ink.points, Struct.get('brush')), 3))
	geometry.setAttribute('part', new Float32BufferAttribute(Array.flatMap(ink.points, Struct.get('part')), 2))
	geometry.setAttribute(
		'position',
		new Float32BufferAttribute(
			Array.flatMap(ink.points, point => Array.map(point.place, one => one * 0.001)),
			3
		)
	)
	geometry.setAttribute('uv', new Float32BufferAttribute(Array.flatMap(ink.points, Struct.get('uv')), 2))
	geometry.setIndex([...ink.faces])
	return geometry
}
