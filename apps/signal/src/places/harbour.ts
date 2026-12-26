import {Array, Function, Option, Schema} from 'effect'

import {At, PlaceFields} from './file.ts'
import file from './harbour.json' with {type: 'json'}

import {Ground} from '#rules/ground.ts'
import {Line} from '#rules/line.ts'
import type {Place} from '#rules/place.ts'

// oxlint-disable-next-line effecttsgo/schema-sync -- This file is part of the code, and the rules need it before anything runs.
const DATA = Schema.decodeUnknownSync(Schema.Struct({...PlaceFields, mouth: At}))(file)
const LINE = new Line(DATA.points)
// Only the planks are ground: past them is water.
const PLANKS = Array.filter(new Ground(DATA.slabs, Option.none()).slabs, slab => slab.kind === 'bridge')

// The ink harbour: a boardwalk over the tide, and the enemy on the wide pier.
export const HARBOUR = {
	ground: new Ground(
		DATA.slabs,
		Option.some({
			inside: (x, z) =>
				Array.some(PLANKS, slab => {
					const dx = x - slab.x
					const dz = z - slab.z
					return (
						Math.abs(dx * slab.cos - dz * slab.sin) <= slab.u - 0.035 &&
						Math.abs(dx * slab.sin + dz * slab.cos) <= slab.v
					)
				}),
			line: LINE,
			treads: (_x, _z, level) => level
		})
	),
	isRoad: true,
	lens: {
		angle: 0,
		gate: LINE.startOf(8),
		mouth: DATA.mouth,
		narrow: Option.some([-0.236, -0.097]),
		pull: 0,
		seeksFrom: 26,
		seeksTo: 32.6
	},
	line: LINE,
	site: {at: LINE.place(35, 0.29), from: 32.7, gap: 7.47, isLevel: Function.constTrue, to: 44.1, yaw: LINE.angle(35)},
	start: DATA.start
} satisfies Place
