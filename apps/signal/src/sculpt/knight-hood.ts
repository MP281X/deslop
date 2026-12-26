// The hood and the mask in it. Points of the drawing: how far from its middle, how far down the page, and how far forward in the side view, in pixels of the sheet.
import {Array, Number, Tuple} from 'effect'

import {BONE, KIND, Side, along, silk} from './knight-clay.ts'
import type {Clay} from './knight-clay.ts'
import {direction} from './vectors.ts'

import {add} from '#hero/frames.ts'
import {between, soft} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const DARK = [0, 0] as const
const MIDDLE: Vec3 = [0, 59, 901]
// From the brow over the opening to the chin, each from its rim to the back of the head.
const SHELL: Array.NonEmptyReadonlyArray<Rim> = [
	[
		[0, 41, 959],
		[0, 29, 943],
		[0, 11, 903],
		[0, 14, 866],
		[0, 26, 846],
		[0, 53, 826]
	],
	[
		[14, 46, 951],
		[18, 33, 937],
		[16, 16, 901],
		[13, 19, 862],
		[12, 31, 845],
		[10, 56, 829]
	],
	[
		[24, 54, 937],
		[28, 42, 926],
		[27, 27, 897],
		[24, 29, 864],
		[20, 42, 845],
		[16, 62, 832]
	],
	[
		[31, 66, 924],
		[37, 55, 915],
		[36, 42, 892],
		[33, 45, 865],
		[26, 55, 846],
		[18, 68, 836]
	],
	[
		[37, 82, 912],
		[44, 71, 901],
		[41, 61, 881],
		[37, 64, 861],
		[29, 68, 849],
		[21, 74, 839]
	],
	[
		[42, 95, 906],
		[49, 85, 898],
		[47, 78, 878],
		[43, 81, 855],
		[35, 84, 844],
		[22, 85, 836]
	],
	[
		[44, 102, 905],
		[55, 99, 895],
		[52, 94, 880],
		[48, 94, 854],
		[37, 96, 837],
		[23, 98, 828]
	],
	[
		[38, 113, 909],
		[49, 111, 897],
		[47, 108, 877],
		[42, 106, 854],
		[31, 107, 837],
		[20, 109, 830]
	],
	[
		[30, 124, 915],
		[38, 122, 900],
		[37, 119, 879],
		[32, 118, 855],
		[26, 117, 840],
		[15, 117, 833]
	],
	[
		[16, 136, 922],
		[20, 134, 903],
		[18, 130, 879],
		[17, 128, 857],
		[14, 127, 843],
		[8, 127, 837]
	],
	[
		[0, 146, 927],
		[0, 143, 906],
		[0, 140, 880],
		[0, 138, 856],
		[0, 136, 845],
		[0, 134, 840]
	]
]
// The mask, each row from the ridge in its middle to the temple. The eye lies between the brow and the cheek.
const BROW: Rim = [
	[0, 52, 949],
	[2, 53, 942],
	[7, 54, 940],
	[11, 56, 936],
	[13, 57, 930],
	[11, 59, 922]
]
const BULGE: Rim = [
	[0, 55, 949],
	[4, 56, 945],
	[11, 57, 942],
	[18, 59, 936],
	[20, 61, 929],
	[18, 63, 917]
]
const LID: Rim = [
	[0, 66.4, 952],
	[4, 65, 949],
	[13, 62, 945],
	[21, 60, 935],
	[23, 62, 926],
	[20, 66, 915]
]
const LASH: Rim = [
	[0, 70.5, 953],
	[5, 74, 950],
	[13, 76, 944],
	[21, 73, 935],
	[23, 71, 926],
	[20, 75, 915]
]
const CHEEK: readonly Rim[] = [
	[
		[0, 76, 954.5],
		[5, 79, 952],
		[14, 80, 945],
		[21, 78, 935],
		[22, 77, 926],
		[19, 80, 915]
	],
	[
		[0, 91, 954.5],
		[6, 89, 948],
		[13, 89, 940],
		[18, 86, 934],
		[20, 84, 927],
		[17, 85, 919]
	],
	[
		[0, 97, 954],
		[3, 98, 949],
		[10, 96, 941],
		[15, 94, 935],
		[16, 93, 927],
		[12, 92, 919]
	],
	[
		[0, 113, 951],
		[2, 112, 949],
		[7, 109, 944],
		[9, 107, 938],
		[10, 104, 930],
		[7, 102, 924]
	],
	[
		[0, 123, 949],
		[1, 122, 947],
		[3, 119, 943],
		[5, 117, 940],
		[5, 116, 936],
		[4, 112, 929]
	],
	[
		[0, 128.8, 948],
		[0.4, 128, 947.9],
		[1, 127, 946],
		[1.3, 126, 945],
		[1, 125, 944],
		[0.5, 124, 943]
	]
]
const UPPER = [BROW, BULGE, LID]
const LOWER = [LASH, ...CHEEK]
// Half the width of the dark line down the ridge, where it is wider than elsewhere.
const RIDGE = [
	{at: [0, 42.5, 955], wide: 4},
	{at: [0, 52, 949], wide: 1.7},
	{at: [0, 55, 949], wide: 0.57},
	{at: [0, 66.4, 952], wide: 1.25},
	{at: [0, 70.5, 953], wide: 1.25},
	...Array.map(CHEEK, rim => ({at: rim[0], wide: 0.57}))
] as const

type Rim = readonly [Vec3, Vec3, Vec3, Vec3, Vec3, Vec3]

// A point of the drawing in the space of the head.
function head(side: Side, at: Vec3) {
	return [side * at[0] * 2.08, (131 - at[1]) * 2.035, (at[2] - 904) * 2.04] satisfies Vec3
}

// Where the cloth of the hood is, around its opening and from there back.
function shellAt(u: number, v: number) {
	return silk(
		Array.makeBy(6, column =>
			silk(
				Array.map(SHELL, rim => rim[column] ?? rim[0]),
				u
			)
		),
		v
	)
}

// The rim turned inwards, by a share.
function rimAt(u: number, turn: number) {
	const at = shellAt(u, 0)
	return [
		at[0] * (1 - 0.118 * turn),
		at[1] + (84 - at[1]) * 0.103 * turn,
		at[2] - turn * (4.7 + 3 * Math.sin(Math.PI * u))
	] satisfies Vec3
}

function buildCloth(clay: Clay, side: Side) {
	function outward(at: Vec3) {
		return [side * at[0], (78 - at[1]) * 0.74, (at[2] - 892) * 0.63] satisfies Vec3
	}
	clay.sheet({
		bone: BONE.hood,
		columns: Array.range(0, 20),
		kind: KIND.cloth,
		paint: spot => {
			const at = shellAt(spot.u, spot.v)
			return {at: head(side, at), out: outward(at), uv: [1790 + 244 * spot.u, 12 + spot.v * 636]}
		},
		pen: 3.8,
		rows: Array.range(0, 12)
	})
	// Its back closes behind the crown.
	clay.sheet({
		bone: BONE.hood,
		columns: Array.range(0, 20),
		kind: KIND.cloth,
		paint: spot => {
			const from = shellAt(spot.u, 1)
			const deep = 4.4 * Math.sin(spot.v * Math.PI * 0.5) * Math.sin(spot.u * Math.PI)
			const at = Tuple.make(from[0] * (1 - spot.v), from[1], from[2] - deep)
			return {at: head(side, at), out: outward(at), uv: [1790 + spot.u * 244, 648 + spot.v * 30]}
		},
		rows: Array.range(0, 3)
	})
	clay.sheet({
		bone: BONE.hood,
		columns: Array.range(0, 20),
		kind: KIND.shadow,
		paint: spot => {
			const at = rimAt(spot.u, spot.v)
			return {at: head(side, at), out: outward(at), uv: DARK}
		},
		rows: Array.range(0, 1)
	})
	clay.sheet({
		bone: BONE.hood,
		columns: Array.range(0, 20),
		kind: KIND.shadow,
		paint: spot => {
			const rim = rimAt(spot.u, 1)
			const deep = Tuple.make(0, 80 + (rim[1] - 80) * 0.89, 884 + 10 * Math.cos(Math.PI * spot.u))
			const bow = Math.sin(Math.PI * spot.u)
			return {
				at: head(side, between(rim, deep, spot.v)),
				out: [side * -0.74, 0, 1],
				uv: [
					218.4 + side * (29 + 5 * bow) * bow * (1 - 0.3 * spot.v),
					94 + 17 * spot.v + 9 * Math.cos(spot.u * Math.PI)
				]
			}
		},
		rows: Array.range(0, 2)
	})
	// A warm thread just above the brow.
	clay.sheet({
		bone: BONE.hood,
		columns: Array.range(0, 12),
		kind: KIND.cloth,
		paint: spot => {
			const at = shellAt(spot.u * 0.36, 0.002 + spot.v * 0.033 * (1 - spot.u * spot.u))
			const out = outward(at)
			return {
				at: add(head(side, at), direction(out), 1.28),
				out,
				uv: [218 + side * 16.5 * spot.u, 40.5 + 8.8 * spot.u - 1.6 * spot.v]
			}
		},
		rows: Array.range(0, 1)
	})
}

// Brow or cheek: the ridge, its bevel, the wrap around the face and the return at the temple.
function buildPlate(clay: Clay, side: Side, plate: {readonly isBrow: boolean; readonly rows: readonly Rim[]}) {
	const [top, tall] = plate.isBrow ? [940, 98] : [1064, 345]
	clay.sheet({
		bone: BONE.hood,
		columns: Array.range(0, 5),
		hard: 0.54,
		kind: KIND.stone,
		paint: spot => {
			const at = along(spot.row, spot.u)
			return {
				at: head(side, at),
				out: [side * spot.u * 1.6, (88 - at[1]) * 0.004, 1.22 - 1.5 * spot.u],
				uv: [1871 + spot.u * 157, top + spot.v * tall]
			}
		},
		pen: 1.8,
		rows: plate.rows
	})
	const arc = plate.isBrow ? LID : LASH
	const down = plate.isBrow ? 1 : -1
	clay.sheet({
		bone: BONE.hood,
		columns: arc,
		kind: KIND.black,
		paint: spot => ({
			at: head(side, [
				spot.column[0] * (1 - 0.09 * spot.v),
				spot.column[1] + down * 0.9 * spot.v,
				spot.column[2] - 6 * spot.v
			]),
			out: [0, -down, 0],
			uv: DARK
		}),
		rows: Array.range(0, 1)
	})
}

// Inside the slit, from brow to cheek and so much further back.
function socketAt(share: number, down: number, back: number) {
	const at = between(along(LID, share), along(LASH, share), down)
	return [at[0] - back * share * 0.42, at[1], at[2] - back] satisfies Vec3
}

function buildEye(clay: Clay, side: Side) {
	clay.sheet({
		bone: BONE.hood,
		columns: Array.range(0, 10),
		kind: KIND.black,
		paint: spot => ({at: head(side, socketAt(spot.u, spot.v, 4)), out: [side * spot.u, 0, 1 - spot.u], uv: DARK}),
		rows: Array.range(0, 2)
	})
	clay.sheet({
		bone: BONE.hood,
		columns: Array.range(0, 1),
		kind: KIND.shadow,
		paint: spot => ({
			at: head(side, [spot.u * spot.row.wide, spot.row.at[1], spot.row.at[2] + 0.77 - 1.6 * spot.u]),
			out: [side, 0, 0.5],
			uv: DARK
		}),
		rows: RIDGE
	})
	clay.sheet({
		bone: BONE.hood,
		columns: Array.range(0, 4),
		kind: KIND.shadow,
		paint: spot => {
			const rim = shellAt(spot.u * 0.195, 0)
			const from = Tuple.make(rim[0] * 0.91, Number.increment(rim[1]), rim[2] - 5)
			return {at: head(side, between(from, along(BROW, spot.u), spot.v)), out: [side * spot.u, 0, 1], uv: DARK}
		},
		rows: Array.range(0, 1)
	})
	// The slit ends at the nose and at the temple.
	for (const end of [
		{deep: 3.98, from: 0, long: 0.139},
		{deep: 1.5, from: 0.73, long: 0.27}
	]) {
		clay.sheet({
			bone: BONE.hood,
			columns: Array.range(0, 2),
			kind: KIND.black,
			paint: spot => ({
				at: head(side, socketAt(end.from + end.long * spot.u, spot.v, 0.112 + spot.u * end.deep)),
				out: [side * 0.52, 0, 1],
				uv: DARK
			}),
			rows: Array.range(0, 2)
		})
	}
	clay.sheet({
		bone: BONE.hood,
		columns: BROW,
		kind: KIND.shadow,
		paint: spot => ({at: head(side, between(spot.column, MIDDLE, spot.v)), out: [side * 0.31, 1, 0], uv: DARK}),
		rows: Array.range(0, 1)
	})
	// What glows in it, pointed at the nose and heavier outside.
	clay.sheet({
		bone: BONE.hood,
		columns: Array.range(0, 9),
		kind: KIND.shine,
		paint: spot => {
			const share = 0.147 + 0.392 * spot.u
			const high = 0.175 * Math.sin(Math.PI * spot.u) ** 0.68
			const over = Number.decrement(2 * spot.v)
			return {
				at: head(side, socketAt(share, 0.55 + 0.142 * (1 - spot.u) + over * high, 2.55 + 0.37 * Math.abs(over))),
				out: [side * share, 0.2, 1.1 - share],
				uv: [spot.u * 900, spot.v * 900]
			}
		},
		rows: Array.range(0, 2)
	})
}

export function buildHood(clay: Clay) {
	buildCloth(clay, -1)
	buildCloth(clay, 1)
	// The rounded lining both halves of the mask sit in.
	clay.form({
		bone: BONE.hood,
		kind: KIND.shadow,
		rows: [
			[198, 0, 0, -13],
			[160, 42, 54, -8],
			[120, 73, 71, -1],
			[83, 75, 71, -2],
			[52, 64, 61, -3],
			[9, 43, 47, -2],
			[-25, 27, 24, -3],
			[-32, 0, 0]
		],
		sides: 14
	})
	for (const side of Side.literals) {
		buildPlate(clay, side, {isBrow: true, rows: UPPER})
		buildPlate(clay, side, {isBrow: false, rows: LOWER})
		buildEye(clay, side)
		// The jaw rolls under and back, so the mask is closed when seen from the floor.
		clay.sheet({
			bone: BONE.hood,
			columns: Array.range(0, 5),
			kind: KIND.shadow,
			paint: spot => {
				const from = spot.row[5]
				return {
					at: head(side, between(from, [0, from[1] - 2, spot.row[0][2] - 0.9], spot.u)),
					out: [side * 0.5, -spot.v, -1],
					uv: DARK
				}
			},
			rows: LOWER
		})
		clay.sheet({
			bone: BONE.hood,
			columns: Array.range(0, 4),
			kind: KIND.shadow,
			paint: spot => {
				const from = spot.row[5]
				return {
					at: head(side, between(from, [0, from[1] + 2 - 13 * soft(spot.j, 2, 6), 900], spot.u)),
					out: [side, -0.2, 0],
					uv: DARK
				}
			},
			rows: LOWER
		})
	}
}
