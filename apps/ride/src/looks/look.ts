import {Array, Option, Predicate} from 'effect'

import type {Skin} from './skin.ts'
import type {Stage} from './stage.ts'
import {STROKES} from './tile.ts'
import {USUAL} from './words.ts'
import type {Words, WordsOptions} from './words.ts'

import type {Camera} from '#game/camera.ts'
import type {Variant} from '#game/variant.ts'
import type {World} from '#game/world.ts'
import type {Vector} from '#rig/space.ts'

const BLADE: Many = {
	corners: [-1, 0, 1, 0, -0.72, 0.5, 0.72, 0.5, 0, 1],
	count: 72_000,
	triangles: [0, 1, 2, 2, 1, 3, 2, 3, 4]
}
const HAIRS = Array.range(0, 2)
// Three hairs: which one, its side, its end.
const STROKE: Cut = {
	corners: Array.flatMap(HAIRS, n => [n, 0, 0, n, 1, 0, n, 0, 1, n, 1, 1]),
	triangles: Array.flatMap(HAIRS, n => Array.map([0, 1, 2, 1, 3, 2], corner => n * 4 + corner))
}

// What draws one frame, all of it. Another look may draw the next one, so it leaves WebGL as it found it: depth test on, no culling, no blending, the screen as target.
export type Picture = {readonly draw: (world: World, camera: Camera) => void}

// A thing in one look. What is clear lets something behind it through: it comes last, its colour already multiplied by how much it covers.
export type Drawn = Picture & {readonly isClear: boolean}

// Something in the world, the same shape in the same place in every look. `dress` makes its programs, whose colours are the look's words.
export type Thing = {readonly dress: (skin: Skin) => Drawn}

// A shape: its corners, some numbers each, and the triangles between them.
export type Cut = {readonly corners: readonly number[]; readonly triangles: readonly number[]}

// A shape, and how many of it there are.
export type Many = Cut & {readonly count: number}

export type Turf = {
	readonly far: number
	readonly lean: number
	readonly sway: number
	readonly tall: number
	readonly wide: number
}

export type LookOptions = Variant & {
	// How far a broken giant's pieces make room for your sight, in times the way from the eye to you. Usually 1: up to you.
	readonly ahead?: number
	// Behind everything. Without it the land's own sky.
	readonly back?: Vector
	// Another shape for a blade of grass, two numbers a corner, and 72,000 blades at most.
	readonly blade?: Many
	// What every giant wears, and every giant's pieces: single feathers, three numbers a corner, spread over its clay. `grow` leaves out where none belongs.
	readonly coat?: Many
	// Next to the painted grass, 1 for the same: how far one sees it (no more than 1), how it sways, how tall and wide it is, and how much more it leans.
	readonly grass?: Partial<Turf>
	// Shadows and strokes in the air let what is behind them through.
	readonly isClear?: boolean
	// Clay without the loose strokes that lie on it.
	readonly isSmooth?: boolean
	// How thick the line around them is, 0 for none.
	readonly lines: {readonly giant: number; readonly rider: number}
	// Functions of its own, in GLSL, for its words.
	readonly own?: string
	// Tiles laid once, each `vec4 pic(vec2 u)` that repeats from 0 to 1: `paint` in place of the painted strokes, with the channels STROKES in tile.ts says, because lay, bristle, laid, runs and burn read them, `tile` one more.
	readonly paint?: string
	// Another shape for a loose stroke, three numbers a corner.
	readonly stroke?: Cut
	// Where its light comes from.
	readonly sun: Vector
	// What only this look has. It hands back between its steps, so the look before it goes on drawing.
	readonly things?: (stage: Stage) => Generator<boolean, readonly Thing[]>
	readonly tile?: string
	readonly words: WordsOptions
}

export type Look = Variant & {
	readonly ahead: number
	readonly back: Option.Option<Vector>
	readonly blade: Many
	readonly coat: Option.Option<Many>
	readonly grass: Turf
	readonly hasSky: boolean
	readonly isClear: boolean
	readonly isSmooth: boolean
	readonly lines: {readonly giant: number; readonly rider: number}
	readonly own: string
	readonly paint: string
	readonly stroke: Cut
	readonly sun: Vector
	readonly things: (stage: Stage) => Generator<boolean, readonly Thing[]>
	readonly tile: Option.Option<string>
	readonly words: Words
}

// A look, with everything it leaves as it is.
export function makeLook(options: LookOptions) {
	return {
		ahead: 1,
		blade: BLADE,
		hasSky: Predicate.isNotUndefined(options.words.sky),
		isClear: false,
		isSmooth: false,
		own: '',
		paint: STROKES,
		stroke: STROKE,
		// oxlint-disable-next-line require-yield -- nothing to wait for
		*things() {
			return []
		},
		...options,
		back: Option.fromUndefinedOr(options.back),
		coat: Option.fromUndefinedOr(options.coat),
		grass: {far: 1, lean: 0, sway: 1, tall: 1, wide: 1, ...options.grass},
		tile: Option.fromUndefinedOr(options.tile),
		words: {...USUAL, ...options.words}
	} satisfies Look
}
