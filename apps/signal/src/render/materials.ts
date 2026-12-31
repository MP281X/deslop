// What a surface is painted as. Shaders write its number into the sheet and the picture is mixed from its row: a new
// material is a row here. The land's own colours, which change with the biome, are its look.
import {Array, Function, Option, Record, Struct, pipe} from 'effect'

import {numbers, shared} from './words.ts'

import type {Biome} from '#rules/biome.ts'
import type {Vec3} from '#rules/math.ts'

const WHITE: Pigment = {high: [0.974, 0.965, 0.846], id: 15, low: [0.974, 0.965, 0.846], tone: [0, 0, 0]}
const ASHLAR: Pigment = {high: [0.857, 0.802, 0.674], id: 1, low: [0.483, 0.515, 0.536], tone: [0.51, 0.91, 0.21]}
const LATH: Pigment = {high: [0.652, 0.413, 0.225], id: 7, low: [0.217, 0.147, 0.13], tone: [0.45, 1.26, 0.18]}
const NONE: Omit<Pigment, 'id'> = {high: [0, 0, 0], low: [0, 0, 0], tone: [0, 0, 0]}

type Pigment = {
	// What it is mixed from, in its hollows and on its ridges.
	readonly high: Vec3
	readonly id: number
	readonly low: Vec3
	// How much of the second it holds: always, by the grain of the paper and by how far it faces up.
	readonly tone: readonly [number, number, number]
}
function mixed(pigment: Pigment, id: number, change: (one: number) => number) {
	return {
		high: [change(pigment.high[0]), change(pigment.high[1]), change(pigment.high[2])],
		id,
		low: [change(pigment.low[0]), change(pigment.low[1]), change(pigment.low[2])],
		tone: pigment.tone
	} satisfies Pigment
}

const MATERIALS = {
	// The dyed cloth of a fighter, brighter in ink.
	accent: {...NONE, id: 26},
	amber: {high: [0.967, 0.57, 0.046], id: 11, low: [0.967, 0.57, 0.046], tone: [0, 0, 0]},
	ashlar: ASHLAR,
	bronze: {high: [1, 0.762, 0.356], id: 14, low: [0.42, 0.239, 0.102], tone: [0.52, 1, 0.32]},
	crag: {...NONE, id: 19},
	// Whatever dye the surface brings.
	dyed: {...NONE, id: 25},
	// White, and more of it the more it froths.
	falls: {high: [0.96, 0.976, 0.936], id: 23, low: [0.358, 0.628, 0.689], tone: [0.54, 1, 0]},
	flame: {...NONE, id: 28},
	grass: {...NONE, id: 20},
	iron: {high: [0.144, 0.102, 0.083], id: 16, low: [0.144, 0.102, 0.083], tone: [0, 0, 0]},
	koi: {...NONE, id: 29},
	lath: LATH,
	leaf: {...NONE, id: 9},
	mossy: {...NONE, id: 4},
	needle: {...NONE, id: 8},
	petal: {...WHITE, id: 22},
	recess: mixed(ASHLAR, 2, one => one - 0.077),
	river: {...NONE, id: 27},
	sand: {...NONE, id: 18},
	shallows: {...NONE, id: 24},
	silver: {high: [0.904, 0.894, 0.822], id: 13, low: [0.674, 0.664, 0.592], tone: [0.5, 1, 0]},
	sky: {...NONE, id: 21},
	timber: mixed(LATH, 6, one => one * 0.74),
	trim: mixed(ASHLAR, 3, one => one + 0.065),
	turf: {...NONE, id: 17},
	vermilion: {high: [0.899, 0.115, 0.042], id: 12, low: [0.899, 0.115, 0.042], tone: [0, 0, 0]},
	// Rock that the water reaches.
	wetRock: {...NONE, id: 5},
	white: WHITE
} as const satisfies Record<string, Pigment>

export const MATERIAL = Record.map(MATERIALS, Struct.get('id'))

function vector(values: Vec3) {
	return `vec3f(${values[0]},${values[1]},${values[2]})`
}
export const MATERIAL_WGSL = pipe(
	Array.makeBy(32, id =>
		pipe(
			Record.values<string, Pigment>(MATERIALS),
			Array.findFirst(one => one.id === id),
			Option.getOrElse(Function.constant(NONE))
		)
	),
	Array.map(one => `Pigment(${vector(one.low)},${vector(one.high)},${vector(one.tone)})`),
	Array.join(','),
	rows =>
		`${numbers(MATERIAL)}struct Pigment{low:vec3f,high:vec3f,tone:vec3f}const PIGMENTS=array<Pigment,32>(${rows});`
)

// How the land of a biome looks, by the names of its record.
export const LOOK = shared('Look', {
	algae: ['vec4f', 1],
	// The height from which bare rock shows, the one where snow is whole, and how level ground must be to hold soil.
	crest: 'vec3f',
	// How the beds of rock lean to east and south, and how many there are to a metre.
	dip: 'vec3f',
	grass: ['vec4f', 2],
	// How dense meadow and ferns stand; then how high the dice must fall for reeds, flowers and bushes.
	growth: 'vec2f',
	leaf: ['vec4f', 3],
	luck: 'vec3f',
	moss: ['vec4f', 1],
	needle: ['vec4f', 1],
	pool: ['vec4f', 2],
	sand: ['vec4f', 2],
	slate: ['vec4f', 2],
	snow: ['vec4f', 1],
	tip: ['vec4f', 1],
	vein: ['vec4f', 1]
})

export function lookOf(look: Biome['look']) {
	const words = new Float32Array(LOOK.words)
	const run = LOOK.open(words)
	for (const name of Record.keys(look.colours)) {
		run[name].set(Array.flatMap(look.colours[name], colour => [...colour, 0]))
	}
	const growth: Biome['look']['growth'] = look.growth
	run.crest.set([look.rock.from, look.rock.white, look.rock.level])
	run.dip.set([look.rock.east, look.rock.south, look.rock.beds])
	run.growth.set([growth.meadow, growth.fern])
	run.luck.set([growth.reed, growth.flower, growth.bush])
	return words
}
