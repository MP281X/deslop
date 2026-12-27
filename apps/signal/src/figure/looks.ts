// What each kind of body wears: heavy cloth that streams and swings, and bands of ink between pieces that never touch.
import {Option} from 'effect'

import {FOE_PACK, HERO_PACK} from './packs.ts'
import type {FigurePack} from './packs.ts'
import rest from './rest.json' with {type: 'json'}
import type {Band} from './ribbon.ts'
import type {Cut} from './sheet.ts'

import type {Body} from '#rules/body.ts'

// Everything that makes a kind of body look as it does.
export type Look = {
	readonly bands: readonly Band[]
	readonly cuts: Readonly<Record<string, Cut>>
	// Where each bone's joint is in the drawn body.
	readonly joints: readonly (readonly number[])[]
	readonly pack: FigurePack
}

export const FOE_LOOK: Look = {
	bands: [
		{
			from: {bone: 3, x: 0, y: -0.02, z: -0.02},
			length: 0.544,
			name: 'neck',
			phase: 0,
			to: Option.some({bone: 4, x: 0, y: 0.1, z: 0.05}),
			width: 0.076
		},
		// Behind the thigh, never through the apron.
		{
			from: {bone: 0, x: 0.11, y: -0.3, z: -0.07},
			length: 0.56,
			name: 'legL',
			phase: 4,
			to: Option.some({bone: 13, x: 0, y: -0.24, z: -0.07}),
			width: 0.056525
		},
		{
			from: {bone: 0, x: -0.11, y: -0.3, z: -0.07},
			length: 0.56,
			name: 'legR',
			phase: 5.3,
			to: Option.some({bone: 14, x: 0, y: -0.24, z: -0.07}),
			width: 0.056525
		},
		{
			from: {bone: 2, x: 0.1, y: 0.2, z: -0.14},
			length: 1.215,
			name: 'tailA',
			phase: 6,
			to: Option.none(),
			width: 0.08075
		},
		{
			from: {bone: 0, x: -0.1, y: 0.1, z: -0.13},
			length: 1.08,
			name: 'tailB',
			phase: 7.7,
			to: Option.none(),
			width: 0.076
		}
	],
	cuts: {
		coat: {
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
	},
	joints: rest.foe.joints,
	pack: FOE_PACK
}

export const HERO_LOOK: Look = {
	bands: [
		{
			from: {bone: 3, x: 0, y: -0.02, z: -0.02},
			length: 0.2,
			name: 'neck',
			phase: 0,
			to: Option.some({bone: 4, x: 0, y: 0.08, z: -0.02}),
			width: 0.042
		},
		{
			from: {bone: 2, x: 0.2, y: 0.16, z: -0.02},
			length: 0.4,
			name: 'armL',
			phase: 1,
			to: Option.some({bone: 7, x: 0, y: -0.11, z: 0}),
			width: 0.042
		},
		{
			from: {bone: 2, x: -0.2, y: 0.16, z: -0.02},
			length: 0.4,
			name: 'armR',
			phase: 2.2,
			to: Option.some({bone: 8, x: 0, y: -0.11, z: 0}),
			width: 0.042
		},
		{
			from: {bone: 2, x: 0.05, y: 0.03, z: -0.05},
			length: 0.36,
			name: 'waist',
			phase: 3,
			to: Option.some({bone: 0, x: -0.05, y: 0.08, z: 0.03}),
			width: 0.051
		},
		{
			from: {bone: 0, x: 0.1, y: -0.08, z: 0},
			length: 0.624,
			name: 'legL',
			phase: 4,
			to: Option.some({bone: 13, x: 0, y: -0.2, z: -0.02}),
			width: 0.045
		},
		{
			from: {bone: 0, x: -0.1, y: -0.08, z: 0},
			length: 0.624,
			name: 'legR',
			phase: 5.3,
			to: Option.some({bone: 14, x: 0, y: -0.2, z: -0.02}),
			width: 0.045
		},
		{
			from: {bone: 2, x: 0.1, y: 0.14, z: -0.12},
			length: 1.2825,
			name: 'tailA',
			phase: 6,
			to: Option.none(),
			width: 0.048
		},
		{
			from: {bone: 0, x: -0.08, y: 0.06, z: -0.12},
			length: 1.08,
			name: 'tailB',
			phase: 7.7,
			to: Option.none(),
			width: 0.042
		}
	],
	cuts: {
		hood: {
			bone: 4,
			closed: false,
			cols: 1,
			drag: 3,
			flat: 0,
			hits: [],
			joint: [0, 1.62, 0.003],
			rest: rest.hero.hood,
			rows: 4,
			stray: 0.4
		},
		mantle: {
			bone: 2,
			closed: true,
			cols: 14,
			drag: 2.4,
			flat: 0.16,
			hits: [2, 8, 9, 10],
			joint: [0, 1.28, -0.012],
			rest: rest.hero.mantle,
			rows: 5,
			stray: 0.17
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
	joints: rest.hero.joints,
	pack: HERO_PACK
}

export function lookOf(body: Body) {
	return body.kind.foe ? FOE_LOOK : HERO_LOOK
}
