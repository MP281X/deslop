// The reaper: a cracked triangle for a head, torn hide, plates on every limb, and a sickle.
import {Array, Struct, pipe} from 'effect'

import type {Uv} from './garment.ts'
import {sewBlade, sewChips} from './reaper-blade.ts'
import {sewArm, sewHand, sewLeg} from './reaper-limbs.ts'
import {SLIT, Shell} from './reaper-shell.ts'
import {BACK, COLLAR, HALVES, HEAD, HEM, KNOT, PELVIS} from './skeleton.ts'
import {mix, plus} from './vectors.ts'

import type {Vec3} from '#rules/math.ts'

const SIDES = [-1, 1] as const
// Where the band under his chin runs, and which part of the study it wears.
const BAND: readonly (readonly [at: Vec3, study: Uv])[] = [
	[
		[0, 0, 2],
		[174, 284]
	],
	[
		[27, -2, 7],
		[188, 280]
	],
	[
		[61, -1, 12],
		[206, 283]
	],
	[
		[91, 3, 7],
		[226, 291]
	],
	[
		[101, 10, 1],
		[252, 310]
	],
	[
		[94, 11, 2],
		[252, 319]
	],
	[
		[88, 23, 4],
		[246, 325]
	],
	[
		[76, 19, 10],
		[225, 317]
	],
	[
		[61, 22, 17],
		[212, 312]
	],
	[
		[36, 30, 21],
		[201, 308]
	],
	[
		[14, 20, 10],
		[185, 297]
	]
]
const FRONT: Hide = {
	bone: HEM,
	cuts: [
		[199, 397],
		[245, 432],
		[293, 397],
		[276, 449],
		[246, 538],
		[221, 458]
	],
	fold: [249, 466],
	wide: 40
}
const REAR: Hide = {
	bone: BACK,
	cuts: [
		[173, 284],
		[251, 344],
		[323, 281],
		[289, 360],
		[250, 402],
		[203, 353]
	],
	fold: [250, 375],
	wide: 43
}

type Hide = {
	readonly bone: number
	readonly cuts: readonly [left: Uv, neck: Uv, right: Uv, low: Uv, tip: Uv, far: Uv]
	readonly fold: Uv
	readonly wide: number
}

// A pyramid with four sides, and a smaller blunt end at the neck.
function sewMask(shell: Shell) {
	const corners: readonly (readonly [at: Vec3, study: Uv])[] = [
		[
			[0, 0, 0],
			[184, 228]
		],
		[
			[100, 0, 0],
			[313, 228]
		],
		[
			[50, -100, 0],
			[250, 334]
		]
	]
	const crown: Vec3 = [50, -50, 36]
	const peak: Uv = [251, 285]
	const plates = Array.map(corners, corner => ({
		at: corner[0],
		back: plus(mix(corner[0], [50, -33, 0], 0.37), [0, 0, -34]),
		deep: [
			corner[1][0] + (peak[0] - corner[1][0]) * 0.746,
			corner[1][1] + (peak[1] - corner[1][1]) * 0.746
		] satisfies Uv,
		study: corner[1]
	}))
	pipe(
		plates,
		Array.zip([...Array.drop(plates, 1), ...Array.take(plates, 1)]),
		Array.forEach(pair => {
			shell.patch(HEAD, [pair[0].at, pair[1].at, crown], [pair[0].study, pair[1].study, peak])
			shell.patch(
				HEAD,
				[pair[0].at, pair[0].back, pair[1].back, pair[1].at],
				[pair[0].study, pair[0].deep, pair[1].deep, pair[1].study],
				{light: 0.769}
			)
			shell.rod(HEAD, [pair[0].at, pair[1].at], 1.8, {top: 0.72})
		})
	)
	shell.patch(
		HEAD,
		Array.reverse(Array.map(plates, Struct.get('back'))),
		Array.map(corners, corner => corner[1]),
		{light: 0.57}
	)
	shell.patch(
		HEAD,
		[
			[49, -49, 36.3],
			[51.8, -49, 36.3],
			[50, -81, 14.2]
		],
		[
			[252, 293],
			[253, 295],
			[249, 320]
		],
		{tile: SLIT}
	)
	// Narrow cuts, the two sides of the ember in the hollow of the face.
	for (const side of SIDES) {
		shell.patch(
			HEAD,
			[crown, [50 + side * 21, -29, 21.5], [50 + side * 2, -52, 35.9]],
			[
				[250, 287],
				[263, 265],
				[251, 295]
			],
			{tile: SLIT}
		)
	}
}

// Strips of torn leather over the dark narrow waist, in front and behind.
function sewHide(shell: Shell, hide: Hide) {
	const [left, neck, right, low, tip, far] = hide.cuts
	const a: Vec3 = [-hide.wide, -13, 15]
	const b: Vec3 = [0, 22, 42]
	const c: Vec3 = [hide.wide, -15, 14]
	const d: Vec3 = [hide.wide * 0.53, 34, 37]
	const e: Vec3 = [-hide.wide * 0.57, 31, 36]
	const end: Vec3 = [0, 100, 6]
	const fold: Vec3 = [0, 49, 49]
	const under: Vec3 = [0, -15, -28]
	shell.patch(hide.bone, [a, c, b], [left, right, neck])
	shell.patch(hide.bone, [a, b, fold, e], [left, neck, hide.fold, far])
	shell.patch(hide.bone, [c, d, fold, b], [right, low, hide.fold, neck])
	shell.patch(hide.bone, [d, end, fold], [low, tip, hide.fold])
	shell.patch(hide.bone, [e, fold, end], [far, hide.fold, tip])
	shell.patch(hide.bone, [under, a, e, end], [[175, 288], left, far, tip], {light: 0.73})
	shell.patch(hide.bone, [under, end, d, c], [[319, 281], tip, low, right], {light: 0.75})
	shell.stroke(
		hide.bone,
		[
			[1, 52, 32],
			[1, 91, 11]
		],
		1.21
	)
}

// `scarf` is the cloth of the band, which one world paints in a colour of its own.
export function sewReaper(options: {readonly scarf: number}) {
	const shell = new Shell()
	sewMask(shell)
	shell.loft(
		PELVIS,
		[
			[-9, 24, 23],
			[16, 23, 17],
			[53, 25, 27],
			[84, 53, 32],
			[109, 38, 19]
		],
		[252, 395, 247, 343],
		{light: 0.674, sides: 8, wide: 18}
	)
	sewHide(shell, REAR)
	sewHide(shell, FRONT)
	// The band wraps the high shoulder and breaks into one point. Its bone is a sheared frame of three sewn anchors.
	pipe(
		BAND,
		Array.zip([...Array.drop(BAND, 1), ...Array.take(BAND, 1)]),
		Array.forEach(pair => {
			shell.patch(COLLAR, [pair[0][0], pair[1][0], [56, 6, 19]], [pair[0][1], pair[1][1], [216, 294]], {
				light: 1.087,
				tile: options.scarf
			})
			shell.rod(COLLAR, [pair[0][0], pair[1][0]], 2.92, {top: 0.93})
		})
	)
	shell.patch(
		COLLAR,
		[
			[61, 22, 17],
			[36, 30, 21],
			[0, 99, -2]
		],
		[
			[281, 324],
			[241, 349],
			[250, 392]
		],
		{light: 1.17, tile: options.scarf}
	)
	shell.patch(
		COLLAR,
		[
			[36, 30, 21],
			[14, 20, 10],
			[0, 99, -2]
		],
		[
			[248, 349],
			[209, 312],
			[250, 392]
		],
		{light: 0.93, tile: options.scarf}
	)
	shell.patch(
		COLLAR,
		[
			[8, 5, 0],
			[55, -4, 2],
			[91, 2, 3],
			[56, 22, 17]
		],
		[
			[176, 288],
			[195, 280],
			[213, 286],
			[228, 319]
		],
		{light: 1.21}
	)
	shell.stroke(
		COLLAR,
		[
			[26, 1, 15],
			[67, 7, 20]
		],
		1.61
	)
	shell.stroke(
		COLLAR,
		[
			[46, 29, 18],
			[8, 78, 7]
		],
		2.133
	)
	shell.stroke(
		COLLAR,
		[
			[1, 93, 0],
			[14, 20, 11]
		],
		1.61
	)
	for (const side of SIDES) {
		const a: Vec3 = [side * 16, -4, -7]
		const b: Vec3 = [side * 12 + 15, 29, 9]
		const c: Vec3 = [side * 14 - 19, 41, 12]
		const d: Vec3 = [side * 14, side < 0 ? 61 : 97, -3]
		shell.patch(
			KNOT,
			[a, b, d, c],
			[
				[209, 404],
				[238, 437],
				[246, 531],
				[221, 458]
			],
			{light: 0.877}
		)
		shell.patch(
			KNOT,
			[a, d, [0, 19, -28]],
			[
				[280, 401],
				[245, 538],
				[252, 470]
			],
			{light: 0.736}
		)
		shell.stroke(KNOT, [c, d], 1.33)
	}
	for (const half of HALVES) {
		sewLeg(shell, half.limbs)
		sewArm(shell, half.limbs, -half.side)
	}
	sewHand(shell)
	sewBlade(shell)
	sewChips(shell)
	return shell.garment.finish()
}
