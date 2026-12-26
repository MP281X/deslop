// Greaves and boots. A ridge down the front of the shin nests into the lip of the boot as the ankle bends; two lames overlap below it.
import {Array, Number} from 'effect'

import {BONE, KIND, Side, signPow} from './knight-clay.ts'
import type {Clay} from './knight-clay.ts'

import {clamp, forRange, lerp, soft} from '#rules/math.ts'

const DARK = [0, 0] as const
// Down the shaft: height, half its width and depth, how far forward, its height on the sheet, how far the ridge drops, how wide it is drawn, how its pen tilts, and how far the drawing slips at the side.
const SHAFT: readonly ShaftRow[] = [
	[411, 62, 54, 10, 494, 0, 0.7, 0.01, 8],
	[436, 90, 81, 12, 484, -44, 1, 0.4, 5],
	[418, 93, 85, 11, 490, -43, 0.96, 0.01, 7],
	[331, 84, 86, 8, 537, -34, 0.8, 0.01, 5],
	[277, 69, 76, 6, 564, -23, 0.68, 0.01, 6],
	[221, 62, 71, 4, 589, -11, 0.66, 0.01, 7],
	[160, 59, 68, 0, 610, 4, 0.63, 0.01, 10],
	[92, 70, 82, 1, 636, 34, 0.72, 0.01, 13],
	[81, 67, 81, 1, 642, 35, 0.76, -0.37, 13],
	[94, 48, 57, 1, 637, 34, 0.67, 0.01, 11]
]
// The foot under its plates, from heel to toe: height, how far forward, half its width, its depth; then its cross-section.
const ARCH = [
	[11, -107, 43, 62],
	[12, -78, 63, 78],
	[13, -16, 66, 85],
	[11, 37, 65, 83],
	[8, 109, 76, 79],
	[6, 127, 68, 76],
	[3, 147, 55, 61]
] as const
const SECTION = [
	[-1, -1],
	[-1, -0.28],
	[-0.89, 0.32],
	[-0.54, 0.8],
	[0, 1],
	[0.54, 0.8],
	[0.89, 0.32],
	[1, -0.28],
	[1, -1]
] as const
// The plate around the ankle: how far forward, how far out, how high.
const ANKLE = [
	[-117, 47, -51],
	[-110, 63, -7],
	[-87, 70, 27],
	[-52, 73, 55],
	[-27, 76, 45],
	[8, 78, 33],
	[43, 76, 8],
	[72, 72, -13],
	[92, 73, -36]
] as const
// The sole, from heel to toe: how far forward, half its width, how far it lifts off the ground.
const TREAD = [
	[-124, 0, 6],
	[-121, 29, 3],
	[-112, 49, 1],
	[-99, 62, 0],
	[-81, 69, 0],
	[-53, 69, 0],
	[-44, 66, 2],
	[-39, 63, 16],
	[-26, 61, 19],
	[1, 61, 17],
	[14, 63, 11],
	[24, 69, 1],
	[52, 78, 0],
	[90, 85, 0],
	[113, 85, 0],
	[137, 80, 1],
	[154, 73, 3],
	[169, 59, 6],
	[177, 36, 9],
	[180, 0, 10]
] as const
// Up the side of the sole: how wide, how high, how much it lifts, its height on the sheet, how its pen tilts and how wide that is.
const WELT = [
	[0.925, -125, 1, 1536, -0.82, 0.85],
	[1, -118, 0.94, 1528, -0.29, 0.85],
	[1, -93, 0.46, 1509, 0.21, 0.85],
	[0.965, -83, 0.13, 1492, 0.65, 0.15],
	[0, -77, 0, 1487, 1, 0.15]
] as const
// The lames over the foot: how far forward, height, half the width, how far the sides hang, height on the sheet.
const LAMES: readonly Lame[] = [
	{
		rows: [
			[-62, 44, 62, 88, 632],
			[-7, 65, 69, 101, 634],
			[34, 72, 70, 106, 636],
			[58, 52, 71, 93, 642],
			[78, 27, 73, 76, 646],
			[84, 16, 68, 61, 650]
		],
		span: 36
	},
	{
		rows: [
			[58, 16, 64, 66, 654],
			[84, 23, 71, 65, 655],
			[102, 23, 73, 60, 658],
			[123, 5, 77, 57, 665],
			[128, -9, 73, 53, 670]
		],
		span: 38
	},
	{
		rows: [
			[116, -5, 69, 56, 677],
			[139, -3, 76, 55, 678],
			[159, -23, 77, 47, 682],
			[175, -65, 77, 15, 688],
			[180, -86, 75, 5, 695]
		],
		span: 44
	}
]

type ShaftRow = readonly [number, number, number, number, number, number, number, number, number]

type LameRow = readonly [number, number, number, number, number]

type Lame = {readonly rows: readonly [LameRow, ...(readonly LameRow[])]; readonly span: number}

type Fold = {
	readonly dx: number
	readonly j: number
	// How much of the ridge down the front there is.
	readonly ridge: number
	readonly row: ShaftRow
	readonly u: number
}

type Panel = {
	readonly count: number
	readonly from: number
	readonly paint: (fold: Fold) => readonly [number, number]
	readonly side: Side
	readonly to: number
}

function buildPanel(clay: Clay, bone: number, panel: Panel) {
	clay.sheet({
		bone,
		columns: Array.range(0, panel.count),
		hard: 0.31,
		kind: KIND.stone,
		paint: spot => {
			const [high, wide, deep, ahead, , drop, , tilt] = spot.row
			const angle = lerp(panel.from, panel.to, spot.u)
			const dx = signPow(Math.sin(angle), 0.67)
			const dz = signPow(Math.cos(angle), 0.69)
			const middle = 1 - Math.abs(dx)
			const front = Number.max(0, dz)
			const ridge = middle * front
			return {
				at: [
					dx * wide * panel.side,
					high + drop * ridge + Number.max(0, -dz) * drop * 0.13,
					ahead + deep * dz + front * (spot.j > 2 ? 14 : 7) * middle
				],
				out: [panel.side * dx, tilt, dz],
				uv: panel.paint({dx, j: spot.j, ridge, row: spot.row, u: spot.u})
			}
		},
		pen: 6.3,
		rows: SHAFT
	})
}

function buildGreave(clay: Clay, bone: number) {
	for (const side of Side.literals) {
		buildPanel(clay, bone, {
			count: 7,
			from: 0,
			paint: fold => [
				220 + side * fold.dx * 42 * fold.row[6],
				clamp(fold.row[4] - fold.row[5] * 0.5 * fold.ridge, 486 + 21 * fold.ridge, 640 - 18 * fold.ridge)
			],
			side,
			to: 1.1
		})
		buildPanel(clay, bone, {
			count: 5,
			from: 1.1,
			paint: fold => [739 + fold.u * 35 + Math.sin(fold.j * 0.8), clamp(fold.row[4] + fold.row[8], 508, 635)],
			side,
			to: 2.24
		})
		buildPanel(clay, bone, {
			count: 5,
			from: 2.24,
			paint: fold => [1330 - 40 * fold.dx * side * fold.row[6], clamp(fold.row[4] + 4, 501, 635)],
			side,
			to: Math.PI
		})
	}
	// Its crown tips down over a dark joint.
	clay.form({
		bone,
		kind: KIND.black,
		pen: 2,
		rows: [
			[446, 13, 18, 26],
			[424, 82, 64, 16],
			[399, 76, 65, 21],
			[358, 69, 66, 21],
			[323, 0, 0]
		],
		sides: 12
	})
	clay.form({
		bone,
		hard: 0.37,
		kind: KIND.stone,
		paint: round => {
			const top = Number.max(0, round.dz) * (1 - Math.abs(round.dx))
			const isFront = round.dz > 0
			return {
				at: [round.at[0], round.at[1] - top * round.row[6], round.at[2] + top * 13],
				out: round.out,
				uv: [
					(isFront ? 220 : 1330) + round.dx * round.row[1] * 0.429,
					isFront ? round.row[5] + top * round.row[7] : Number.min(485, round.row[5] + 5)
				]
			}
		},
		pen: 6.1,
		power: 0.68,
		// After the ring its height on the sheet, how far its peak drops, and how far the drawing does.
		rows: [
			[468, 0, 2, 10, 0, 453, 0, 0],
			[462, 70, 56, 11, 0, 458, 13, 6],
			[437, 79, 67, 12, 0, 470, 28, 14],
			[422, 70, 65, 14, 0, 476, 44, 21],
			[420, 60, 55, 14, 0, 478, 47, 21],
			[414, 4, 7, 24, 0, 480, 45, 17]
		],
		sides: 16
	})
}

function buildSole(clay: Clay, bone: number, big: Side) {
	// The front leans to the big toe without getting wider.
	function lean(z: number, wide: number) {
		return ((big * Number.min(85 - wide, 7) * wide) / 80) * soft(z, 12, 164)
	}
	for (const side of Side.literals) {
		clay.sheet({
			bone,
			columns: WELT,
			hard: 0.41,
			kind: KIND.welt,
			paint: spot => {
				const [z, wide, lift] = spot.row
				const [out, high, lifts, page, tilt] = spot.column
				const heel = soft(-z, 91, 124)
				const toe = soft(z, 145, 180)
				return {
					at: [side * out * wide + lean(z, wide), high + lift * lifts, z],
					out: [side * out * (1 - 0.82 * Number.max(heel, toe)), tilt, toe - heel],
					uv: [1874 + (z + 124) * 0.493, page]
				}
			},
			pen: 2.7,
			rows: TREAD,
			weigh: spot => spot.column[5]
		})
	}
	clay.sheet({
		bone,
		columns: Array.range(0, 1),
		hard: 0.47,
		kind: KIND.sole,
		paint: spot => {
			const [z, wide, lift] = spot.row
			const x = Number.decrement(2 * spot.u) * wide * 0.925 + lean(z, wide)
			return {
				at: [x, -125 + lift, z],
				out: [0, -1, 0],
				uv: [1877 + ((1024 + x * 11) * 144) / 2048, 1560 + ((64 + (z + 124) * 6) * 154) / 2048]
			}
		},
		rows: TREAD
	})
}

function buildLames(clay: Clay, bone: number) {
	for (const lame of LAMES) {
		const first = lame.rows[0][4]
		const last = Array.lastNonEmpty(lame.rows)[4]
		clay.sheet({
			bone,
			columns: Array.range(0, 12),
			hard: 0.34,
			kind: KIND.stone,
			paint: spot => {
				const [z, y, wide, drop, page] = spot.row
				const angle = Math.PI * (spot.u - 0.5)
				const dx = signPow(Math.sin(angle), 0.79)
				const aside = Math.abs(dx)
				const down = 1 - signPow(Math.cos(angle), 1.2)
				const isSide = spot.column === 0 || spot.column === 12
				const toe = z > 150 ? 29 * dx * dx * soft(z, 150, 180) : 0
				return {
					at: [dx * wide, isSide ? -82 : y - down * drop - aside * 9, z - aside * 7 - toe],
					out: [dx, 0.87 * Math.cos(angle), Math.sin(Math.PI * spot.v) * 0.73 + 0.16],
					uv: [
						216 + dx * lame.span * 0.94,
						clamp(page + aside * (spot.j === 0 ? 13 : 9) + down * 2, first + aside * 9, last + aside * 5)
					]
				}
			},
			pen: 5.4,
			rows: lame.rows,
			weigh: spot => (spot.row[0] >= 150 ? 0.32 : 1)
		})
	}
}

function buildBoot(clay: Clay, bone: number, big: Side) {
	clay.sheet({
		bone,
		columns: SECTION,
		kind: KIND.black,
		paint: spot => {
			const [y, z, wide, deep] = spot.row
			const [x, high] = spot.column
			return {at: [wide * x, Number.max(-90, -73 + (y + deep * 0.55) * high), z], out: [x, high, 0], uv: DARK}
		},
		pen: 3.8,
		rows: ARCH
	})
	for (const side of Side.literals) {
		clay.sheet({
			bone,
			columns: ANKLE,
			hard: 0.41,
			kind: KIND.stone,
			paint: spot => {
				const [z, wide, high] = spot.column
				return {
					at: [side * wide * spot.row, lerp(high, -81, spot.v), z],
					out: [side, spot.v > 0.91 ? -0.4 : 1 - spot.v, 0],
					uv: [954 + 98 * spot.u, lerp(661 + Math.abs(spot.u - 0.43) * 39, 689, spot.v)]
				}
			},
			pen: 5.1,
			rows: [0.82, 0.82, 1, 1, 0.96]
		})
	}
	buildSole(clay, bone, big)
	buildLames(clay, bone)
	clay.form({
		bone,
		kind: KIND.stone,
		paint: round => ({at: round.at, out: round.out, uv: [1335 + round.dx * 27, 651 + round.v * 35]}),
		pen: 5.1,
		power: 0.72,
		rows: [
			[137, 0, 0, -12],
			[104, 58, 66, -10],
			[34, 63, 73, -22],
			[24, 64, 80, -30],
			[-15, 69, 95, -24],
			[-68, 75, 95, -28],
			[-86, 73, 94, -27],
			[-93, 0, 0, -25]
		],
		sides: 12
	})
}

export function buildLegs(clay: Clay) {
	forRange(0, 2, index => {
		buildGreave(clay, BONE.shins[index] ?? BONE.shins[0])
		buildBoot(clay, BONE.soles[index] ?? BONE.soles[0], index === 0 ? 1 : -1)
	})
}
