// Everything that stands in the country, one record each: what stops a body, what the hook finds on it, what draws it,
// how the map shows it and how it sounds. A new one is a record here and its mesh in the kit.
import {Array, Option, Schema, Struct} from 'effect'

import {exactAtan2} from './exact.ts'
import type {IronRing} from './land.ts'
import {larger} from './math.ts'
import {makeBox} from './solid.ts'
import type {Solid} from './solid.ts'

const FULL: readonly [number, number] = [1, 1]
const OWN = {courses: Array.empty<Course>(), drawn: Option.none<Drawn>(), hook: 'none', sound: 'none'} as const
const BUILDING = {...OWN, map: 'wall', sort: 'building', tread: 'floor'} as const
const TREE = {...OWN, hook: 'limb', map: 'broadleaf', sort: 'tree', tread: 'none'} as const
const ROCK = {...OWN, map: 'none', sort: 'stone', tread: 'floor'} as const

// Stands on its foot, lies on it, lies about its middle, or grows.
const Shape = Schema.Literals(['block', 'boulder', 'slab', 'tree'])
const Hook = Schema.Literals(['limb', 'lip', 'none', 'ridge', 'ring', 'top'])
export const MapSign = Schema.Literals(['broadleaf', 'conifer', 'deck', 'fence', 'hold', 'none', 'wall'])
const Sort = Schema.Literals(['building', 'crossing', 'stone', 'tree'])
const Sound = Schema.Literals(['none', 'ruin', 'stone'])
const Tread = Schema.Literals(['deck', 'floor', 'none'])

// One block of it, in shares of its box: where its middle is, how wide and deep, from which height to which, how turned.
export type Course = {
	readonly at: readonly [number, number]
	readonly deep: number
	readonly high: number
	readonly low: number
	readonly turn: number
	readonly wide: number
}
export type Drawn = {
	// Two of them side by side carry an arch.
	readonly arched: boolean
	// The meshes of its leaves and of all of it far away, empty for none.
	readonly far: string
	// What the shader takes it for.
	readonly kind: number
	readonly leaf: string
	// Which of them is decided by the dice of each.
	readonly mesh: readonly [string, ...string[]]
	// Metres at which it is no longer drawn.
	readonly reach: number
	readonly shape: typeof Shape.Type
	// A tree's crown in shares of its height, the narrowest and the widest.
	readonly spread: readonly [number, number]
}
export type Structure = {
	// Its walkable and solid parts. Without any it is one box.
	readonly courses: readonly Course[]
	// Nothing for what a land made by hand draws as one piece.
	readonly drawn: Option.Option<Drawn>
	// Every solid stops the rope. This is where the rope takes hold of one.
	readonly hook: typeof Hook.Type
	readonly map: typeof MapSign.Type
	readonly sort: typeof Sort.Type
	readonly sound: typeof Sound.Type
	// Whether feet find a floor on it, and whether that floor keeps the grass down.
	readonly tread: typeof Tread.Type
}

function course(at: Course['at'], wide: number, deep: number, low: number, high: number, turn = 0) {
	return {at, deep, high, low, turn, wide} satisfies Course
}
function corners(x: number, z: number, wide: number, deep: number, high: number) {
	return Array.flatMap([-1, 1], a => Array.map([-1, 1], b => course([x * a, z * b], wide, deep, 0, high)))
}

function drawn(
	shape: typeof Shape.Type,
	kind: number,
	mesh: Drawn['mesh'],
	options: {
		readonly arched?: boolean
		readonly far?: string
		readonly leaf?: string
		readonly reach?: number
		readonly spread?: Drawn['spread']
	} = {}
) {
	return Option.some({
		arched: false,
		far: '',
		kind,
		leaf: '',
		mesh,
		reach: Infinity,
		shape,
		spread: FULL,
		...options
	} satisfies Drawn)
}

// The kit's measured courses, not its bounding box: an arch is open below its intrados, the
// broken nave can be entered through its east door and its upper roof is not a floor.
export const STRUCTURES = {
	abbey: {
		...BUILDING,
		courses: [
			course([0, 0], 0.98, 0.98, 0, 0.0675),
			...corners(2.72 / 6, 2.24 / 5, 0.6 / 6, 0.6 / 5, 0.48),
			// Fallen ashlar in the nave, in the kit's six-by-five metre frame.
			course([1.05 / 6, 0.82 / 5], 0.72 / 6, 0.56 / 5, 0.0675, 0.111, 0.4),
			course([1.52 / 6, 0.35 / 5], 0.55 / 6, 0.48 / 5, 0.0675, 0.104, -0.6),
			course([-0.85 / 6, -0.92 / 5], 0.68 / 6, 0.52 / 5, 0.0675, 0.106, 0.9),
			course([2.42 / 6, 2.38 / 5], 0.58 / 6, 0.48 / 5, 0.0675, 0.104, 0.25),
			course([-0.44, 0], 0.1, 0.96, 0.0675, 0.57),
			course([-0.44, 0], 0.1, 0.48, 0.57, 0.81),
			course([-0.44, 0], 0.1, 0.19, 0.81, 1),
			course([0, 0.438], 0.87, 0.105, 0.0675, 0.51),
			course([0, -0.438], 0.87, 0.105, 0.0675, 0.51),
			course([0.44, -0.293], 0.1, 0.305, 0.0675, 0.48),
			course([0.44, 0.293], 0.1, 0.305, 0.0675, 0.48),
			course([0.44, 0], 0.1, 0.28, 0.39, 0.78)
		],
		drawn: drawn('block', 10, ['abbey'])
	},
	altar: {
		...BUILDING,
		courses: [
			course([0, 0], 1, 1, 0, 1 / 3),
			course([0, 0], 0.84, 0.84, 1 / 3, 2 / 3),
			course([0, 0], 0.69, 0.69, 2 / 3, 1)
		],
		drawn: drawn('block', 13, ['altar']),
		map: 'none'
	},
	anchor: {...OWN, drawn: drawn('slab', 2, ['column']), hook: 'ring', map: 'hold', sort: 'crossing', tread: 'none'},
	arcade: {
		...BUILDING,
		courses: Array.makeBy(32, k => {
			const x = (k + 0.5) / 32 - 0.5
			const run = larger(0, Math.abs(x) * 8 - 0.125)
			return course([x, 0], 1 / 32 + 0.0001, 1, Math.sqrt(larger(0, 3.05 ** 2 - run ** 2)) / 4, 1)
		}),
		drawn: drawn('block', 12, ['arcade']),
		hook: 'top'
	},
	bent_pine: {
		...TREE,
		drawn: drawn('tree', 4, ['ward_bent_pine_wood'], {leaf: 'ward_bent_pine_leaf', spread: [0.42, 0.56]}),
		map: 'conifer'
	},
	birch: {...TREE, drawn: drawn('tree', 6, ['birch_wood'], {leaf: 'birch_leaf', spread: [0.78, 1.04]})},
	box: {...ROCK, sound: 'stone'},
	buttress: {...ROCK, drawn: drawn('block', 17, ['buttress'], {reach: 156})},
	cantilever: {...ROCK, drawn: drawn('block', 19, ['cantilever'], {reach: 156}), hook: 'lip'},
	causeway: {...OWN, drawn: drawn('slab', 2, ['ruin']), map: 'deck', sort: 'crossing', sound: 'ruin', tread: 'deck'},
	chalet: {
		...BUILDING,
		courses: [
			course([-0.78 / 6, 2.52 / 6], 1.38 / 6, 0.56 / 6, 0, 0.24 / 7),
			course([0, 0], 0.84, 0.81, 0, 0.64),
			course([0, 0], 0.57, 0.94, 0.64, 0.82),
			course([0, 0], 0.24, 0.94, 0.82, 1)
		],
		drawn: drawn('block', 9, ['chalet'])
	},
	column: {...BUILDING, drawn: drawn('slab', 2, ['column'], {arched: true}), sort: 'crossing', sound: 'ruin'},
	// Slate splits to an edge that no foot holds on to.
	comb: {...ROCK, drawn: drawn('block', 22, ['comb']), tread: 'none'},
	elder: {...BUILDING, sort: 'tree', sound: 'stone'},
	fin: {...ROCK, drawn: drawn('block', 21, ['fin']), map: 'wall', tread: 'none'},
	lantern: {
		...BUILDING,
		courses: [
			course([0, 0], 0.82, 0.82, 0, 0.16),
			course([0, 0], 0.4, 0.4, 0.16, 0.57),
			course([0, 0], 0.81, 0.81, 0.57, 0.83)
		],
		drawn: drawn('block', 15, ['lantern']),
		map: 'none'
	},
	oak: {...TREE, drawn: drawn('tree', 3, ['oak_wood'], {far: 'oak_far', leaf: 'oak_leaf', spread: [1.02, 1.32]})},
	orchard: {...TREE, drawn: drawn('tree', 5, ['orchard_wood'], {leaf: 'orchard_leaf', spread: [0.62, 0.84]})},
	outcrop: {...ROCK, drawn: drawn('boulder', 2, ['rock_a', 'rock_b']), sound: 'stone'},
	parapet: {...BUILDING, map: 'fence'},
	perch: {...BUILDING, hook: 'ridge'},
	pier: {...BUILDING, drawn: drawn('block', 11, ['pier'])},
	pine: {...TREE, drawn: drawn('tree', 4, ['pine_wood'], {leaf: 'pine_leaf', spread: [0.68, 0.9]}), map: 'conifer'},
	post: {...ROCK, sound: 'stone'},
	rail: {...ROCK, map: 'fence', tread: 'none'},
	roof: {...BUILDING, hook: 'ridge', sound: 'stone'},
	scree: {...ROCK, drawn: drawn('block', 23, ['scree'], {reach: 70})},
	shard: {...ROCK, drawn: drawn('block', 24, ['shard']), tread: 'none'},
	span: {...BUILDING, map: 'deck', sound: 'ruin', tread: 'deck'},
	stele: {
		...BUILDING,
		courses: [
			course([0, 0], 1, 1, 0, 0.06),
			course([0, 0], 0.84, 0.84, 0.06, 0.107),
			course([0, 0], 0.72, 0.72, 0.107, 0.144),
			course([0, 0], 0.62, 0.62, 0.144, 0.45),
			course([0, 0], 0.55, 0.55, 0.45, 0.916),
			course([0, 0], 0.39, 0.39, 0.916, 1)
		],
		drawn: drawn('block', 14, ['stele'], {reach: 145})
	},
	strata: {...ROCK, drawn: drawn('block', 18, ['strata'], {reach: 52})},
	stump: {...BUILDING, hook: 'ridge', sound: 'ruin'},
	talus: {...ROCK, drawn: drawn('block', 20, ['talus'], {reach: 52})},
	tower: {
		...BUILDING,
		courses: [
			course([0, 2.92 / 6], 1.85 / 6, 0.55 / 6, 0, 0.21 / 17),
			...corners(2.48 / 6, 2.48 / 6, 0.96 / 6, 0.96 / 6, 2.5 / 17),
			...corners(2.38 / 6, 2.38 / 6, 0.84 / 6, 0.84 / 6, 4.7 / 17),
			course([0, 0], 0.96, 0.96, 0, 1.1 / 17),
			course([0, 0], 0.89, 0.89, 1.1 / 17, 0.15),
			course([0, 0], 0.84, 0.84, 0.15, 0.86),
			course([0, 0], 0.92, 0.92, 0.86, 0.93)
		],
		drawn: drawn('block', 8, ['tower']),
		hook: 'top'
	},
	vigil: {
		...BUILDING,
		// Keep the walkable steps, trial landings and hoop sightlines in front clear.
		courses: [
			course([0, 0], 0.89, 0.89, 0, 0.15),
			course([0, -0.045], 0.73, 0.65, 0.15, 0.46),
			course([0, 0.066], 0.71, 0.56, 0.46, 0.66),
			course([0, 0.061], 0.32, 0.34, 0.66, 0.85),
			course([0.33, 0.368], 0.26, 0.26, 0.075, 0.29)
		],
		drawn: drawn('block', 16, ['vigil']),
		map: 'none'
	},
	// Of a house, a street or its rampart.
	wall: {...BUILDING, sound: 'stone'}
} as const satisfies Record<string, Structure>
export const StructureName = Schema.Literals(Struct.keys(STRUCTURES))

// One of them in its place. The solid is the box it fills, `seed` its own throw of the dice.
export type Feature = {readonly ring: Option.Option<IronRing>; readonly seed: number; readonly solid: Solid}

const NAMED: Readonly<Record<string, Structure>> = STRUCTURES
// What nobody gave a name to is plain stone.
export function structureOf(solid: Solid): Structure {
	return NAMED[solid.name] ?? STRUCTURES.box
}

export function coursesOf(s: Solid): readonly Solid[] {
	const courses = structureOf(s).courses
	if (Array.isReadonlyArrayEmpty(courses)) return [s]
	const axis = s.axes[0]
	return Array.map(courses, one => {
		const u = one.at[0] * s.half.x * 2
		const v = one.at[1] * s.half.z * 2
		return makeBox({
			a: exactAtan2(axis.z, axis.x) + one.turn,
			hx: one.wide * s.half.x,
			hz: one.deep * s.half.z,
			name: s.name,
			x: s.centre.x + u * axis.x - v * axis.z,
			y0: s.y0 + 2 * s.half.y * one.low,
			y1: s.y0 + 2 * s.half.y * one.high,
			z: s.centre.z + u * axis.z + v * axis.x
		})
	})
}
