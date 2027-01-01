// Everything that stands in the country, one record each: what stops a body, what the hook finds on it, what draws it,
// how the map shows it, what a blade meets on it and how the place round it sounds. A new one is a record here and its
// mesh in the kit.
import {Array, Option, Schema, Struct} from 'effect'

import {exactAtan2} from './exact.ts'
import type {IronRing} from './land.ts'
import {larger} from './math.ts'
import type {Two} from './math.ts'
import {makeBox} from './solid.ts'
import type {Solid} from './solid.ts'

const FULL: Two = [1, 1]
// What a stamp is, by name on the page and in the shaders. After `ring` comes what is built and, from `buttress`, what
// is cut from a cliff: a new one takes the next number. `cove` is the authored shore, one stamp of its own.
export const KIND = {
	abbey: 10,
	altar: 13,
	arcade: 12,
	arch: 1,
	birch: 6,
	block: 2,
	built: 9,
	buttress: 17,
	cantilever: 19,
	comb: 22,
	cove: 25,
	fin: 21,
	lantern: 15,
	oak: 3,
	orchard: 5,
	pier: 11,
	pine: 4,
	ring: 7,
	scree: 23,
	shard: 24,
	stele: 14,
	strata: 18,
	talus: 20,
	tower: 8,
	vigil: 16
} as const
const OWN = {
	courses: Array.empty<Course>(),
	drawn: Option.none<Drawn>(),
	hanging: false,
	hides: true,
	hook: 'none',
	material: 'stone',
	sound: 'none',
	thin: false
} as const
const BUILDING = {...OWN, map: 'wall', sort: 'building', tread: 'floor'} as const
const TREE = {...OWN, hook: 'limb', map: 'broadleaf', material: 'wood', sort: 'tree', tread: 'none'} as const
const ROCK = {...OWN, map: 'none', sort: 'stone', tread: 'floor'} as const
// What a carpenter left in a house or a yard, and what a smith did. One sees over most of it.
const JOINERY = {...ROCK, material: 'wood', sound: 'stone'} as const
const LOW = {...JOINERY, hides: false} as const
const SMITHY = {...ROCK, hides: false, material: 'iron', sound: 'stone'} as const

// Stands on its foot, lies on it, lies about its middle, or grows.
const Shape = Schema.Literals(['block', 'boulder', 'slab', 'tree'])
const Hook = Schema.Literals(['limb', 'lip', 'none', 'ridge', 'ring', 'top'])
export const MapSign = Schema.Literals(['broadleaf', 'conifer', 'deck', 'fence', 'hold', 'none', 'wall'])
// What rings under a blade. Wood throws no sparks. It goes by its place here between server and phone.
export const Material = Schema.Literals(['stone', 'wood', 'iron', 'clay', 'cloth', 'rope', 'plant'])
const Sort = Schema.Literals(['building', 'crossing', 'stone', 'tree'])
const Sound = Schema.Literals(['none', 'ruin', 'stone'])
const Tread = Schema.Literals(['deck', 'floor', 'none'])

// One block of it, in shares of its box: where its middle is, how wide and deep, from which height to which, how turned.
export type Course = {
	readonly at: Two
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
	readonly spread: Two
}
export type Structure = {
	// Its walkable and solid parts. Without any it is one box.
	readonly courses: readonly Course[]
	// Nothing for what a land made by hand draws as one piece.
	readonly drawn: Option.Option<Drawn>
	// A blade can reach this stamp without it ever catching a foot.
	readonly hanging: boolean
	// Whether the camera has to see past it.
	readonly hides: boolean
	// Every solid stops the rope. This is where the rope takes hold of one.
	readonly hook: typeof Hook.Type
	readonly map: typeof MapSign.Type
	readonly material: typeof Material.Type
	readonly sort: typeof Sort.Type
	// What the place round it sounds like.
	readonly sound: typeof Sound.Type
	// Too thin for a foot to step up onto out of the air.
	readonly thin: boolean
	// Whether feet find a floor on it, and whether that floor keeps the grass down.
	readonly tread: typeof Tread.Type
}

// Where it is, how wide and deep, and from which height to which.
function course(at: Two, size: Two, between: Two, turn = 0) {
	return {at, deep: size[1], high: between[1], low: between[0], turn, wide: size[0]} satisfies Course
}
function corners(at: Two, size: Two, high: number) {
	return Array.flatMap([-1, 1], a => Array.map([-1, 1], b => course([at[0] * a, at[1] * b], size, [0, high])))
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
			course([0, 0], [0.98, 0.98], [0, 0.0675]),
			...corners([2.72 / 6, 2.24 / 5], [0.6 / 6, 0.6 / 5], 0.48),
			// Fallen ashlar in the nave, in the kit's six-by-five metre frame.
			course([1.05 / 6, 0.82 / 5], [0.72 / 6, 0.56 / 5], [0.0675, 0.111], 0.4),
			course([1.52 / 6, 0.35 / 5], [0.55 / 6, 0.48 / 5], [0.0675, 0.104], -0.6),
			course([-0.85 / 6, -0.92 / 5], [0.68 / 6, 0.52 / 5], [0.0675, 0.106], 0.9),
			course([2.42 / 6, 2.38 / 5], [0.58 / 6, 0.48 / 5], [0.0675, 0.104], 0.25),
			course([-0.44, 0], [0.1, 0.96], [0.0675, 0.57]),
			course([-0.44, 0], [0.1, 0.48], [0.57, 0.81]),
			course([-0.44, 0], [0.1, 0.19], [0.81, 1]),
			course([0, 0.438], [0.87, 0.105], [0.0675, 0.51]),
			course([0, -0.438], [0.87, 0.105], [0.0675, 0.51]),
			course([0.44, -0.293], [0.1, 0.305], [0.0675, 0.48]),
			course([0.44, 0.293], [0.1, 0.305], [0.0675, 0.48]),
			course([0.44, 0], [0.1, 0.28], [0.39, 0.78])
		],
		drawn: drawn('block', KIND.abbey, ['abbey'])
	},
	altar: {
		...BUILDING,
		courses: [
			course([0, 0], [1, 1], [0, 1 / 3]),
			course([0, 0], [0.84, 0.84], [1 / 3, 2 / 3]),
			course([0, 0], [0.69, 0.69], [2 / 3, 1])
		],
		drawn: drawn('block', KIND.altar, ['altar']),
		map: 'none'
	},
	anchor: {
		...OWN,
		drawn: drawn('slab', KIND.block, ['column']),
		hook: 'ring',
		map: 'hold',
		sort: 'crossing',
		tread: 'none'
	},
	anvil: SMITHY,
	arcade: {
		...BUILDING,
		courses: Array.makeBy(32, k => {
			const x = (k + 0.5) / 32 - 0.5
			const run = larger(0, Math.abs(x) * 8 - 0.125)
			return course([x, 0], [1 / 32 + 0.0001, 1], [Math.sqrt(larger(0, 3.05 ** 2 - run ** 2)) / 4, 1])
		}),
		drawn: drawn('block', KIND.arcade, ['arcade']),
		hook: 'top'
	},
	awning: {...JOINERY, material: 'cloth'},
	barrels: LOW,
	bed: LOW,
	bench: LOW,
	bent_pine: {
		...TREE,
		drawn: drawn('tree', KIND.pine, ['ward_bent_pine_wood'], {leaf: 'ward_bent_pine_leaf', spread: [0.42, 0.56]}),
		map: 'conifer'
	},
	birch: {...TREE, drawn: drawn('tree', KIND.birch, ['birch_wood'], {leaf: 'birch_leaf', spread: [0.78, 1.04]})},
	bookcase: JOINERY,
	box: {...ROCK, sound: 'stone'},
	buttress: {...ROCK, drawn: drawn('block', KIND.buttress, ['buttress'], {reach: 156})},
	candles: SMITHY,
	cantilever: {...ROCK, drawn: drawn('block', KIND.cantilever, ['cantilever'], {reach: 156}), hook: 'lip'},
	cauldron: SMITHY,
	causeway: {
		...OWN,
		drawn: drawn('slab', KIND.block, ['ruin']),
		map: 'deck',
		sort: 'crossing',
		sound: 'ruin',
		tread: 'deck'
	},
	cloths: {...JOINERY, material: 'cloth'},
	column: {...BUILDING, drawn: drawn('slab', KIND.block, ['column'], {arched: true}), sort: 'crossing', sound: 'ruin'},
	// Slate splits to an edge that no foot holds on to.
	comb: {...ROCK, drawn: drawn('block', KIND.comb, ['comb']), tread: 'none'},
	counter: LOW,
	cradle: LOW,
	crates: LOW,
	cupboard: JOINERY,
	desk: LOW,
	elder: {...BUILDING, material: 'wood', sort: 'tree', sound: 'stone'},
	fin: {...ROCK, drawn: drawn('block', KIND.fin, ['fin']), map: 'wall', tread: 'none'},
	gear: SMITHY,
	herbs: {...LOW, hanging: true, material: 'plant'},
	jar: {...LOW, hanging: true, material: 'clay'},
	lamp: {...LOW, hanging: true, material: 'rope'},
	lantern: {
		...BUILDING,
		courses: [
			course([0, 0], [0.82, 0.82], [0, 0.16]),
			course([0, 0], [0.4, 0.4], [0.16, 0.57]),
			course([0, 0], [0.81, 0.81], [0.57, 0.83])
		],
		drawn: drawn('block', KIND.lantern, ['lantern']),
		hides: false,
		map: 'none'
	},
	loom: JOINERY,
	mast: JOINERY,
	oak: {
		...TREE,
		drawn: drawn('tree', KIND.oak, ['oak_wood'], {far: 'oak_far', leaf: 'oak_leaf', spread: [1.02, 1.32]})
	},
	orchard: {
		...TREE,
		drawn: drawn('tree', KIND.orchard, ['orchard_wood'], {leaf: 'orchard_leaf', spread: [0.62, 0.84]})
	},
	outcrop: {...ROCK, drawn: drawn('boulder', KIND.block, ['rock_a', 'rock_b']), sound: 'stone'},
	parapet: {...BUILDING, map: 'fence'},
	perch: {...BUILDING, hook: 'ridge'},
	pier: {...BUILDING, drawn: drawn('block', KIND.pier, ['pier'])},
	pine: {
		...TREE,
		drawn: drawn('tree', KIND.pine, ['pine_wood'], {leaf: 'pine_leaf', spread: [0.68, 0.9]}),
		map: 'conifer'
	},
	post: {...ROCK, hides: false, material: 'iron', sound: 'stone'},
	rack: JOINERY,
	rail: {...ROCK, hides: false, map: 'fence', material: 'wood', thin: true, tread: 'none'},
	roof: {...BUILDING, hook: 'ridge', sound: 'stone'},
	sacks: {...LOW, material: 'cloth'},
	scree: {...ROCK, drawn: drawn('block', KIND.scree, ['scree'], {reach: 70})},
	shard: {...ROCK, drawn: drawn('block', KIND.shard, ['shard']), tread: 'none'},
	shelf: JOINERY,
	span: {...BUILDING, map: 'deck', sound: 'ruin', tread: 'deck'},
	stele: {
		...BUILDING,
		courses: [
			course([0, 0], [1, 1], [0, 0.06]),
			course([0, 0], [0.84, 0.84], [0.06, 0.107]),
			course([0, 0], [0.72, 0.72], [0.107, 0.144]),
			course([0, 0], [0.62, 0.62], [0.144, 0.45]),
			course([0, 0], [0.55, 0.55], [0.45, 0.916]),
			course([0, 0], [0.39, 0.39], [0.916, 1])
		],
		drawn: drawn('block', KIND.stele, ['stele'], {reach: 145})
	},
	strata: {...ROCK, drawn: drawn('block', KIND.strata, ['strata'], {reach: 52})},
	stump: {...BUILDING, hook: 'ridge', sound: 'ruin'},
	table: LOW,
	talus: {...ROCK, drawn: drawn('block', KIND.talus, ['talus'], {reach: 52})},
	tapestry: {...JOINERY, hanging: true, material: 'cloth'},
	tower: {
		...BUILDING,
		courses: [
			course([0, 2.92 / 6], [1.85 / 6, 0.55 / 6], [0, 0.21 / 17]),
			...corners([2.48 / 6, 2.48 / 6], [0.96 / 6, 0.96 / 6], 2.5 / 17),
			...corners([2.38 / 6, 2.38 / 6], [0.84 / 6, 0.84 / 6], 4.7 / 17),
			course([0, 0], [0.96, 0.96], [0, 1.1 / 17]),
			course([0, 0], [0.89, 0.89], [1.1 / 17, 0.15]),
			course([0, 0], [0.84, 0.84], [0.15, 0.86]),
			course([0, 0], [0.92, 0.92], [0.86, 0.93])
		],
		drawn: drawn('block', KIND.tower, ['tower']),
		hook: 'top'
	},
	vats: JOINERY,
	vigil: {
		...BUILDING,
		// Keep the walkable steps, trial landings and hoop sightlines in front clear.
		courses: [
			course([0, 0], [0.89, 0.89], [0, 0.15]),
			course([0, -0.045], [0.73, 0.65], [0.15, 0.46]),
			course([0, 0.066], [0.71, 0.56], [0.46, 0.66]),
			course([0, 0.061], [0.32, 0.34], [0.66, 0.85]),
			course([0.33, 0.368], [0.26, 0.26], [0.075, 0.29])
		],
		drawn: drawn('block', KIND.vigil, ['vigil']),
		map: 'none'
	},
	// Of a house, a street or its rampart.
	wall: {...BUILDING, sound: 'stone'}
} as const satisfies Record<string, Structure>
export const StructureName = Schema.Literals(Struct.keys(STRUCTURES))

// One of them in its place. The solid is the box it fills, `seed` its own throw of the dice.
export type Feature = {readonly ring: Option.Option<IronRing>; readonly seed: number; readonly solid: Solid}
export function feature(solid: Solid, seed: number, ring = Option.none<IronRing>()) {
	return {ring, seed, solid} satisfies Feature
}

const NAMED: Readonly<Record<string, Structure>> = STRUCTURES
// What nobody gave a name to is plain stone.
export function structureOf(solid: Pick<Solid, 'name'>): Structure {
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
