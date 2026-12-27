// Everything the brush knows to draw, by name.
import {Number, Schema} from 'effect'

import {BLOWS} from './blows.ts'
import type {Cards} from './cards.ts'
import type {Surface} from './daylight.ts'
import {MOTIONS} from './motions.ts'
import type {Recipe} from './pieces.ts'

import type {Vec3} from '#rules/math.ts'

export type RecipeName = typeof RecipeName.Type
export const RecipeName = Schema.Literals([
	'bleed',
	'dodge',
	'fell',
	'gather',
	'guard',
	'hammer',
	'heavy',
	'hit',
	'hurt',
	'jump',
	'land',
	'lost',
	'parry',
	'start',
	'step',
	'strike'
])

const RECIPES: Readonly<Record<RecipeName, Recipe>> = {...BLOWS, ...MOTIONS}

export type StrokeOptions = {
	readonly at: Vec3
	readonly power: number
	// What is hit; the floor under the point if it is left out.
	readonly surface?: Surface
	// Of any length.
	readonly way: Vec3
}

export function play(cards: Cards, name: RecipeName, options: StrokeOptions) {
	const spot = cards.look(options.at).spot
	const size = Number.max(Math.hypot(options.way[0], options.way[1], options.way[2]), 1e-9)
	RECIPES[name](cards, {
		at: options.at,
		power: options.power,
		spot: {...spot, surface: options.surface ?? spot.surface},
		way: [options.way[0] / size, options.way[1] / size, options.way[2] / size]
	})
}
