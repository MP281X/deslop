// Plated legs, thin arms and the hooked hands of the reaper.
import {Array, Number, pipe} from 'effect'

import type {Uv} from './garment.ts'
import {PALE, KNUCKLE} from './reaper-shell.ts'
import type {Shell} from './reaper-shell.ts'
import {FIST, OPEN_HANDS} from './skeleton.ts'
import {plus} from './vectors.ts'

import type {Vec3} from '#rules/math.ts'

const SIDES = [-1, 1] as const
const FINGERS = [-1, 0, 1] as const
const KNEE: readonly (readonly [at: Vec3, study: Uv])[] = [
	[
		[-16, -18, 19],
		[373, 473]
	],
	[
		[15, -14, 19],
		[378, 498]
	],
	[
		[22, 4, 18],
		[377, 503]
	],
	[
		[6, 16, 19],
		[336, 520]
	],
	[
		[-21, 7, 17],
		[331, 513]
	]
]

// Wide crooked guards on knee and ankle, and one long wedge for a foot, without toes.
export function sewLeg(shell: Shell, bone: number) {
	shell.loft(
		bone,
		[
			[-7, 16, 19],
			[15, 19, 21],
			[70, 13, 16],
			[101, 12, 16]
		],
		[300, 438, 355, 473],
		{wide: 13}
	)
	shell.loft(
		Number.increment(bone),
		[
			[-7, 12, 12],
			[11, 16, 15],
			[54, 9, 10],
			[85, 8, 7],
			[106, 11, 12]
		],
		[348, 512, 373, 582],
		{wide: 9}
	)
	shell.loft(
		Number.increment(bone),
		[
			[-20, 18, 16, -3],
			[-10, 25, 24, -1],
			[14, 23, 20, 3],
			[20, 12, 13, 4]
		],
		[368, 485, 343, 512],
		{light: 1.219, sides: 6, wide: 13}
	)
	shell.loft(
		Number.increment(bone),
		[
			[82, 12, 13],
			[89, 17, 16],
			[103, 14, 15]
		],
		[379, 580, 382, 595],
		{light: 1.079, sides: 7, wide: 14}
	)
	pipe(
		KNEE,
		Array.zip([...Array.drop(KNEE, 1), ...Array.take(KNEE, 1)]),
		Array.forEach(pair => {
			shell.patch(Number.increment(bone), [pair[0][0], pair[1][0], [1, -4, 25]], [pair[0][1], pair[1][1], [355, 495]], {
				light: 1.221
			})
			shell.rod(Number.increment(bone), [pair[0][0], pair[1][0]], 2.4, {top: 0.683})
		})
	)
	shell.stroke(
		Number.increment(bone),
		[
			[-16, -12, 19],
			[-2, 5, 26]
		],
		1.77
	)
	const toe: Vec3 = [0, 58, 0]
	const heel: Vec3 = [32, 0, 0]
	const crown: Vec3 = [-4, 23, 0]
	for (const side of SIDES) {
		const l: Vec3 = [32, 0, side * 16]
		const d: Vec3 = [16, 29, side * 15]
		const q: Vec3 = [2, 27, side * 17]
		const cap: Vec3 = [7, 0, side * 13]
		shell.patch(
			bone + 2,
			[cap, l, d, q],
			[
				[382, 595],
				[376, 622],
				[403, 622],
				[400, 603]
			]
		)
		shell.patch(
			bone + 2,
			[d, toe, crown, q],
			[
				[402, 619],
				[432, 623],
				[403, 601],
				[396, 601]
			]
		)
		shell.patch(
			bone + 2,
			[cap, q, crown],
			[
				[383, 602],
				[394, 617],
				[399, 606]
			],
			{light: 0.72}
		)
		shell.patch(
			bone + 2,
			[heel, toe, d, l],
			[
				[371, 609],
				[394, 621],
				[399, 606],
				[391, 595]
			],
			{light: 0.58}
		)
		shell.patch(
			bone + 2,
			[cap, [2, -7, 0], heel, l],
			[
				[392, 601],
				[378, 588],
				[370, 620],
				[373, 615]
			],
			{light: 0.74}
		)
		shell.rod(bone + 2, [l, d], 3.8, {top: 0.87})
		shell.rod(bone + 2, [d, toe], 3.6, {top: 0.818})
		shell.rod(bone + 2, [crown, toe], 3.1, {top: 0.61})
	}
	shell.loft(
		bone + 2,
		[
			[-7, 12, 16],
			[6, 16, 19],
			[18, 10, 17]
		],
		[381, 590, 395, 617],
		{wide: 13}
	)
	shell.rod(
		Number.increment(bone),
		[
			[-18, -9, 17],
			[12, 14, 21]
		],
		2.96,
		{top: 0.28}
	)
}

export function sewArm(shell: Shell, bone: number, side: number) {
	shell.loft(
		bone + 3,
		[
			[-14, 14, 15],
			[19, 19, 18],
			[49, 12, 12],
			[95, 9, 10],
			[108, 13, 13]
		],
		[326, 323, 353, 363],
		{sides: 6, wide: 8}
	)
	const corner: Vec3 = [-side * 31, 34, 12]
	const edge: Vec3 = [side * 29, 28, 8]
	const crest: Vec3 = [0, -14, 22]
	const cusp: Vec3 = [side * 16, 6, 36]
	const bend: Vec3 = [side * 2, 8, -25]
	shell.patch(
		bone + 3,
		[corner, crest, cusp, edge],
		[
			[304, 327],
			[314, 296],
			[332, 302],
			[351, 312]
		],
		{light: 1.155}
	)
	shell.patch(
		bone + 3,
		[edge, cusp, crest],
		[
			[351, 312],
			[333, 306],
			[314, 296]
		],
		{light: 1.11}
	)
	for (const ends of [
		[corner, crest],
		[crest, edge],
		[corner, cusp],
		[edge, cusp]
	] as const) {
		shell.rod(bone + 3, ends, 3.2, {top: 0.73})
	}
	shell.patch(
		bone + 3,
		[crest, bend, corner],
		[
			[314, 296],
			[327, 304],
			[304, 327]
		]
	)
	shell.patch(
		bone + 3,
		[crest, edge, bend],
		[
			[314, 296],
			[351, 312],
			[326, 323]
		]
	)
	shell.patch(
		bone + 3,
		[corner, bend, edge],
		[
			[307, 327],
			[325, 313],
			[351, 312]
		],
		{light: 0.64}
	)
	shell.loft(
		bone + 4,
		[
			[-12, 14, 14],
			[0, 19, 18],
			[19, 14, 15],
			[52, 10, 12],
			[91, 14, 14]
		],
		[357, 362, 396, 381],
		{wide: 12}
	)
	shell.loft(
		bone + 4,
		[
			[68, 14, 15],
			[76, 18, 18],
			[91, 15, 16]
		],
		[385, 373, 396, 392],
		{wide: 13}
	)
}

// The fingers are hooked wedges when open; round the haft they are folded in.
export function sewHand(shell: Shell) {
	for (const hand of OPEN_HANDS) {
		shell.loft(
			hand,
			[
				[-10, 9, 12],
				[3, 12, 11],
				[21, 11, 9]
			],
			[397, 392, 413, 401],
			{wide: 8}
		)
		for (const i of FINGERS) {
			const a: Vec3 = [i * 6, 4, 0]
			const b: Vec3 = [i * 27 + 2, 11, 5 + i * 4]
			const c: Vec3 = [i * 32, 27, 6]
			const d: Vec3 = [i * 24 - 8, 43, 9]
			shell.rod(hand, [a, b], 10, {tile: PALE, top: 0.87})
			shell.rod(hand, [b, c], 8, {tile: PALE, top: 0.88})
			shell.rod(hand, [c, d], 7, {tile: PALE, top: 0.107})
			shell.rod(hand, [plus(b, [0, 0, 4.2]), plus(c, [0, 0, 4.5])], 3.83, {tile: KNUCKLE, top: 0.41})
			shell.rod(hand, [plus(a, [0, 0, 5]), plus(b, [0, 0, 4.6])], 4.03, {tile: KNUCKLE, top: 0.64})
		}
	}
	shell.loft(
		FIST,
		[
			[-18, 9, 12],
			[-12, 17, 17],
			[11, 17, 16],
			[18, 11, 14]
		],
		[87, 308, 90, 272],
		{wide: 17}
	)
	for (const i of FINGERS) {
		shell.loft(
			FIST,
			[
				[i * 10 - 4, 17, 9, 1, 7],
				[i * 10 + 4, 17, 10, 1, 7]
			],
			[80, 286 + i * 11, 94, 283 + i * 11],
			{sides: 5, wide: 3}
		)
	}
}
