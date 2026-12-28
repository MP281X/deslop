// The iron rings of Lisbon and the sword left on its roofs, built of the same boxes as the houses.
import {Array, Struct, pipe} from 'effect'

import type {Vec3} from '#rules/math.ts'
import {RINGS, SWORD} from '#rules/rings.ts'
import {Vec} from '#rules/vector.ts'

const IRON: Stuff = {colour: [0.09, 0.07, 0.1], kind: 26}
const STEEL: Stuff = {colour: [0.62, 0.6, 0.6], kind: 28}
const LEATHER: Stuff = {colour: [0.3, 0.17, 0.12], kind: 26}
// Tied to every ring, seen from the far side of a street.
const CLOTH: Stuff = {colour: [0.93, 0.22, 0.09], kind: 26}
// Metres from the middle of a ring to the middle of its iron.
const ROUND = 0.42
const TURNS = Array.makeBy(14, nth => (nth * Math.PI) / 7)
const UP = new Vec(0, 1, 0)

type Stuff = {readonly colour: Vec3; readonly kind: number}
// One box: where it is and how big, across, up and outwards, and how far it is turned.
type Part = {readonly at: Vec3; readonly of: Stuff; readonly size: Vec3; readonly turn: number}
type Thing = {readonly at: Vec; readonly high: Vec; readonly out: Vec; readonly parts: readonly Part[]}

const RING: readonly Part[] = [
	{at: [0, ROUND, -0.02], of: IRON, size: [0.3, 0.3, 0.12], turn: 0},
	{at: [0, ROUND, 0.07], of: IRON, size: [0.12, 0.2, 0.2], turn: 0},
	...Array.map(
		TURNS,
		turn =>
			({
				at: [ROUND * Math.sin(turn), ROUND * Math.cos(turn), 0.07],
				of: IRON,
				size: [0.21, 0.1, 0.1],
				turn
			}) satisfies Part
	),
	{at: [0, -ROUND, 0.07], of: CLOTH, size: [0.2, 0.2, 0.17], turn: 0},
	{at: [-0.1, -0.95, 0.1], of: CLOTH, size: [0.2, 0.95, 0.03], turn: 0.05},
	{at: [0.11, -0.8, 0.12], of: CLOTH, size: [0.18, 0.65, 0.03], turn: -0.12}
]
const LEFT: readonly Part[] = [
	{at: [0, 0.55, 0], of: STEEL, size: [0.13, 1.3, 0.03], turn: 0},
	{at: [0, 1.21, 0], of: IRON, size: [0.46, 0.07, 0.08], turn: 0},
	{at: [0, 1.41, 0], of: LEATHER, size: [0.05, 0.36, 0.05], turn: 0},
	{at: [0, 1.62, 0], of: IRON, size: [0.09, 0.08, 0.09], turn: 0},
	{at: [0, 1.27, 0], of: CLOTH, size: [0.12, 0.12, 0.12], turn: 0},
	{at: [0.05, 0.93, 0.07], of: CLOTH, size: [0.16, 0.6, 0.02], turn: 0.08}
]
const THINGS: readonly Thing[] = [
	...Array.map(RINGS, ring => ({at: ring.at, high: UP, out: ring.out, parts: RING})),
	{at: new Vec(...SWORD), high: new Vec(0.12, 1, 0).unit(), out: new Vec(0, 0, 1), parts: LEFT}
]

// Each box as a row of the houses' table, and a run of boxes for each thing, beginning after the houses' own.
export function irons(first: number) {
	return {
		rows: Array.flatMap(THINGS, thing => {
			const side = new Vec().cross(thing.high, thing.out)
			return Array.map(thing.parts, part => {
				const c = Math.cos(part.turn)
				const s = Math.sin(part.turn)
				const wide = new Vec().scaled(side, c * part.size[0]).add(thing.high, -s * part.size[0])
				const high = new Vec().scaled(thing.high, c * part.size[1]).add(side, s * part.size[1])
				const deep = new Vec().scaled(thing.out, part.size[2])
				const at = new Vec().set(thing.at).add(side, part.at[0]).add(thing.high, part.at[1]).add(thing.out, part.at[2])
				return [
					wide.x,
					wide.y,
					wide.z,
					part.of.kind,
					high.x,
					high.y,
					high.z,
					7,
					deep.x,
					deep.y,
					deep.z,
					0,
					at.x,
					at.y,
					at.z,
					0,
					...part.of.colour,
					-1
				]
			})
		}),
		runs: Array.map(THINGS, (thing, nth) => {
			const before = pipe(THINGS, Array.take(nth), Array.flatMap(Struct.get('parts')))
			const run = new Uint32Array(8)
			new Float32Array(run.buffer).set([thing.at.x, thing.at.y, thing.at.z, 1.7])
			run.set([0, first + before.length, thing.parts.length, thing.parts.length], 4)
			return run
		})
	}
}
