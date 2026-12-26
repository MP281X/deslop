import {Option, Schema} from 'effect'

import {PlaceFields} from './file.ts'
import file from './garden.json' with {type: 'json'}

import {Ground} from '#rules/ground.ts'
import {Line} from '#rules/line.ts'
import type {Place} from '#rules/place.ts'

// How high the terrace lies.
const LEVEL = 2.81197
// oxlint-disable-next-line effecttsgo/schema-sync -- This file is part of the code, and the rules need it before anything runs.
const DATA = Schema.decodeUnknownSync(Schema.Struct(PlaceFields))(file)

// The garden over the city: free ground between walls, and the enemy on the round terrace.
export const GARDEN = {
	ground: new Ground(DATA.slabs, Option.none()),
	isRoad: false,
	lens: {angle: 0, gate: 110, mouth: [0, 0, -100], narrow: Option.none(), pull: 1.55, seeksFrom: 38, seeksTo: 46},
	line: new Line(DATA.points),
	site: {
		at: [-2.89, LEVEL, -46.1],
		from: -Infinity,
		gap: 6.45,
		isLevel: y => Math.abs(y - LEVEL) < 0.27,
		to: Infinity,
		yaw: 0
	},
	start: DATA.start
} satisfies Place
