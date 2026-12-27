import {Array, Number, Option, Schema, pipe} from 'effect'

import {At, PlaceFields} from './file.ts'
import file from './foundry.json' with {type: 'json'}

import {Ground} from '#rules/ground.ts'
import {Line} from '#rules/line.ts'
import type {Place} from '#rules/place.ts'

// oxlint-disable-next-line effecttsgo/schema-sync -- This file is part of the code, and the rules need it before anything runs.
const DATA = Schema.decodeUnknownSync(
	Schema.Struct({
		...PlaceFields,
		angle: Schema.Finite,
		// The edge of everything that carries a foot, as a closed outline.
		contour: Schema.Array(Schema.Tuple([Schema.Finite, Schema.Finite])),
		// The cross sections of the road.
		lane: Schema.Array(Schema.Struct({angle: Schema.Finite, at: At, width: Schema.Finite})),
		mouth: At
	})
)(file)
const LINE = new Line(DATA.points)
const EDGES = pipe(
	DATA.contour,
	Array.zip([...Array.drop(DATA.contour, 1), ...Array.take(DATA.contour, 1)]),
	Array.filter(edge => edge[0][1] !== edge[1][1]),
	Array.map(edge => ({
		high: Number.max(edge[0][1], edge[1][1]),
		lean: (edge[1][0] - edge[0][0]) / (edge[1][1] - edge[0][1]),
		low: Number.min(edge[0][1], edge[1][1]),
		x: edge[0][0],
		z: edge[0][1]
	}))
)

type Row = {
	readonly nx: number
	readonly nz: number
	readonly wide: number
	readonly x: number
	readonly y: number
	readonly z: number
}

function rowsOf(from: number, to: number) {
	return pipe(
		DATA.lane,
		Array.drop(from),
		Array.take(to - from),
		Array.map(
			one =>
				({
					nx: Math.sin(one.angle),
					nz: Math.cos(one.angle),
					wide: one.width,
					x: one.at[0],
					y: one.at[1],
					z: one.at[2]
				}) satisfies Row
		)
	)
}

// The forecourt and the stairs descend along rows that stand askew to the road.
const COURT = rowsOf(12, 21)
const STAIRS = rowsOf(30, 37)

// Between which two rows a point lies, how far from one to the other, and how far beside them.
function between(rows: readonly Row[], x: number, z: number) {
	return pipe(
		rows,
		Array.zip(Array.drop(rows, 1)),
		Array.findFirst(pair => {
			const back = (pair[0].x - x) * pair[0].nx + (pair[0].z - z) * pair[0].nz
			const ahead = (x - pair[1].x) * pair[1].nx + (z - pair[1].z) * pair[1].nz
			if (back < 0 || ahead < 0) return Option.none()
			return Option.some({
				aside: Math.abs((x - pair[0].x) * pair[0].nz - (z - pair[0].z) * pair[0].nx),
				from: pair[0],
				share: back / (back + ahead),
				to: pair[1]
			})
		})
	)
}

function stairs(x: number, z: number, level: number) {
	if (x < 4.2 || z > -27.1 || x > 17 || z < -39.7) return level
	if (Option.exists(Array.head(STAIRS), row => (row.x - x) * row.nx + (row.z - z) * row.nz < 0)) {
		return x < 12 ? Number.min(level, -1.24) : level
	}
	return Option.match(between(STAIRS, x, z), {
		onNone: () => (x > 11 ? Number.max(0.57, level) : level),
		onSome: step => {
			if (step.aside > step.from.wide + 0.66) return level
			return step.from.y + (step.to.y - step.from.y) * (step.share < 0.5 ? 0.5 : 1) + 0.049
		}
	})
}

function treads(x: number, z: number, level: number) {
	return pipe(
		z < -11 && z > -26 && x < 4.1 ? between(COURT, x, z) : Option.none(),
		Option.filter(step => step.aside < step.from.wide + 0.41),
		Option.match({
			onNone: () => stairs(x, z, level),
			onSome: step => step.from.y + (step.to.y - step.from.y) * step.share + 0.01
		})
	)
}

// The foundry: one road past the furnace, down to the forecourt where the enemy waits, and up the stairs to the gate.
export const FOUNDRY = {
	ground: new Ground(
		DATA.slabs,
		Option.some({
			inside: (x, z) =>
				Array.countBy(EDGES, edge => z >= edge.low && z < edge.high && x < edge.x + (z - edge.z) * edge.lean) % 2 === 1,
			line: LINE,
			treads
		})
	),
	isRoad: true,
	lens: {
		angle: DATA.angle,
		gate: LINE.startOf(38),
		mouth: DATA.mouth,
		narrow: Option.none(),
		pull: 0,
		seeksFrom: 14,
		seeksTo: 22.8
	},
	line: LINE,
	site: {at: LINE.place(24.17, 0.29), from: 22.84, gap: 7.47, isLevel: y => y < -0.54, to: 32.3, yaw: -2.09},
	start: DATA.start
} satisfies Place
