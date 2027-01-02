// What each kind of body wears: heavy cloth that streams and swings, and bands of ink between pieces that never touch.
import {Array, Option} from 'effect'

import {SENTINEL_JOINTS, STALKER_JOINTS} from './keeper-bind.ts'
import {
	CAGED_PACK,
	DOORMAN_PACK,
	FOE_PACK,
	HALF_PACK,
	HERO_PACK,
	PAVING_PACK,
	SENTINEL_PACK,
	STALKER_PACK,
	TORN_PACK
} from './packs.ts'
import type {FigurePack} from './packs.ts'
import rest from './rest.json' with {type: 'json'}
import type {Band} from './ribbon.ts'
import type {Cut} from './sheet.ts'

import type {Vec3} from '#rules/math.ts'

// Everything that makes a kind of body look as it does.
export type Look = {
	readonly bands: readonly Band[]
	// Where a light burns in the chest.
	readonly cage: Option.Option<Vec3>
	readonly cuts: Readonly<Record<string, Cut>>
	// Where each bone's joint is in the drawn body.
	readonly joints: readonly (readonly number[])[]
	readonly pack: FigurePack
	// How thick the shoulders are under the cloth.
	readonly shoulders: number
	// Where the middle of each sole is from its bone, and how long it is.
	readonly soles: readonly {
		readonly across: number
		readonly bone: number
		readonly forward: number
		readonly long: number
	}[]
}

// The bones of a body in boots. The middle of a sole is a little behind the ball of the foot.
function booted(joints: Look['joints']) {
	return {
		joints,
		soles: Array.map([15, 16], bone => {
			const [across = 0, , long = 0] = joints[bone + 2] ?? []
			return {across, bone, forward: long * 0.43, long}
		})
	}
}

const FOE_COAT: Cut = {
	bone: 2,
	closed: false,
	cols: 16,
	drag: 1.8,
	flat: 0.55,
	hits: [0, 1, 2, 4, 5, 6, 7],
	joint: [0, 1.4592, -0.01368],
	rest: rest.foe.coat,
	rows: 7,
	stray: 0.5
}

// The same five ties on both coats. Keep the thicker strands behind the apron.
function ribbons(neck: Band, leg: {readonly from: number; readonly to: number; readonly width: number}, tail: number) {
	function shin(side: number) {
		return {
			from: {bone: 0, x: side * 0.11, y: -0.3, z: leg.from},
			length: 0.56,
			name: side > 0 ? 'legL' : 'legR',
			phase: side > 0 ? 4 : 5.3,
			to: Option.some({bone: side > 0 ? 13 : 14, x: 0, y: -0.24, z: leg.to}),
			width: leg.width
		} satisfies Band
	}
	return [
		neck,
		shin(1),
		shin(-1),
		{
			from: {bone: 2, x: 0.1, y: 0.2, z: -0.14},
			length: tail * 1.125,
			name: 'tailA',
			phase: 6,
			to: Option.none(),
			width: neck.width * 1.0625
		},
		{
			from: {bone: 0, x: -0.1, y: 0.1, z: -0.13},
			length: tail,
			name: 'tailB',
			phase: 7.7,
			to: Option.none(),
			width: neck.width
		}
	] satisfies readonly Band[]
}

export const FOE_LOOK: Look = {
	...booted(rest.foe.joints),
	bands: ribbons(
		{
			from: {bone: 3, x: 0, y: -0.02, z: -0.02},
			length: 0.544,
			name: 'neck',
			phase: 0,
			to: Option.some({bone: 4, x: 0, y: 0.1, z: 0.05}),
			width: 0.076
		},
		{from: -0.07, to: -0.07, width: 0.056525},
		1.08
	),
	cage: Option.none(),
	cuts: {coat: FOE_COAT},
	pack: FOE_PACK,
	shoulders: 0.085
}

export const CAGED_LOOK: Look = {
	...booted(rest.caged.joints),
	bands: ribbons(
		{
			from: {bone: 3, x: 0, y: -0.02, z: -0.02},
			length: 0.256,
			name: 'neck',
			phase: 0,
			to: Option.some({bone: 4, x: 0, y: 0.1, z: -0.02}),
			width: 0.04
		},
		{from: 0, to: -0.02, width: 0.0425},
		0.64
	),
	cage: Option.some([0, 1.5, 0.03]),
	cuts: {
		coat: {
			...FOE_COAT,
			flat: 0,
			hits: [0, 1, 2, 4, 5, 6, 7, 8, 9, 10],
			joint: [0, 1.492, -0.01368],
			rest: rest.caged.coat,
			stray: 0.6
		}
	},
	pack: CAGED_PACK,
	shoulders: 0.0965
}

// The first enemy's coat and ribbons on a taller body, half of which is only drawn.
export const HALF_LOOK: Look = {
	...FOE_LOOK,
	...booted(rest.half.joints),
	cuts: {coat: {...FOE_COAT, joint: [0, 1.657, -0.01368], rest: rest.half.coat}},
	pack: HALF_PACK
}

export const HERO_LOOK: Look = {
	...booted(rest.hero.joints),
	bands: [
		{
			from: {bone: 3, x: 0, y: -0.02, z: -0.02},
			length: 0.2,
			name: 'neck',
			phase: 0,
			to: Option.some({bone: 4, x: 0, y: 0.08, z: -0.02}),
			width: 0.042
		},
		// Along the bone, where the cape lies on it.
		{
			from: {bone: 5, x: 0, y: -0.1, z: 0},
			length: 0.33,
			name: 'armL',
			phase: 1,
			to: Option.some({bone: 7, x: 0, y: -0.11, z: 0}),
			width: 0.042
		},
		{
			from: {bone: 6, x: 0, y: -0.1, z: 0},
			length: 0.33,
			name: 'armR',
			phase: 2.2,
			to: Option.some({bone: 8, x: 0, y: -0.11, z: 0}),
			width: 0.042
		},
		{
			from: {bone: 2, x: 0.03, y: 0.05, z: -0.04},
			length: 0.36,
			name: 'waist',
			phase: 3,
			to: Option.some({bone: 0, x: -0.06, y: 0.02, z: -0.02}),
			// Slack, so that it winds through the air between chest and belt.
			width: 0.04
		},
		{
			from: {bone: 0, x: 0.1, y: -0.06, z: 0},
			length: 0.63,
			name: 'legL',
			phase: 4,
			to: Option.some({bone: 13, x: 0, y: -0.2, z: -0.006}),
			width: 0.056
		},
		{
			from: {bone: 0, x: -0.1, y: -0.06, z: 0},
			length: 0.63,
			name: 'legR',
			phase: 5.3,
			to: Option.some({bone: 14, x: 0, y: -0.2, z: -0.006}),
			width: 0.056
		},
		{
			from: {bone: 1, x: 0.07, y: 0.02, z: -0.07},
			length: 1.5,
			name: 'tailA',
			phase: 6,
			to: Option.none(),
			// Both leave through the open waist, under the cape and over the belt.
			width: 0.09
		},
		{
			from: {bone: 0, x: -0.09, y: 0.03, z: -0.1},
			length: 1.25,
			name: 'tailB',
			phase: 7.7,
			to: Option.none(),
			width: 0.075
		}
	],
	cage: Option.none(),
	cuts: {
		mantle: {
			bone: 2,
			closed: true,
			cols: 14,
			drag: 2.4,
			flat: 0.44,
			hits: [2, 8, 9, 10, 11],
			joint: [0, 1.28, -0.012],
			rest: rest.hero.mantle,
			rows: 5,
			stray: 0.13
		},
		skirt: {
			bone: 0,
			closed: true,
			cols: 16,
			drag: 2,
			flat: 0.42,
			hits: [0, 4, 5, 6, 7],
			joint: [0, 1.03, 0],
			rest: rest.hero.skirt,
			rows: 6,
			stray: 0.3
		}
	},
	pack: HERO_PACK,
	shoulders: 0.085
}

// One sheet of paper with a burning street in it. Nothing else hangs on it.
export const TORN_LOOK: Look = {
	...booted(rest.torn.joints),
	bands: [],
	cage: Option.none(),
	cuts: {
		coat: {...FOE_COAT, drag: 2.6, flat: 0, hits: [], joint: [0, 1.457, -0.01368], rest: rest.torn.coat, stray: 0.75}
	},
	pack: TORN_PACK,
	shoulders: 0.085
}

// Everything he has is wood, iron and the door in his hands.
export const DOORMAN_LOOK: Look = {
	...booted(rest.doorman.joints),
	bands: [],
	cage: Option.none(),
	cuts: {},
	pack: DOORMAN_PACK,
	shoulders: 0.2
}

// The ground his door has broken. It stands nowhere and wears nothing.
export const PAVING_LOOK: Look = {...DOORMAN_LOOK, joints: [], pack: PAVING_PACK, soles: []}

export const SENTINEL_LOOK: Look = {
	bands: [],
	cage: Option.none(),
	cuts: {},
	...booted(SENTINEL_JOINTS),
	pack: SENTINEL_PACK,
	shoulders: 0.34
}
export const STALKER_LOOK: Look = {
	bands: [],
	cage: Option.none(),
	cuts: {},
	joints: STALKER_JOINTS,
	pack: STALKER_PACK,
	shoulders: 0.21,
	soles: Array.map([17, 18], bone => {
		const [across = 0, , forward = 0] = STALKER_JOINTS[bone] ?? []
		return {across, bone, forward: forward + 0.06, long: 0.27}
	})
}
