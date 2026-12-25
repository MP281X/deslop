// Swappable hero figure (masked hero): one skinned mesh, one draw call, cast cape, CC0 motion.
// Replacing the hero means replacing this file and figures/hero.bin.
import {Array, MutableRef, Number, Option, Predicate, Schema, String, Tuple, pipe} from 'effect'

import {CAPE_COLS, CAPE_HALF, CAPE_PLATES, CAPE_ROWS, Cape} from './cape.ts'
import {
	CORE_BONES,
	DEPTH_FS,
	SAMPLE_WIDTH,
	arcQuat,
	at,
	basisQuat,
	buildCoreRest,
	createRgba32fTexture,
	drawSkinnedColor,
	drawSkinnedShadow,
	eulerQuat,
	evalSteps,
	evalSteps3,
	evalStepsN,
	fillFloat64,
	forRange,
	mulq,
	nonZero,
	normalizeQuatAt,
	rotVec,
	sampleClip,
	turnVec,
	uploadRgba32fTexture
} from './figures.ts'
import type {SkinnedMeshGpu, Step3Key, StepKey, StepNKey} from './figures.ts'
import {CLIPS} from './motion.ts'

import {FIELD_GLSL, PEN_GLSL} from '#looks/shaders.ts'
import type {LookAssets} from '#looks/shaders.ts'
import type {Mat4, Program, Stage} from '#looks/stage.ts'
import {clamp, lerp} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const FLAT: readonly [number, number, number] = [0, 0, 1]
const CUT_CAPE_FLARE: readonly StepKey[] = [
	[0, 0],
	[0.8, 0.15],
	[1.05, 1, 'i'],
	[1.45, 0.8],
	[2, 0.1]
]
const CUT_CAPE_OPEN: readonly StepKey[] = [
	[0, 0.7],
	[0.5, 1],
	[2, 1]
]
const IDLE_TOOL: readonly StepNKey[] = [
	[0, -0.37, 0.76, 0.1, -0.74, -0.46, 0.48, -0.1, -1, 0.1],
	[2, -0.37, 0.76, 0.1, -0.74, -0.46, 0.48, -0.1, -1, 0.1]
]
const RUN_TOOL: readonly StepNKey[] = [
	[0, -0.37, 0.77, 0, -0.62, -0.14, -0.77, -0.25, -1, 0],
	[2, -0.37, 0.77, 0, -0.62, -0.14, -0.77, -0.25, -1, 0]
]
const CUT_TOOL_AT: readonly StepKey[] = [
	[0, 0],
	[1.3, 0],
	[1.75, 1],
	[2, 1]
]
const CUT_LEFT: readonly StepNKey[] = [
	[0, 0.3, 0.76, 0.16],
	[2, 0.3, 0.76, 0.16]
]

const H = Math.SQRT1_2

export const HERO_PARENT: readonly number[] = [
	-1, 0, 1, 2, 3, 2, 5, 6, 7, 2, 9, 10, 11, 0, 13, 14, 15, 0, 17, 18, 19, 8, 21, 12
]

export const HB = {
	armL: 6,
	armR: 10,
	chest: 2,
	clavL: 5,
	clavR: 9,
	fing1: 21,
	fing2: 22,
	footL: 15,
	footR: 19,
	foreL: 7,
	foreR: 11,
	handL: 8,
	handR: 12,
	head: 4,
	hips: 0,
	neck: 3,
	shinL: 14,
	shinR: 18,
	spine: 1,
	thighL: 13,
	thighR: 17,
	toeL: 16,
	toeR: 20,
	tool: 23
} as const

function buildHeroRest() {
	const core = buildCoreRest({
		ankle: 0.095,
		ankleZ: -0.02,
		chest: [0, 1.02, -0.005],
		fore: 0.235,
		hand: 1.2,
		head: [0, 1.31, -0.005],
		hipX: 0.082,
		hipY: 0.77,
		hips: [0, 0.8, 0],
		kneeY: 0.435,
		neck: [0, 1.245, -0.02],
		spine: [0, 0.9, 0],
		sw: 0.162,
		sy: 1.195,
		sz: -0.02,
		toe: 0.145,
		up: 0.245
	})
	const handR = core[HB.handR] ?? [0, 0, 0]
	const u = 0.095 * 1.2
	const v = -0.019 * 1.2
	return [...core, [handR[0] - u * H - v * H, handR[1] - u * H + v * H, handR[2]]]
}

export const HERO_K = {hand: 1.2, height: 1.68, leg: 0.665, rest: buildHeroRest(), sole: 0.095} as const

// Distinct mask signs & loud cape lining colours for up to 8 friends.
export const HERO_PALETTE: readonly {readonly loud: Vec3; readonly sign: number}[] = [
	{loud: [1, 0.27, 0.07], sign: 0},
	{loud: [1, 0.74, 0.06], sign: 1},
	{loud: [0.05, 0.78, 0.66], sign: 2},
	{loud: [0.98, 0.2, 0.52], sign: 3},
	{loud: [0.16, 0.42, 1], sign: 0},
	{loud: [0.55, 0.86, 0.1], sign: 1},
	{loud: [0.62, 0.3, 0.98], sign: 2},
	{loud: [0.96, 0.95, 0.9], sign: 3}
]

export type CapeOptions = {
	readonly drag?: number
	readonly fall?: number
	readonly flare?: number | readonly StepKey[]
	readonly hold?: number | readonly StepKey[]
	readonly left?: number
	readonly loose?: number
	readonly open?: number | readonly StepKey[]
	readonly quick?: number
	readonly right?: number
	readonly trail?: number | readonly StepKey[]
}

export type HeroMoveOptions = {
	readonly air?: boolean
	readonly at?: number
	readonly bend?: readonly (readonly [number, ...Step3Key[]])[]
	readonly breath?: number
	readonly cape?: CapeOptions
	readonly clip?: string
	readonly curl?: number
	readonly drop?: number | readonly StepKey[]
	readonly end?: number
	readonly ex?: number
	readonly free?: boolean
	readonly front?: boolean
	readonly gait?: readonly (readonly [number, string, number, number])[]
	readonly in?: number
	readonly left?: readonly StepNKey[]
	readonly leftAt?: number
	readonly loop?: boolean
	readonly map?: readonly StepKey[]
	readonly mirror?: boolean
	readonly rate?: number
	readonly spin?: readonly StepKey[]
	readonly start?: number
	readonly stick?: boolean
	readonly tool?: readonly StepNKey[]
	readonly toolAt?: readonly StepKey[]
	readonly twist?: readonly StepKey[]
	readonly two?: number
	readonly twoAt?: readonly StepKey[]
}

export type HeroPlayOptions = {
	readonly at?: number
	readonly blend?: number
	readonly dt?: number
	readonly end?: number
	readonly lean?: number | readonly [number, number]
	readonly look?: number | readonly [number, number]
	readonly speed?: number
}

const CUT_CAPE_DEF: CapeOptions = {flare: CUT_CAPE_FLARE, hold: 90, open: CUT_CAPE_OPEN, quick: 22}

export const HERO_MOVES = {
	air: {
		air: true,
		at: 0.14,
		clip: 'v:Sword_Regular_C',
		end: 0.42,
		ex: 1.35,
		in: 0.06,
		map: [
			[0, 0.2],
			[0.6, 0.42],
			[1, 0.6, 'i'],
			[1.4, 0.74],
			[2, 0.86, 'o']
		]
	},
	bounce: {
		air: true,
		at: 0.12,
		clip: 'u:Jump_Start',
		drop: [
			[0, -0.16],
			[0.7, -0.22],
			[1.1, 0.05]
		],
		end: 0.66,
		in: 0.05,
		map: [
			[0, 0.02],
			[0.5, 0.04],
			[1, 0.16],
			[1.3, 0.36],
			[1.8, 0.45],
			[2, 0.7]
		],
		spin: [
			[0.9, 0],
			[1.85, -Math.PI * 2, 's']
		]
	},
	dodge: {
		bend: [
			[3, [0, 0.1, 0, 0], [0.3, 0.3, 0, 0], [0.8, 0.3, 0, 0], [1, 0, 0, 0]],
			[4, [0, 0.3, 0, 0], [0.3, 0.6, 0, 0], [0.75, 0.6, 0, 0], [1, 0, 0, 0]]
		],
		cape: {
			hold: 120,
			open: [
				[0, 0.8],
				[0.8, 1],
				[1, 0.7]
			],
			quick: 30,
			trail: [
				[0, 0.3],
				[0.25, 1, 'o'],
				[0.7, 0.8],
				[1, 0]
			]
		},
		clip: 'v:Shield_Dash',
		drop: [
			[0, 0],
			[0.2, -0.06, 'o'],
			[0.7, -0.06],
			[1, 0]
		],
		end: 0.52,
		ex: 0.35,
		in: 0.06,
		left: [
			[0, 0.36, 0.78, 0.26],
			[2, 0.32, 0.76, 0.2]
		],
		map: [
			[0, 0.06],
			[0.2, 0.2, 'o'],
			[0.7, 0.44],
			[1, 0.74, 's']
		],
		tool: [
			[0, -0.43, 0.78, 0.06, -0.66, -0.1, -0.74, -0.25, -1, 0],
			[2, -0.43, 0.78, 0.06, -0.66, -0.1, -0.74, -0.25, -1, 0]
		]
	},
	down: {
		air: true,
		clip: 'v:Hit_Knockback',
		end: 0.85,
		in: 0.05,
		map: [
			[0, 0.06],
			[0.2, 0.17],
			[0.55, 0.36],
			[1, 0.83, 'o']
		]
	},
	fall: {air: true, clip: 'v:NinjaJump_Idle_Loop', in: 0.15, loop: true},
	hurt: {
		bend: [
			[1, [0, 0.1, 0, 0], [0.18, -0.55, 0.5, 0.15], [0.45, 0.6, 0.3, 0], [0.7, 0.4, 0.1, 0], [1, 0, 0, 0]],
			[4, [0, 0, 0, 0], [0.18, 0.4, 0.3, 0.2], [1, 0, 0, 0]]
		],
		cape: {
			flare: [
				[0, 0],
				[0.25, 0.6, 'o'],
				[1, 0]
			],
			open: [
				[0, 0.4],
				[0.3, 1, 'o'],
				[1, 0]
			]
		},
		clip: 'u:Hit_Chest',
		drop: [
			[0, 0],
			[0.2, -0.1, 'o'],
			[1, 0]
		],
		end: 0.45,
		ex: 0.9,
		in: 0.04,
		left: [
			[0, 0.25, 0.73, 0.07],
			[0.3, 0.42, 0.86, 0.12, 'o'],
			[1, 0.25, 0.73, 0.07]
		],
		map: [
			[0, 0],
			[0.4, 0.08],
			[1, 0.33, 's']
		],
		tool: [
			[0, -0.37, 0.76, 0.1, -0.74, -0.46, 0.48, -0.1, -1, 0.1],
			[0.25, -0.42, 0.98, 0.22, -0.72, 0.1, 0.66, -0.1, -0.6, 0.6, 'o'],
			[1, -0.37, 0.76, 0.1, -0.74, -0.46, 0.48, -0.1, -1, 0.1]
		]
	},
	idle: {
		bend: [[4, [0, 0.08, -0.1, 0], [2, 0.08, -0.1, 0]]],
		breath: 1,
		cape: {hold: 90, open: 0, right: 0},
		clip: 'u:Idle_Loop',
		ex: 0.7,
		in: 0.22,
		left: [
			[0, 0.25, 0.73, 0.07],
			[2, 0.25, 0.73, 0.07]
		],
		loop: true,
		rate: 0.7,
		tool: IDLE_TOOL
	},
	jump: {
		air: true,
		at: 0.09,
		cape: {
			flare: [
				[0, 0],
				[1, 0.1],
				[2, 0.55]
			],
			open: [
				[0, 0.2],
				[1, 1]
			],
			trail: 0.5
		},
		clip: 'v:NinjaJump_Start',
		end: 0.62,
		in: 0.05,
		left: [
			[0, 0.36, 0.9, 0.26],
			[1, 0.44, 1.02, 0.3],
			[2, 0.42, 0.9, 0.2]
		],
		map: [
			[0, 0.02],
			[0.6, 0.05],
			[1, 0.12],
			[1.5, 0.3, 'o'],
			[2, 0.97]
		],
		tool: [
			[0, -0.43, 0.8, 0.05, -0.62, -0.14, -0.77, -0.25, -1, 0],
			[2, -0.43, 0.8, 0.05, -0.62, -0.14, -0.77, -0.25, -1, 0]
		]
	},
	l1: {
		at: 0.18,
		cape: CUT_CAPE_DEF,
		clip: 'v:Sword_Heavy_Combo',
		end: 0.52,
		ex: 0.8,
		in: 0.08,
		left: CUT_LEFT,
		map: [
			[0, 0.18],
			[0.72, 0.37, 'o'],
			[1, 0.51, 'i'],
			[1.18, 0.62],
			[2, 0.9, 'o']
		],
		tool: IDLE_TOOL,
		toolAt: CUT_TOOL_AT
	},
	l2: {
		at: 0.18,
		cape: CUT_CAPE_DEF,
		clip: 'v:Sword_Regular_B',
		end: 0.52,
		ex: 0.7,
		in: 0.08,
		left: CUT_LEFT,
		map: [
			[0, 0.02],
			[0.72, 0.155, 'o'],
			[1, 0.25, 'i'],
			[1.2, 0.36],
			[2, 0.53, 'o']
		],
		tool: IDLE_TOOL,
		toolAt: CUT_TOOL_AT
	},
	l3: {
		at: 0.34,
		cape: CUT_CAPE_DEF,
		clip: 'v:Sword_Regular_C',
		end: 0.86,
		ex: 0.8,
		in: 0.08,
		left: CUT_LEFT,
		map: [
			[0, 0.1],
			[0.62, 0.48],
			[0.84, 0.57, 'o'],
			[1, 0.735, 'i'],
			[1.25, 0.86, 'o'],
			[2, 1.3, 's']
		],
		tool: IDLE_TOOL,
		toolAt: CUT_TOOL_AT
	},
	land: {
		cape: {
			open: [
				[0, 1],
				[1, 0]
			]
		},
		clip: 'v:NinjaJump_Land',
		end: 0.55,
		ex: 0.6,
		in: 0.05,
		left: [
			[0, 0.42, 0.9, 0],
			[2, 0.3, 0.8, 0.1]
		],
		map: [
			[0, 0.12],
			[0.3, 0.33, 'o'],
			[1, 1, 's']
		],
		tool: [
			[0, -0.37, 0.77, 0, -0.62, -0.14, -0.77, -0.25, -1, 0],
			[1, -0.37, 0.76, 0.1, -0.74, -0.46, 0.48, -0.1, -1, 0.1]
		]
	},
	launch: {
		at: 0.26,
		cape: CUT_CAPE_DEF,
		clip: 'v:Sword_Regular_A',
		drop: [
			[0, 0],
			[0.8, -0.12, 'o'],
			[1.1, 0.1, 'o'],
			[2, 0]
		],
		end: 0.72,
		ex: 1.35,
		in: 0.08,
		map: [
			[0, 0.02],
			[0.78, 0.195, 'o'],
			[1, 0.275, 'i'],
			[1.25, 0.34],
			[2, 0.43, 'o']
		],
		twoAt: [
			[0, 0.5],
			[0.5, 1],
			[1.2, 1],
			[1.7, 0]
		]
	},
	parry: {
		at: 0.1,
		clip: 'v:Sword_Block',
		drop: [
			[0, 0],
			[1.1, -0.14, 'o'],
			[1.6, -0.05],
			[2, 0]
		],
		end: 0.5,
		front: true,
		in: 0.05,
		left: [
			[0, 0.32, 0.76, 0.2],
			[1.3, 0.5, 0.72, 0.52],
			[1.75, 0.56, 0.86, 0.42],
			[2, 0.44, 0.8, 0.3]
		],
		leftAt: -0.13,
		map: [
			[0, 0],
			[1, 0.25],
			[2, 0.6]
		],
		tool: [
			[0, -0.3, 0.78, 0.3, 0.3, -0.1, 0.9, 0, -1, 0],
			[1, -0.17, 0.86, 0.52, 0.95, 0.26, 0.12, 0.1, -0.35, 0.93, 'o'],
			[1.12, -0.2, 0.8, 0.42, 0.95, 0.3, 0.04, 0.1, -0.35, 0.93, 'o'],
			[1.5, -0.18, 0.88, 0.5, 0.88, 0.42, 0.22, 0.1, -0.4, 0.9],
			[2, -0.3, 0.8, 0.34, 0.1, 0.1, 0.95, 0, -1, 0.1]
		],
		two: 1
	},
	plunge: {
		air: true,
		at: 0.42,
		bend: [[1, [0, 0, 0, 0], [0.4, -0.35, 0, 0], [0.8, 0.45, 0, 0], [2, 0.3, 0, 0]]],
		clip: 'v:NinjaJump_Idle_Loop',
		drop: [
			[0.9, 0],
			[1.05, -0.32, 'o'],
			[1.5, -0.28],
			[2, -0.1, 's']
		],
		end: 0.86,
		in: 0.08,
		leftAt: -0.17,
		map: [
			[0, 0.2],
			[1, 0.6],
			[2, 0.8]
		],
		stick: true,
		tool: [
			[0, -0.1, 1.65, 0.1, 0, 0.9, -0.5, 0, 0.5, 0.9],
			[0.35, -0.04, 1.62, 0.12, 0, 0.2, -1, 0, 1, 0.2],
			[0.75, -0.04, 1.02, 0.4, 0, -1, 0.12, 0, 0.12, 1, 'o'],
			[1, -0.04, 0.8, 0.42, 0, -1, 0.1, 0, 0.1, 1],
			[2, -0.04, 1, 0.42, 0, -1, 0.2, 0, 0.2, 1]
		],
		two: 1
	},
	pull: {
		at: 0.4,
		bend: [
			[1, [0, 0, 0, 0], [0.7, 0.55, 0.3, 0], [1, 0.6, 0.35, 0], [1.35, -0.3, -0.35, 0], [2, 0, 0, 0]],
			[6, [0, 0, 0, 0], [0.7, -0.7, 0, 0.1], [1, -0.7, 0, 0.1], [1.4, -1.1, 0, 0], [2, 0, 0, 0]]
		],
		clip: 'k:PickUp',
		curl: 0.75,
		drop: [
			[0, 0],
			[0.8, -0.3, 'o'],
			[1, -0.32],
			[1.4, 0.02, 'o'],
			[2, 0]
		],
		end: 1,
		ex: 1.2,
		in: 0.12,
		left: [
			[0, 0.32, 0.62, 0.2],
			[0.75, 0.14, 0.16, 0.46, 'o'],
			[1, 0.14, 0.2, 0.46],
			[1.35, 0.2, 0.98, 0.42, 'o'],
			[1.6, 0.2, 0.92, 0.4],
			[2, 0.34, 0.6, 0.15]
		],
		map: [
			[0, 0.05],
			[0.8, 0.5, 'o'],
			[1, 0.55],
			[1.5, 0.95, 's'],
			[2, 1.25]
		]
	},
	rise: {
		clip: 'v:LayToIdle',
		end: 0.8,
		in: 0.1,
		map: [
			[0, 0.1],
			[0.55, 0.85, 's'],
			[1, 1.5, 's']
		]
	},
	rope: {air: true, bend: [[1, [0, 0.3, 0, 0], [2, 0.3, 0, 0]]], clip: 'v:NinjaJump_Idle_Loop', in: 0.06, loop: true},
	run: {
		bend: [
			[1, [0, 0.02, 0, 0], [2, 0.02, 0, 0]],
			[3, [0, 0.024, 0, 0], [2, 0.024, 0, 0]],
			[4, [0, 0.02, 0, 0], [2, 0.02, 0, 0]]
		],
		curl: 0.8,
		ex: 0.7,
		gait: [
			[1.7, 'u:Walk_Loop', 1.75, 0],
			[5.4, 'u:Jog_Fwd_Loop', 4.3, 0],
			[9.2, 'u:Sprint_Loop', 6.4, 0]
		],
		in: 0.12,
		tool: RUN_TOOL
	},
	stand: {
		bend: [
			[1, [0, -0.05, 0, 0], [2, -0.05, 0, 0]],
			[4, [0, -0.35, 0, 0], [2, -0.35, 0, 0]]
		],
		breath: 1,
		clip: 'u:Crouch_Idle_Loop',
		drop: 0.16,
		in: 0.14,
		leftAt: 0.86,
		loop: true,
		tool: [
			[0, -0.44, 1.62, 0.06, 1, 0, 0, ...FLAT],
			[2, -0.44, 1.62, 0.06, 1, 0, 0, ...FLAT]
		],
		two: 1
	},
	throw: {
		at: 0.46,
		bend: [
			[1, [0, 0.1, 0, 0], [0.7, 0.45, 0, 0], [1.05, -0.4, 0, 0], [2, -0.1, 0, 0]],
			[4, [0, -0.2, 0, 0], [0.7, -0.45, 0, 0], [1.1, -0.4, 0, 0], [2, -0.1, 0, 0]]
		],
		clip: 'u:Crouch_Idle_Loop',
		drop: [
			[0, 0.1],
			[0.75, -0.08, 'o'],
			[1.05, 0.42, 'i'],
			[1.3, 0.34],
			[2, 0.3]
		],
		end: 1,
		in: 0.12,
		leftAt: 0.86,
		map: [
			[0, 0],
			[2, 0.9]
		],
		tool: [
			[0, -0.42, 0.8, 0.34, 1, 0, 0.05, ...FLAT],
			[0.72, -0.42, 0.44, 0.42, 1, 0, 0.05, 0, 0, 1, 'o'],
			[0.84, -0.42, 0.42, 0.42, 1, 0, 0.05, ...FLAT],
			[1, -0.44, 1.5, 0.34, 1, 0.03, 0.05, 0, 0, 1, 'i'],
			[1.12, -0.44, 1.86, 0.18, 1, 0, 0.05, 0, 0, 1, 'o'],
			[1.5, -0.44, 1.7, 0.2, 1, 0, 0.05, ...FLAT],
			[2, -0.36, 1, 0.3, 1, 0, 0.3, ...FLAT]
		],
		two: 1
	}
} satisfies Readonly<Record<string, HeroMoveOptions>>

const HERO_SKIN_GLSL = `
layout(location=0) in vec3 position;
layout(location=1) in vec4 pw;
layout(location=2) in vec3 normal;
layout(location=3) in vec3 hn;
layout(location=4) in vec4 at;
layout(location=5) in vec4 bi;
layout(location=6) in vec4 bw;
layout(location=7) in float hull;
uniform highp sampler2D uBones,uCape;
uniform float uSize,uHide;
const float ROW=${Number.decrement(CAPE_ROWS)}.;
vec3 node(int c,int r){ return texelFetch(uCape,ivec2(c,clamp(r,0,${Number.decrement(CAPE_ROWS)})),0).xyz; }
void fold(int c,float v,out vec3 p,out vec3 dv_){
  float x=clamp(v,0.,1.)*ROW,i=min(floor(x),ROW-1.),t=x-i;
  int k=int(i);
  vec3 b=node(c,k),e=node(c,k+1);
  vec3 a=k>0?node(c,k-1):2.*b-e;
  vec3 f=k<${CAPE_ROWS - 2}?node(c,k+2):2.*e-b;
  p=.5*(2.*b+(e-a)*t+(2.*a-5.*b+4.*e-f)*t*t+(3.*b-a-3.*e+f)*t*t*t);
  dv_=.5*((e-a)+2.*(2.*a-5.*b+4.*e-f)*t+3.*(3.*b-a-3.*e+f)*t*t);
}
vec3 plate(int k,float v){
  vec3 a,b,da,db;
  fold(k*2,v,a,da); fold(k*2+2,v,b,db);
  vec3 n=cross(da+db,b-a);
  return n/max(length(n),1e-6);
}
void skin(out vec3 P,out vec3 N,out vec3 S){
  if(pw.w>.5){
    float u=position.x*${CAPE_PLATES}.,v=position.y,sd=sign(position.z);
    int k=int(bi.x+.5),rim=int(bi.y+.5);
    float c=u*2.,i=min(floor(c+1e-3),${CAPE_COLS - 2}.);
    vec3 a,b,da,db;
    fold(int(i),v,a,da); fold(int(i)+1,v,b,db);
    float f=c-i;
    P=mix(a,b,f);
    vec3 n=plate(k,v),m=n;
    float fu=u-float(k);
    if(fu<.01&&k>0) m=n+plate(k-1,v);
    else if(fu>.99&&k<${Number.decrement(CAPE_PLATES)}) m=n+plate(k+1,v);
    m=normalize(m); m/=max(dot(m,n),.55);
    P+=m*sd*${CAPE_HALF};
    N=n*sd;
    vec3 dv=normalize(mix(da,db,f)),du=normalize(b-a);
    if(rim==1) N=dv; if(rim==2) N=-dv; if(rim==3) N=-du; if(rim==4) N=du;
    S=m*sd;
    if(v>.995) S+=dv; if(u<.01) S-=du; if(u>${CAPE_PLATES}.-.01) S+=du;
    S=normalize(S);
    return;
  }
  vec4 p=vec4(position*uSize,1.);
  P=vec3(0.); N=vec3(0.); S=vec3(0.);
  for(int i=0;i<4;i++){
    float w=bw[i];
    if(w<=0.) continue;
    int b=int(bi[i]+.5);
    vec4 r0=texelFetch(uBones,ivec2(b*3,0),0);
    vec4 r1=texelFetch(uBones,ivec2(b*3+1,0),0);
    vec4 r2=texelFetch(uBones,ivec2(b*3+2,0),0);
    P+=w*vec3(dot(r0,p),dot(r1,p),dot(r2,p));
    N+=w*vec3(dot(r0.xyz,normal),dot(r1.xyz,normal),dot(r2.xyz,normal));
    S+=w*vec3(dot(r0.xyz,hn),dot(r1.xyz,hn),dot(r2.xyz,hn));
  }
  N=normalize(N); S=normalize(S);
}
`

const HERO_VS = `#version 300 es
precision highp float;
${HERO_SKIN_GLSL}
uniform sampler2D uNoise;
uniform mat4 uViewProj,uProj;
uniform vec3 uCamPos;
uniform vec2 uRes;
uniform float uDpr;
out vec3 vN,vW,vR,vQ,vE;
out vec4 vA;
out float vH;
void main(){
  if(uHide>.5&&pw.w<.5&&bi.x>22.5&&bi.x<23.5&&bw.x>.5){ gl_Position=vec4(2.,2.,2.,1.); return; }
  vec3 P,N,S;
  skin(P,N,S);
  vW=P; vN=N;
  bool cape=pw.w>.5;
  vR=cape?vec3(position.x*${CAPE_PLATES}.,position.y,position.z):position*uSize;
  vQ=cape?vec3(bi.xy,0.):normal;
  vA=at; vH=hull;
  vE=vec3(0.);
  if(!cape){
    int b=int(bi.x+.5);
    mat3 M=mat3(
      texelFetch(uBones,ivec2(b*3,0),0).xyz,
      texelFetch(uBones,ivec2(b*3+1,0),0).xyz,
      texelFetch(uBones,ivec2(b*3+2,0),0).xyz
    );
    vE=M*(uCamPos-P);
  }
  vec4 p=uViewProj*vec4(P,1.);
  if(hull>.5){
    vec4 q=uViewProj*vec4(P+S*.02,1.);
    vec2 t=(q.xy/q.w-p.xy/p.w)*uRes;
    float l=length(t);
    t=l>1e-5?t/l:vec2(0.);
    float px=uProj[1][1]*uRes.y*.5/uDpr/max(p.w,.05);
    float s=texture(uNoise,vec2(vR.x*7.+vR.z*5.,vR.y*6.)/64.).r;
    float k=at.x*255.;
    float w=clamp((k<2.5||(k>12.5&&k<13.5)?.0095:.0065)*px,.8,4.6)*(.45+.95*s);
    p.xy+=t*w*uDpr*2./uRes*p.w*.8;
    p.z+=.0004*p.w;
  }
  gl_Position=p;
}`

const HERO_FS = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
#define WHOLE 1
in vec3 vN,vW,vR,vQ,vE;
in vec4 vA;
in float vH;
uniform sampler2D uNoise;
uniform sampler2DShadow uNear,uFig;
uniform mat4 uNearM,uFigM;
uniform vec3 uSun,uCamPos,uLoud;
uniform vec2 uRes;
uniform float uDpr,uLit,uInkMode;
uniform int uSign;
out vec4 o;
${PEN_GLSL}
${FIELD_GLSL}
float sheet(sampler2DShadow m,vec3 q,float b){ return all(lessThan(abs(q-.5),vec3(.5)))?texture(m,vec3(q.xy,q.z-b)):1.; }
float sunAt(vec3 w){ return sheet(uNear,(uNearM*vec4(w,1.)).xyz*.5+.5,.0018)*sheet(uFig,(uFigM*vec4(w,1.)).xyz*.5+.5,.0012); }
vec3 three(vec3 a,vec3 b,vec3 c,float v,float w){ return mix(mix(c,b,smoothstep(.30-w,.30+w,v)),a,smoothstep(.62-w,.62+w,v)); }
float box2(vec2 p,vec2 b){ vec2 q2=abs(p)-b; return length(max(q2,0.))+min(max(q2.x,q2.y),0.); }
float sgn(vec2 p){
  if(uSign==0){ float a=max(length(p-vec2(-.036,.004))-.050,dot(p-vec2(-.036,.034),normalize(vec2(.34,1.)))); return min(a,box2(p-vec2(.054,-.022),vec2(.0095,.092))); }
  if(uSign==1){ vec2 q=p-vec2(0.,-.020); q.x=abs(q.x); return max(dot(q-vec2(0.,-.102),normalize(vec2(1.,-.60))),q.y-.056); }
  if(uSign==2){ vec2 q=p-vec2(0.,-.004); float a=box2(q-vec2(-.046,.034),vec2(.060,.0135)),b=box2(q-vec2(.046,-.034),vec2(.060,.0135)); return min(min(a,b),box2(q,vec2(.0145,.0475))); }
  float a=box2(p-vec2(-.044,.012),vec2(.0165,.060)),b=box2(p-vec2(.044,-.026),vec2(.0165,.098)); return min(a,b);
}
void main(){
  float g=uInkMode>.5?-9.:uInkMode<-.5?9.:ours(vW);
  bool paint=g>0.;
  float kind=floor(vA.x*255.+.5),occ=vA.y,seed=vA.z*17.;
  bool cape=kind==1.||kind==2.;
  float mpp=max(length(fwidth(vW)),1e-5);
  if(vH>.5){ o=vec4(paint?(kind==2.?uLoud*vec3(.30,.10,.22):vec3(.055,.04,.13)):vec3(.02),1.); return; }
  if(uInkMode>.5){
    vec3 n=normalize(vN),V=normalize(uCamPos-vW);
    float fr=1.-abs(dot(n,V));
    vec3 base=uLit>.5?vec3(.82,.04,.025):vec3(.025);
    base=mix(base,vec3(.55),smoothstep(.76,.86,fr)*.6);
    o=vec4(base,1.);
    return;
  }
  vec3 n=normalize(vN),V=normalize(uCamPos-vW);
  float nl=dot(n,uSun),fr=1.-abs(dot(n,V));
  vec3 R=vR;
  bool arm=!cape&&abs(R.x)>.24&&R.y<1.13&&kind!=13.&&kind!=11.;
  float ax=arm?(abs(R.x)-R.y)*.7071:R.y;
  float ro=arm?R.z+(abs(R.x)+R.y)*.35:R.x+R.z*.8;
  vec2 along=vec2(ro,ax);
  if(cape) along=vec2(R.x*.21,R.y*1.1);
  if(kind==4.||kind==5.||kind==14.) along=vec2((R.x+R.y)*.7,R.z);
  if(kind==13.) along=vec2(R.z+R.x*.7,R.y+R.z*.2);
  float sh=sunAt(vW+n*.02);
  if(kind==1.||kind==11.||kind==13.) sh=mix(1.,sh,smoothstep(.03,.16,nl));
  vec3 c;
  float br=N4(along*vec2(60.,7.)+seed*5.).r-.5,b2=N4(along*vec2(17.,3.)+seed*3.).g-.5;
  float line=0.,hole=0.;
  if(kind==1.&&vQ.y<.5){
    float k=floor(vQ.x+.5),fu=R.x-k,at_=k+step(.5,fu),e=min(fu,1.-fu)*mix(.10,.26,R.y);
    line=smoothstep(.0035+mpp*.7,.0035-mpp*.3,e)*step(.5,at_)*step(at_,${CAPE_PLATES}.-.5)*step(.08,R.y);
    float dy=R.y-.585;
    line=max(line,smoothstep(.007/mpp*.5+.8,max(.007/mpp*.5-.4,0.),abs(dy)/max(fwidth(dy),1e-6)));
    vec2 hv=vec2(e-.052,(abs(R.y-.585)-.10)*1.05);
    hole=step(1.5,k)*step(k,5.5)*smoothstep(.0105+mpp*.6,.0105-mpp*.6,length(hv));
  }
  if(kind==7.&&R.y<1.24&&!arm&&vQ.z>.1){ float d=R.x-mix(.115,-.075,smoothstep(.74,1.24,R.y)); line=max(line,smoothstep(.003+mpp*.7,.003-mpp*.3,abs(d))); }
  if(kind==7.&&arm) line=max(line,smoothstep(.003+mpp*.7,.003-mpp*.3,abs(abs(R.x)*.7071-R.y*.7071+.605)));
  if(kind==10.){
    float ph=(arm?ax:R.y)/.034+(arm?atan(R.z+.02,(abs(R.x)+R.y)*.7071-.96):atan(R.z,abs(R.x)-.082))/6.2832;
    float d=abs(fract(ph+.5)-.5)*.034;
    line=max(line,smoothstep(.0022+mpp*.7,.0022-mpp*.3,d)*step(.10,N4(vec2(ph*3.,ax*40.)).r));
  }
  float v=(nl*.62+.34)*mix(.42,1.,sh)-occ*.34;
  if(cape) v=mix(nl*.62+.34,min(nl*.62+.34,.16),1.-sh);
  float aa=max(fwidth(v),.003);
  float cut=0.,wall=0.;
  if(kind==11.&&vQ.z>.3){
    vec2 p=R.xy-vec2(0.,1.455);
    float s=sgn(p),w=mpp*.7;
    cut=smoothstep(w,-w,s);
    vec2 q=p-vE.xy/max(vE.z,.2)*.020;
    wall=cut*smoothstep(-w,w,sgn(q));
  }
  if(paint){
    v+=br*.07+b2*(kind==13.?.05:.13);
    float w=.012+aa*.5;
    if(kind==1.||kind==13.){
      c=three(vec3(.985,.90,.765),vec3(.60,.58,.84),vec3(.235,.225,.52),v+.02,w);
      c=mix(c,c*vec3(.90,.88,.97),step(.17,b2+br*.5)*.8);
      if(kind==1.) c=mix(c,c*vec3(.80,.78,.95),smoothstep(.62,1.05,R.y+b2*.30)*.7);
    } else if(kind==2.) c=three(uLoud+vec3(.0,.03,.02),uLoud*vec3(.86,.60,.72),uLoud*vec3(.50,.26,.42)+vec3(0.,0.,.05),v+.30,w);
    else if(kind==3.) c=three(vec3(.90,.56,.34),vec3(.64,.27,.20),vec3(.25,.08,.15),v+.09,w);
    else if(kind==4.){ float st=N4(vec2((R.x+R.y)*4.+R.z*9.,3.5)).r; c=three(vec3(.93,.96,1.),vec3(.52,.66,.93),vec3(.22,.30,.66),v+.12+(st-.5)*.5,w); }
    else if(kind==5.) c=mix(vec3(.99,.97,.90),uLoud,uLit);
    else if(kind==8.) c=three(vec3(.40,.36,.62),vec3(.19,.155,.33),vec3(.075,.05,.14),v-.06,w);
    else if(kind==7.||kind==14.) c=three(vec3(.27,.31,.62),vec3(.105,.10,.25),vec3(.045,.032,.10),v-.10,w);
    else if(kind==9.) c=three(vec3(.50,.36,.56),vec3(.24,.16,.34),vec3(.09,.055,.16),v-.02,w);
    else if(kind==10.) c=three(vec3(.99,.94,.84),vec3(.70,.66,.88),vec3(.30,.27,.55),v+.06,w);
    else c=three(vec3(1.,.98,.92),vec3(.80,.78,.965),vec3(.42,.39,.70),v+.16,w);
    float rim=smoothstep(.70,.76,fr+br*.22)*step(-.25,n.y);
    if(kind==7.||kind==8.||kind==9.) c=mix(c,vec3(.36,.52,.95),rim*(1.-smoothstep(.34,.52,v))*.8);
    vec3 dk=kind==7.?vec3(.42,.46,.80):c*vec3(.36,.30,.52);
    c=mix(c,dk,max(line*.85,hole));
    if(cut>0.){ vec3 in_=mix(vec3(.05,.03,.11),uLoud,uLit*.9); c=mix(c,mix(in_,vec3(.40,.34,.62),wall),cut); }
    c=mix(vec3(.99,.95,.86),c,smoothstep(.012,.012+fwidth(g)*1.5,g));
  } else {
    if(kind==1.||kind==13.) v-=.13*smoothstep(.30,.22,v);
    v+=br*.03+b2*.06;
    float w=aa*.8,ink=0.,mid=smoothstep(.36-w,.36+w,v);
    if(kind==7.||kind==8.||kind==9.||kind==14.){
      float up=smoothstep(.46,.85,v);
      c=vec3(.028);
      ink=pen(along,6.5,up*.34,seed);
      c=mix(c,vec3(.74),ink*.9*step(kind,8.));
      if(kind==9.) c=mix(vec3(.03),vec3(.30),mid);
      if(kind==8.) c=mix(vec3(.03),vec3(.36),smoothstep(.40-w,.40+w,v));
      if(kind==7.&&line>0.){ c=mix(c,vec3(.7),line*.9); line=0.; }
      float rim=smoothstep(.80-aa,.80+aa,fr+b2*.18)*(1.-smoothstep(.3,.5,v));
      c=mix(c,vec3(.74),rim*step(occ,.3));
    } else if(kind==2.) c=mix(uLoud*.42,uLoud*.92,smoothstep(.10-w,.10+w,v+.30));
    else if(kind==5.) c=mix(vec3(.96),uLoud,uLit);
    else {
      float top=kind==11.?.96:kind==10.?.93:kind==4.?.84:kind==3.?.80:.80;
      float md=kind==11.?.62:kind==10.?.72:kind==4.?.46:kind==3.?.52:.55;
      c=vec3(mix(md,top,mid));
      if(kind==4.) c=mix(c,vec3(.95),step(.62,N4(vec2((R.x+R.y)*4.+R.z*9.,3.5)).r)*.6);
      ink=pen(along,5.,(1.-smoothstep(.16,.40,v))*(kind==11.?.42:kind==1.||kind==13.?.62:.85),seed);
      c=mix(c,vec3(.03),ink*.93);
      c=mix(vec3(.028),c,smoothstep(.12-w,.12+w,v));
    }
    c=mix(c,vec3(.02),max(line,hole));
    if(cape&&v<.12) c=mix(c,vec3(.62),max(line,hole)*.9);
    if(cut>0.) c=mix(c,mix(mix(vec3(.02),uLoud,uLit*.9),vec3(.45),wall),cut);
  }
  o=vec4(c,1.);
}`

const HERO_DEPTH_VS = `#version 300 es
precision highp float;
${HERO_SKIN_GLSL}
uniform mat4 uViewProj;
void main(){
  if(hull>.5||(uHide>.5&&pw.w<.5&&bi.x>22.5&&bi.x<23.5&&bw.x>.5)){ gl_Position=vec4(2.,2.,2.,1.); return; }
  vec3 P,N,S;
  skin(P,N,S);
  gl_Position=uViewProj*vec4(P,1.);
}`

export class HeroPrograms {
	readonly color: Program
	readonly depth: Program

	constructor(stage: Stage) {
		this.color = stage.program(HERO_VS, HERO_FS, 'heroColor')
		this.depth = stage.program(HERO_DEPTH_VS, DEPTH_FS, 'heroDepth')
	}

	dispose() {
		this.color.dispose()
		this.depth.dispose()
	}
}

function ss1(t: number) {
	const c = clamp(t)
	return c * c * (3 - 2 * c)
}

function nrm3(x: number, y: number, z: number) {
	const l = nonZero(Math.hypot(x, y, z))
	return Tuple.make(x / l, y / l, z / l)
}

function evalCapeParam(value: Option.Option<number | readonly StepKey[]>, fallback: number, ct: number) {
	return Option.match(value, {onNone: () => fallback, onSome: v => (Predicate.isNumber(v) ? v : evalSteps(v, ct))})
}

type FootSide = typeof FootSide.Type
const FootSide = Schema.Literals([0, 1])

type GrabSpec = {
	readonly d: Vec3
	readonly edge: Option.Option<Vec3>
	readonly right: boolean
	readonly w: number
	readonly x: number
	readonly y: number
	readonly z: number
}

export class MaskedHeroFigure {
	readonly n = HERO_PARENT.length
	readonly Q = new Float64Array(HERO_PARENT.length * 4)
	readonly P = new Float64Array(HERO_PARENT.length * 3)
	readonly boneData = new Float32Array(HERO_PARENT.length * 12)
	readonly capeData = new Float32Array(CAPE_COLS * CAPE_ROWS * 4)
	readonly boneTex: WebGLTexture
	readonly capeTex: WebGLTexture
	readonly cape = new Cape()
	readonly pt: {
		hand: [number, number, number]
		head: [number, number, number]
		hilt: [number, number, number]
		left: [number, number, number]
		tip: [number, number, number]
	} = {hand: [0, 0, 0], head: [0, 0, 0], hilt: [0, 0, 0], left: [0, 0, 0], tip: [0, 0, 0]}

	x = 0
	y = 0
	z = 0
	yaw = 0
	gait = 0
	visible = true
	hideSword = false
	// -1 painted, 0 world tear, +1 inked shade
	inkMode = -1
	lit = 0
	sign: number
	loud: Vec3
	moves: Record<string, HeroMoveOptions>

	private readonly gl: WebGL2RenderingContext
	private readonly motion: Int16Array
	private readonly pose = new Float64Array(SAMPLE_WIDTH)
	private readonly from = new Float64Array(SAMPLE_WIDTH)
	private readonly now = new Float64Array(SAMPLE_WIDTH)
	private readonly root = new Float64Array([0, 0, 0, 1])
	private readonly wr = new Float64Array([0, 0, 0, 1])
	private readonly q4 = new Float64Array(4)
	private readonly r4 = new Float64Array(4)
	private readonly t3: [number, number, number] = [0, 0, 0]
	private readonly u3: [number, number, number] = [0, 0, 0]
	private readonly capeChestVec: [number, number, number] = [0, 0, 0]
	private readonly capeNeckVec: [number, number, number] = [0, 0, 0]
	private readonly solidCaps = new Float64Array(15 * 7)
	private name = ''
	private t = 0
	private since = 0
	private blend = 0
	private two = 0
	private curl = 0
	private leanX = 0
	private leanZ = 0
	private lookY = 0
	private lookP = 0
	private rw = 0
	private lw = 0
	private path: Option.Option<readonly number[]> = Option.none()
	private path0: Option.Option<readonly number[]> = Option.none()
	private lp: Option.Option<readonly number[]> = Option.none()
	private lp0: Option.Option<readonly number[]> = Option.none()
	private lock: [Option.Option<[number, number]>, Option.Option<[number, number]>] = [Option.none(), Option.none()]
	private lockW: [number, number] = [0, 0]
	private cold = true

	constructor(stage: Stage, motion: Int16Array, options: {readonly inkMode?: number; readonly paletteIndex: number}) {
		this.gl = stage.gl
		this.motion = motion
		this.moves = {...HERO_MOVES}
		const pal = HERO_PALETTE[options.paletteIndex % HERO_PALETTE.length] ?? HERO_PALETTE[0]
		this.sign = pal?.sign ?? 0
		this.loud = pal?.loud ?? [1, 0.27, 0.07]
		this.inkMode = options.inkMode ?? -1
		forRange(7, SAMPLE_WIDTH, 4, i => {
			this.now[i] = 1
		})
		this.boneTex = createRgba32fTexture(stage, this.n * 3, 1, this.boneData)
		this.capeTex = createRgba32fTexture(stage, CAPE_COLS, CAPE_ROWS, this.capeData)
	}

	place(x: number, y: number, z: number, yaw: number) {
		this.x = x
		this.y = y
		this.z = z
		this.yaw = yaw
		return this
	}

	private beginPlay(name: string, m: HeroMoveOptions, t: number, opts: HeroPlayOptions) {
		const again = name === this.name && t >= this.t - 1e-6
		const dt = clamp(opts.dt ?? (again ? t - this.t : Number.min(t, 1 / 30)), 0, 0.1)
		if (again) {
			this.since += dt
		} else {
			this.from.set(this.now)
			this.since = 0
			this.blend = String.isEmpty(this.name) ? 0 : (opts.blend ?? m.in ?? 0.1)
			this.name = name
			this.lock[0] = Option.none()
			this.lock[1] = Option.none()
		}
		this.t = t
		return dt
	}

	private sampleGait(gait: readonly (readonly [number, string, number, number])[], dt: number, speed: number) {
		const v = Number.max(speed, (gait[0]?.[0] ?? 1.7) * 0.6)
		const cursor = MutableRef.make(0)
		while (MutableRef.get(cursor) < gait.length - 2 && v > (gait[Number.increment(MutableRef.get(cursor))]?.[0] ?? 9)) {
			MutableRef.set(cursor, Number.increment(MutableRef.get(cursor)))
		}
		const i = MutableRef.get(cursor)
		const a = gait[i] ?? gait[0]
		const b = gait[Number.min(Number.increment(i), Number.decrement(gait.length))] ?? a
		if (Predicate.isUndefined(a) || Predicate.isUndefined(b)) return
		const u = a === b ? 0 : clamp((v - a[0]) / (b[0] - a[0]))
		this.gait += (dt * v) / (lerp(a[2], b[2], u) * HERO_K.leg)
		const clipA = CLIPS[a[1]]
		const clipB = CLIPS[b[1]]
		if (Predicate.isNotUndefined(clipA)) {
			sampleClip(this.motion, this.pose, a[1], (this.gait + a[3]) * clipA[2], {loop: true, weight: 1 - u})
		}
		if (u > 0 && Predicate.isNotUndefined(clipB)) {
			sampleClip(this.motion, this.pose, b[1], (this.gait + b[3]) * clipB[2], {loop: true, weight: u})
		}
	}

	private sampleTimedClip(m: HeroMoveOptions, clip: string, map: readonly StepKey[], t: number, opts: HeroPlayOptions) {
		const atTime = opts.at ?? m.at ?? 0
		const end = opts.end ?? m.end ?? 1
		const timedX =
			t < atTime ? t / Number.max(atTime, 0.01) : Number.increment((t - atTime) / Number.max(end - atTime, 0.01))
		const x = Predicate.isUndefined(m.at) ? t / end : timedX
		sampleClip(this.motion, this.pose, clip, evalSteps(map, x), {loop: false, weight: 1})
		return {ct: x, two: Predicate.isUndefined(m.twoAt) ? (m.two ?? 0) : evalSteps(m.twoAt, x)}
	}

	private sampleMove(m: HeroMoveOptions, dt: number, t: number, opts: HeroPlayOptions) {
		if (Predicate.isNotUndefined(m.gait)) {
			this.sampleGait(m.gait, dt, opts.speed ?? 0)
			return {ct: 0, two: m.two ?? 0}
		}
		if (m.loop === true && Predicate.isNotUndefined(m.clip)) {
			sampleClip(this.motion, this.pose, m.clip, t * (m.rate ?? 1) + (m.start ?? 0), {loop: true, weight: 1})
			return {ct: 0, two: m.two ?? 0}
		}
		if (Predicate.isNotUndefined(m.clip) && Predicate.isNotUndefined(m.map)) {
			return this.sampleTimedClip(m, m.clip, m.map, t, opts)
		}
		return {ct: 0, two: m.two ?? 0}
	}

	private applyRootEuler(rx: number, ry: number) {
		eulerQuat(this.q4, 0, rx, ry, 0)
		mulq(this.r4, 0, this.q4, 0, this.pose, 4)
		forRange(0, 4, 1, c => {
			this.pose[4 + c] = at(this.r4, c)
		})
	}

	private applyPoseModifiers(m: HeroMoveOptions, ct: number) {
		forRange(4, SAMPLE_WIDTH, 4, j => {
			normalizeQuatAt(this.pose, j)
		})
		const ex = m.ex ?? 1.15
		for (const b of [1, 2] as const) {
			const j = 4 + b * 4
			const s = at(this.pose, j + 3, 1) < 0 ? -1 : 1
			this.pose[j] = at(this.pose, j) * ex * s
			this.pose[Number.increment(j)] = at(this.pose, Number.increment(j)) * ex * s
			this.pose[j + 2] = at(this.pose, j + 2) * ex * s
			const q = 1 - at(this.pose, j) ** 2 - at(this.pose, Number.increment(j)) ** 2 - at(this.pose, j + 2) ** 2
			this.pose[j + 3] = Math.sqrt(Number.max(q, 0.01))
		}
		if (Predicate.isNotUndefined(m.spin)) this.applyRootEuler(evalSteps(m.spin, ct), 0)
		if (Predicate.isNotUndefined(m.twist)) this.applyRootEuler(0, evalSteps(m.twist, ct))
		if (Predicate.isNotUndefined(m.drop)) {
			this.pose[1] = at(this.pose, 1) + (Predicate.isNumber(m.drop) ? m.drop : evalSteps(m.drop, ct))
		}
		if (Predicate.isNotUndefined(m.bend)) {
			for (const entry of m.bend) {
				const [b, ...keys] = entry
				const e = evalSteps3(keys, ct)
				eulerQuat(this.q4, 0, e[0], e[1], e[2])
				const j = 4 + b * 4
				mulq(this.r4, 0, this.pose, j, this.q4, 0)
				forRange(0, 4, 1, c => {
					this.pose[j + c] = at(this.r4, c)
				})
			}
		}
	}

	private blendFromPrevious() {
		const k = this.blend > 0 ? clamp(this.since / this.blend) : 1
		const e = k * k * (3 - 2 * k)
		forRange(0, 3, 1, j => {
			this.now[j] = lerp(at(this.from, j), at(this.pose, j), e)
		})
		forRange(4, SAMPLE_WIDTH, 4, j => {
			const s =
				at(this.from, j) * at(this.pose, j) +
					at(this.from, Number.increment(j)) * at(this.pose, Number.increment(j)) +
					at(this.from, j + 2) * at(this.pose, j + 2) +
					at(this.from, j + 3, 1) * at(this.pose, j + 3, 1) <
				0
					? -1
					: 1
			forRange(0, 4, 1, c => {
				this.now[j + c] = lerp(at(this.from, j + c), at(this.pose, j + c) * s, e)
			})
			normalizeQuatAt(this.now, j)
		})
	}

	private updateControls(m: HeroMoveOptions, dt: number, two: number, opts: HeroPlayOptions) {
		const f = 1 - Math.exp(-14 * dt)
		this.two += (two - this.two) * (dt > 0 ? 1 - Math.exp(-22 * dt) : 0)
		this.curl += ((m.curl ?? Number.max(two, 0.35)) - this.curl) * f
		const ln = opts.lean ?? 0
		const lk = opts.look ?? 0
		const lnX = Predicate.isNumber(ln) ? ln : ln[0]
		const lnZ = Predicate.isNumber(ln) ? 0 : ln[1]
		const lkY = Predicate.isNumber(lk) ? lk : lk[0]
		const lkP = Predicate.isNumber(lk) ? 0 : lk[1]
		this.leanX += (lnX - this.leanX) * f
		this.leanZ += (lnZ - this.leanZ) * f
		this.lookY += (clamp(lkY, -1.1, 1.1) - this.lookY) * f
		this.lookP += (clamp(lkP, -0.6, 0.6) - this.lookP) * f
	}

	play(state: string, t: number, opts: HeroPlayOptions = {}) {
		const name = Predicate.isUndefined(this.moves[state]) ? 'idle' : state
		const m = this.moves[name] ?? HERO_MOVES.idle
		const dt = this.beginPlay(name, m, t, opts)
		fillFloat64(this.pose, 0)
		const sampled = this.sampleMove(m, dt, t, opts)
		this.applyPoseModifiers(m, sampled.ct)
		this.blendFromPrevious()
		this.updateControls(m, dt, sampled.two, opts)
		this.build(m, dt, t, sampled.ct, opts.speed ?? 0)
	}

	private fkBone(i: number) {
		const p = at(HERO_PARENT, i)
		const a = HERO_K.rest[i] ?? [0, 0, 0]
		const b = HERO_K.rest[p] ?? [0, 0, 0]
		turnVec(this.t3, this.Q, p * 4, a[0] - b[0], a[1] - b[1], a[2] - b[2])
		this.P[i * 3] = at(this.P, p * 3) + this.t3[0]
		this.P[Number.increment(i * 3)] = at(this.P, Number.increment(p * 3)) + this.t3[1]
		this.P[i * 3 + 2] = at(this.P, p * 3 + 2) + this.t3[2]
		mulq(this.Q, i * 4, this.Q, p * 4, this.now, 4 + i * 4)
	}

	private solveCoreFk(m: HeroMoveOptions, t: number) {
		eulerQuat(this.q4, 0, this.leanX, 0, this.leanZ)
		mulq(this.root, 0, [0, Math.sin(this.yaw / 2), 0, Math.cos(this.yaw / 2)], 0, this.q4, 0)
		const r0 = HERO_K.rest[0] ?? [0, 0.8, 0]
		turnVec(
			this.t3,
			this.root,
			0,
			r0[0] + at(this.now, 0) * HERO_K.leg,
			r0[1] + at(this.now, 1) * HERO_K.leg,
			r0[2] + at(this.now, 2) * HERO_K.leg
		)
		this.P[0] = this.x + this.t3[0]
		this.P[1] = this.y + this.t3[1]
		this.P[2] = this.z + this.t3[2]
		mulq(this.Q, 0, this.root, 0, this.now, 4)

		const breath = Math.sin(t * 2.1) * (m.breath ?? 0)
		forRange(1, CORE_BONES, 1, i => {
			this.fkBone(i)
			if (i === 2 && breath !== 0) {
				eulerQuat(this.q4, 0, -0.03 * breath, 0, 0)
				mulq(this.Q, 8, this.Q, 8, this.q4, 0)
			}
			if ((i === 3 || i === 4) && (this.lookY !== 0 || this.lookP !== 0)) {
				eulerQuat(this.q4, 0, -this.lookP * 0.5, this.lookY * 0.5, 0)
				mulq(this.Q, i * 4, this.Q, i * 4, this.q4, 0)
			}
		})
	}

	private updateFootLock(s: FootSide, ax: number, az: number, dt: number, options: {readonly planted: boolean}) {
		if (options.planted && dt >= 0) {
			const held = Option.getOrElse(this.lock[s], () => {
				const created: [number, number] = [ax, az]
				this.lock[s] = Option.some(created)
				this.lockW[s] = 0
				return created
			})
			if (Math.hypot(ax - held[0], az - held[1]) > HERO_K.leg * 0.24) {
				const k = 1 - Math.exp(-18 * dt)
				held[0] = lerp(held[0], ax, k)
				held[1] = lerp(held[1], az, k)
			}
			this.lockW[s] = Number.min(1, this.lockW[s] + dt * 14)
		} else {
			this.lockW[s] = Number.max(0, this.lockW[s] - dt * 9)
		}
		const w = this.lockW[s]
		const target = Option.match(this.lock[s], {
			onNone: () => Tuple.make(ax, az),
			onSome: held => (w > 0 ? Tuple.make(lerp(ax, held[0], w), lerp(az, held[1], w)) : Tuple.make(ax, az))
		})
		if (!options.planted && w <= 0) this.lock[s] = Option.none()
		return target
	}

	private liftToe(hip: number, kn: number, a: number, tx: number, tyInit: number, tz: number) {
		const toeIdx = Number.increment(a)
		const tyRef = MutableRef.make(tyInit)
		const doneRef = MutableRef.make(false)
		forRange(0, 3, 1, () => {
			if (MutableRef.get(doneRef)) return
			this.fkBone(toeIdx)
			turnVec(this.u3, this.Q, toeIdx * 4, 0, 0, 1)
			const e = (this.y + 0.031 - at(this.P, Number.increment(toeIdx * 3))) / 0.08
			if (this.u3[1] < e) {
				const ny = Number.min(e, 0.95)
				const q = Math.sqrt(1 - ny * ny) / nonZero(Math.hypot(this.u3[0], this.u3[2]))
				arcQuat(this.q4, this.u3, [this.u3[0] * q, ny, this.u3[2] * q])
				mulq(this.Q, toeIdx * 4, this.q4, 0, this.Q, toeIdx * 4)
			}
			turnVec(this.u3, this.Q, toeIdx * 4, 0, 0, 0.085)
			const toeY = at(this.P, Number.increment(toeIdx * 3))
			const dig = this.y - Number.min(toeY - 0.03, toeY + this.u3[1] - 0.016)
			if (dig < 0.002) {
				MutableRef.set(doneRef, true)
			} else {
				const nextY = MutableRef.get(tyRef) + dig
				MutableRef.set(tyRef, nextY)
				this.limb(hip, kn, a, tx, nextY, tz)
			}
		})
	}

	private groundFoot(s: FootSide, m: HeroMoveOptions, dt: number) {
		const a = 15 + s * 4
		const hip = 13 + s * 4
		const kn = Number.increment(hip)
		const ax = at(this.P, a * 3)
		const ay = at(this.P, Number.increment(a * 3))
		const az = at(this.P, a * 3 + 2)
		turnVec(this.u3, this.Q, a * 4, 0, -HERO_K.sole, 0)
		const lowRef = MutableRef.make(ay + Number.min(this.u3[1], 0))
		for (const probe of [
			[-0.09, 0.15],
			[-0.088, -0.05]
		] as const) {
			turnVec(this.u3, this.Q, a * 4, 0, probe[0], probe[1])
			MutableRef.set(lowRef, Number.min(MutableRef.get(lowRef), ay + this.u3[1]))
		}
		const ty = ay + Number.max(0, this.y - MutableRef.get(lowRef))
		const planted = Predicate.isUndefined(m.gait) && m.air !== true && ty - this.y < HERO_K.sole * 1.28
		const locked = this.updateFootLock(s, ax, az, dt, {planted})
		if (Math.abs(locked[0] - ax) + Math.abs(ty - ay) + Math.abs(locked[1] - az) > 1e-4) {
			this.limb(hip, kn, a, locked[0], ty, locked[1])
		}
		this.liftToe(hip, kn, a, locked[0], ty, locked[1])
	}

	private poseFingers(curlScale: number, options: {readonly syncHand: boolean; readonly uniform: boolean}) {
		for (const b of [HB.fing1, HB.fing2] as const) {
			const p = at(HERO_PARENT, b, HB.handL)
			const a = HERO_K.rest[b] ?? [0, 0, 0]
			const c = HERO_K.rest[p] ?? [0, 0, 0]
			if (options.syncHand && p === HB.handL) {
				forRange(0, 4, 1, j => {
					this.Q[p * 4 + j] = at(this.Q, HB.foreL * 4 + j)
				})
			}
			turnVec(this.t3, this.Q, p * 4, a[0] - c[0], a[1] - c[1], a[2] - c[2])
			forRange(0, 3, 1, j => {
				this.P[b * 3 + j] = at(this.P, p * 3 + j) + at(this.t3, j)
			})
			const fingerScale = b === HB.fing1 ? 0.9 : 1.1
			const an = -(options.uniform ? 1 : fingerScale) * curlScale
			this.q4[0] = 0
			this.q4[1] = 0
			this.q4[2] = Math.sin(an / 2)
			this.q4[3] = Math.cos(an / 2)
			mulq(this.Q, b * 4, this.Q, p * 4, this.q4, 0)
		}
	}

	private softBlend(nowArr: readonly number[], wasOpt: Option.Option<readonly number[]>) {
		const ez = clamp(this.since / Number.max(this.blend, 0.09))
		if (ez >= 1) return nowArr
		const weight = ez * ez * (3 - 2 * ez)
		return Option.match(wasOpt, {
			onNone: () => nowArr,
			onSome: was => Array.map(nowArr, (v, i) => lerp(at(was, i, v), v, weight))
		})
	}

	private aimRightTool(m: HeroMoveOptions, ct: number, p: readonly number[]) {
		const s = HERO_K.height / 1.6
		const fw = m.front === true ? ss1((ct - 1.2) / 0.6) : 1
		const fc = this.facing()
		const own = nrm3(lerp(Math.cos(this.yaw), fc[0], fw), 0, lerp(-Math.sin(this.yaw), fc[2], fw))
		const cb = HB.chest * 3
		const ox = lerp(at(this.P, 0), at(this.P, cb), fw)
		const oz = lerp(at(this.P, 2), at(this.P, cb + 2), fw)
		const oy = lerp(this.y, at(this.P, Number.increment(cb)) - (HERO_K.rest[HB.chest]?.[1] ?? 1.02), fw)
		const qx = (own[0] * at(p, 0) - own[2] * at(p, 2)) * s
		const qy = at(p, 1) * s
		const qz = (own[2] * at(p, 0) + own[0] * at(p, 2)) * s
		const dir = nrm3(own[0] * at(p, 3) - own[2] * at(p, 5, 1), at(p, 4), own[2] * at(p, 3) + own[0] * at(p, 5, 1))
		const edge: Vec3 = [own[0] * at(p, 6, 1) - own[2] * at(p, 8), at(p, 7), own[2] * at(p, 6, 1) + own[0] * at(p, 8)]
		this.grab({d: dir, edge: Option.some(edge), right: true, w: this.rw, x: ox + qx, y: oy + qy, z: oz + qz})
	}

	private clampBladeAboveFloor(m: HeroMoveOptions, d: Vec3, T: [number, number, number]) {
		const deepOffset = m.stick === true ? -0.3 : 0.05
		const deep = this.y + (m.free === true ? -99 : deepOffset)
		if (T[1] + d[1] * 1.42 >= deep) return d
		const e = clamp((deep - T[1]) / 1.42, -0.95, 0.95)
		const fxv = d[0] + Math.sin(this.yaw) * 0.35
		const fzv = d[2] + Math.cos(this.yaw) * 0.35
		const hl = nonZero(Math.hypot(fxv, fzv))
		const cv = Math.sqrt(1 - e * e)
		const D: Vec3 = [(fxv / hl) * cv, e, (fzv / hl) * cv]
		arcQuat(this.q4, d, D)
		mulq(this.Q, HB.tool * 4, this.q4, 0, this.Q, HB.tool * 4)
		mulq(this.Q, HB.handR * 4, this.q4, 0, this.Q, HB.handR * 4)
		const restTl = HERO_K.rest[HB.tool] ?? [0, 0, 0]
		const restH = HERO_K.rest[HB.handR] ?? [0, 0, 0]
		turnVec(this.t3, this.Q, HB.handR * 4, restTl[0] - restH[0], restTl[1] - restH[1], restTl[2] - restH[2])
		const dstT = T
		forRange(0, 3, 1, j => {
			const v = at(this.P, HB.handR * 3 + j) + at(this.t3, j)
			dstT[j] = v
			this.P[HB.tool * 3 + j] = v
		})
		return D
	}

	private updateRightTool(m: HeroMoveOptions, dt: number, ct: number) {
		const activeRw = Predicate.isUndefined(m.toolAt) ? 1 : evalSteps(m.toolAt, ct)
		const wantRw = Predicate.isUndefined(m.tool) ? 0 : activeRw
		this.rw = lerp(this.rw, wantRw, dt > 0 ? 1 - Math.exp(-20 * dt) : 0)
		if (Predicate.isNotUndefined(m.tool)) this.path = Option.some(this.softBlend(evalStepsN(m.tool, ct, 9), this.path0))
		if (this.rw > 0.02) {
			Option.map(this.path, p => {
				this.aimRightTool(m, ct, p)
			})
		}
		const restTl = HERO_K.rest[HB.tool] ?? [0, 0, 0]
		const restH = HERO_K.rest[HB.handR] ?? [0, 0, 0]
		turnVec(this.t3, this.Q, HB.handR * 4, restTl[0] - restH[0], restTl[1] - restH[1], restTl[2] - restH[2])
		forRange(0, 3, 1, j => {
			this.P[HB.tool * 3 + j] = at(this.P, HB.handR * 3 + j) + at(this.t3, j)
		})
		eulerQuat(this.q4, 0, 0, 0, 0)
		const we = dt > 0 ? 1 - Math.exp(-26 * dt) : 1
		forRange(0, 4, 1, c => {
			this.wr[c] = lerp(at(this.wr, c, c === 3 ? 1 : 0), at(this.q4, c), we)
		})
		normalizeQuatAt(this.wr, 0)
		mulq(this.Q, HB.tool * 4, this.Q, HB.handR * 4, this.wr, 0)

		turnVec(this.u3, this.Q, HB.tool * 4, 0, 0, 1)
		const T: [number, number, number] = [
			at(this.P, HB.tool * 3),
			at(this.P, Number.increment(HB.tool * 3)),
			at(this.P, HB.tool * 3 + 2)
		]
		return {T, d: this.clampBladeAboveFloor(m, [this.u3[0], this.u3[1], this.u3[2]], T)}
	}

	private updateLeftHand(m: HeroMoveOptions, dt: number, ct: number, d: Vec3, T: Vec3) {
		const activeLw = Predicate.isUndefined(m.toolAt) ? 1 : evalSteps(m.toolAt, ct)
		const wantLw = Predicate.isUndefined(m.left) ? 0 : activeLw
		this.lw = lerp(this.lw, wantLw, dt > 0 ? 1 - Math.exp(-18 * dt) : 0)
		if (Predicate.isNotUndefined(m.left)) this.lp = Option.some(this.softBlend(evalStepsN(m.left, ct, 3), this.lp0))
		if (this.lw > 0.02) {
			Option.map(this.lp, l => {
				const s = HERO_K.height / 1.6
				const q = HB.handL * 3
				const o = this.facing()
				const cb = HB.chest * 3
				const ux = (o[0] * at(l, 0) - o[2] * at(l, 2)) * s + at(this.P, cb) - this.x
				const uy = at(l, 1) * s + at(this.P, Number.increment(cb)) - (HERO_K.rest[HB.chest]?.[1] ?? 1.02) - this.y
				const uz = (o[2] * at(l, 0) + o[0] * at(l, 2)) * s + at(this.P, cb + 2) - this.z
				this.limb(
					HB.armL,
					HB.foreL,
					HB.handL,
					lerp(at(this.P, q), this.x + ux, this.lw),
					lerp(at(this.P, Number.increment(q)), this.y + uy, this.lw),
					lerp(at(this.P, q + 2), this.z + uz, this.lw)
				)
				this.poseFingers(this.curl, {syncHand: true, uniform: true})
			})
		}
		if (this.two > 0.02) {
			const reach = m.leftAt ?? -0.17
			this.grab({
				d,
				edge: Option.none(),
				right: false,
				w: this.two,
				x: T[0] + d[0] * reach,
				y: T[1] + d[1] * reach,
				z: T[2] + d[2] * reach
			})
		}
	}

	private updateKeyPoints(d: Vec3, T: Vec3) {
		forRange(0, 3, 1, j => {
			this.pt.hilt[j] = at(T, j) + at(d, j) * 0.2
			this.pt.tip[j] = at(T, j) + at(d, j) * 1.42
			this.pt.hand[j] = at(T, j)
		})
		turnVec(this.t3, this.Q, HB.head * 4, 0, HERO_K.height * 0.09, 0)
		forRange(0, 3, 1, j => {
			this.pt.head[j] = at(this.P, HB.head * 3 + j) + at(this.t3, j)
			this.pt.left[j] = at(this.P, HB.handL * 3 + j)
		})
	}

	private build(m: HeroMoveOptions, dt: number, t: number, ct: number, speed: number) {
		this.solveCoreFk(m, t)
		this.groundFoot(0, m, dt)
		this.groundFoot(1, m, dt)
		this.poseFingers(this.curl, {syncHand: false, uniform: false})
		if (this.since === 0) {
			this.path0 = this.path
			this.lp0 = this.lp
		}
		const tool = this.updateRightTool(m, dt, ct)
		this.updateLeftHand(m, dt, ct, tool.d, tool.T)
		this.updateKeyPoints(tool.d, tool.T)
		this.drape(m, dt, ct, speed)
		this.write()
	}

	limb(a: number, b: number, c: number, x: number, y: number, z: number) {
		const ax = at(this.P, a * 3)
		const ay = at(this.P, Number.increment(a * 3))
		const az = at(this.P, a * 3 + 2)
		const mx = at(this.P, b * 3)
		const my = at(this.P, Number.increment(b * 3))
		const mz = at(this.P, b * 3 + 2)
		const ex = at(this.P, c * 3)
		const ey = at(this.P, Number.increment(c * 3))
		const ez = at(this.P, c * 3 + 2)
		const l1 = Math.hypot(mx - ax, my - ay, mz - az)
		const l2 = Math.hypot(ex - mx, ey - my, ez - mz)
		const vx = x - ax
		const vy = y - ay
		const vz = z - az
		const L = nonZero(Math.hypot(vx, vy, vz), 1e-6)
		const l = clamp(L, Math.abs(l1 - l2) + 0.01, (l1 + l2) * 0.997)
		const uvx = vx / L
		const uvy = vy / L
		const uvz = vz / L
		const d = (mx - ax) * uvx + (my - ay) * uvy + (mz - az) * uvz
		const rawHx = mx - ax - uvx * d
		const rawHy = my - ay - uvy * d
		const rawHz = mz - az - uvz * d
		const hl = nonZero(Math.hypot(rawHx, rawHy, rawHz))
		const p = (l1 * l1 - l2 * l2 + l * l) / nonZero(2 * l)
		const q = Math.sqrt(Number.max(l1 * l1 - p * p, 0))
		const nx = ax + uvx * p + (rawHx / hl) * q
		const ny = ay + uvy * p + (rawHy / hl) * q
		const nz = az + uvz * p + (rawHz / hl) * q
		const gx = ax + uvx * l
		const gy = ay + uvy * l
		const gz = az + uvz * l
		arcQuat(this.q4, [mx - ax, my - ay, mz - az], [nx - ax, ny - ay, nz - az])
		mulq(this.Q, a * 4, this.q4, 0, this.Q, a * 4)
		arcQuat(this.q4, [ex - mx, ey - my, ez - mz], [gx - nx, gy - ny, gz - nz])
		mulq(this.Q, b * 4, this.q4, 0, this.Q, b * 4)
		this.P[b * 3] = nx
		this.P[Number.increment(b * 3)] = ny
		this.P[b * 3 + 2] = nz
		this.P[c * 3] = gx
		this.P[Number.increment(c * 3)] = gy
		this.P[c * 3 + 2] = gz
	}

	private blendBoneQuat(bone: number, weight: number) {
		const sign =
			at(this.r4, 0) * at(this.Q, bone * 4) +
				at(this.r4, 1) * at(this.Q, Number.increment(bone * 4)) +
				at(this.r4, 2) * at(this.Q, bone * 4 + 2) +
				at(this.r4, 3) * at(this.Q, bone * 4 + 3) <
			0
				? -1
				: 1
		forRange(0, 4, 1, i => {
			this.Q[bone * 4 + i] = lerp(at(this.Q, bone * 4 + i), at(this.r4, i) * sign, weight)
		})
		normalizeQuatAt(this.Q, bone * 4)
	}

	private grab(spec: GrabSpec) {
		const f = spec.right ? HB.foreR : HB.foreL
		const h = spec.right ? HB.handR : HB.handL
		const sg = spec.right ? -1 : 1
		const rawU = Option.getOrElse(spec.edge, () =>
			Tuple.make(
				spec.x - at(this.P, f * 3),
				spec.y - at(this.P, Number.increment(f * 3)),
				spec.z - at(this.P, f * 3 + 2)
			)
		)
		const k = rawU[0] * spec.d[0] + rawU[1] * spec.d[1] + rawU[2] * spec.d[2]
		const u = nrm3(rawU[0] - spec.d[0] * k, rawU[1] - spec.d[1] * k, rawU[2] - spec.d[2] * k)
		const v = Tuple.make(
			(spec.d[1] * u[2] - spec.d[2] * u[1]) * sg,
			(spec.d[2] * u[0] - spec.d[0] * u[2]) * sg,
			(spec.d[0] * u[1] - spec.d[1] * u[0]) * sg
		)
		const far = spec.right ? 0.095 : 0.074
		this.limb(
			spec.right ? HB.armR : HB.armL,
			f,
			h,
			lerp(at(this.P, h * 3), spec.x - u[0] * far * HERO_K.hand + v[0] * 0.019 * HERO_K.hand, spec.w),
			lerp(at(this.P, Number.increment(h * 3)), spec.y - u[1] * far * HERO_K.hand + v[1] * 0.019 * HERO_K.hand, spec.w),
			lerp(at(this.P, h * 3 + 2), spec.z - u[2] * far * HERO_K.hand + v[2] * 0.019 * HERO_K.hand, spec.w)
		)
		basisQuat(
			this.r4,
			0,
			[sg * (u[0] * H + v[0] * H), sg * (u[1] * H + v[1] * H), sg * (u[2] * H + v[2] * H)],
			[-u[0] * H + v[0] * H, -u[1] * H + v[1] * H, -u[2] * H + v[2] * H],
			spec.d
		)
		this.blendBoneQuat(h, spec.w)
		if (!spec.right) this.poseFingers(lerp(this.curl, 1.34, spec.w), {syncHand: false, uniform: false})
	}

	private facing() {
		const a = rotVec(this.Q, HB.hips * 4, 1, 0, 0)
		const b = rotVec(this.Q, HB.chest * 4, 1, 0, 0)
		return nrm3(a[0] * 0.6 + b[0], 0, a[2] * 0.6 + b[2])
	}

	private putCap(off: number, a: number, b: number, r: number, e = 0) {
		const ax = at(this.P, a * 3)
		const ay = at(this.P, Number.increment(a * 3))
		const az = at(this.P, a * 3 + 2)
		const bx = at(this.P, b * 3)
		const by = at(this.P, Number.increment(b * 3))
		const bz = at(this.P, b * 3 + 2)
		this.solidCaps[off] = ax
		this.solidCaps[Number.increment(off)] = ay
		this.solidCaps[off + 2] = az
		this.solidCaps[off + 3] = bx + (bx - ax) * e
		this.solidCaps[off + 4] = by + (by - ay) * e
		this.solidCaps[off + 5] = bz + (bz - az) * e
		this.solidCaps[off + 6] = r
		return off + 7
	}

	private fillSolidCaps() {
		const offRef = MutableRef.make(0)
		for (const cap of [
			[HB.hips, HB.chest, 0.128, 0],
			[HB.chest, HB.neck, 0.105, -0.25],
			[HB.armL, HB.foreL, 0.066, 0],
			[HB.foreL, HB.handL, 0.064, 0.85],
			[HB.thighL, HB.shinL, 0.092, 0],
			[HB.shinL, HB.footL, 0.072, 0],
			[HB.footL, HB.toeL, 0.062, 0.4],
			[HB.armR, HB.foreR, 0.066, 0],
			[HB.foreR, HB.handR, 0.064, 0.85],
			[HB.thighR, HB.shinR, 0.092, 0],
			[HB.shinR, HB.footR, 0.072, 0],
			[HB.footR, HB.toeR, 0.062, 0.4]
		] as const) {
			MutableRef.set(offRef, this.putCap(MutableRef.get(offRef), cap[0], cap[1], cap[2], cap[3]))
		}
		const off = MutableRef.get(offRef)
		this.solidCaps[off] = this.pt.hilt[0]
		this.solidCaps[Number.increment(off)] = this.pt.hilt[1]
		this.solidCaps[off + 2] = this.pt.hilt[2]
		this.solidCaps[off + 3] = this.pt.tip[0]
		this.solidCaps[off + 4] = this.pt.tip[1]
		this.solidCaps[off + 5] = this.pt.tip[2]
		this.solidCaps[off + 6] = 0.055
		return off + 7
	}

	private armOpen(handB: number, armB: number, xSign: number, X: Vec3) {
		const dx = at(this.P, handB * 3) - at(this.P, armB * 3)
		const dy = at(this.P, Number.increment(handB * 3)) - at(this.P, Number.increment(armB * 3))
		const dz = at(this.P, handB * 3 + 2) - at(this.P, armB * 3 + 2)
		const f = dz * X[0] - dx * X[2]
		const l = (dx * X[0] + dz * X[2]) * xSign
		return pipe(
			clamp((f - 0.17) / 0.1),
			Number.max(clamp((-0.06 - f) / 0.1)),
			Number.max(clamp((l - 0.2) / 0.1)),
			Number.max(clamp((dy + 0.26) / 0.1))
		)
	}

	private placeCapeNode(
		out: Float64Array,
		x: number,
		y: number,
		z: number,
		soft: number,
		frame: {readonly X: Vec3; readonly up: number}
	) {
		const dst = out
		const cr = HERO_K.rest[HB.chest] ?? [0, 1.02, -0.005]
		turnVec(this.capeChestVec, this.Q, HB.chest * 4, x - cr[0], y - cr[1], z - cr[2])
		if (y > 1.215) {
			const nr = HERO_K.rest[HB.neck] ?? [0, 1.245, -0.02]
			const k = 0.95 * ss1((y - 1.215) / 0.045)
			turnVec(this.capeNeckVec, this.Q, HB.neck * 4, x - nr[0], y - nr[1], z - nr[2])
			forRange(0, 3, 1, j => {
				this.capeChestVec[j] = lerp(
					at(this.capeChestVec, j),
					at(this.P, HB.neck * 3 + j) + at(this.capeNeckVec, j) - at(this.P, HB.chest * 3 + j),
					k
				)
			})
		}
		const e0 = frame.X[0] * x - frame.X[2] * (z - cr[2])
		const e2 = frame.X[2] * x + frame.X[0] * (z - cr[2])
		const chestY = at(this.P, Number.increment(HB.chest * 3))
		dst[0] = at(this.P, HB.chest * 3) + lerp(this.capeChestVec[0], e0, soft)
		dst[1] = lerp(chestY + this.capeChestVec[1], chestY + (y - cr[1]) * (y < cr[1] ? frame.up : 1), soft)
		dst[2] = at(this.P, HB.chest * 3 + 2) + lerp(this.capeChestVec[2], e2, soft)
	}

	private drape(m: HeroMoveOptions, dt: number, ct: number, speed: number) {
		const cr = HERO_K.rest[HB.chest] ?? [0, 1.02, -0.005]
		const up = clamp((at(this.P, Number.increment(HB.chest * 3)) - this.y) / cr[1], 0.35, 1)
		if (this.cold) this.cape.cold = true
		const X = this.facing()
		const off = this.fillSolidCaps()
		const w = m.cape ?? {}
		const free = Number.max(
			w.left === 0 ? 0 : this.armOpen(HB.handL, HB.armL, 1, X),
			w.right === 0 ? 0 : this.armOpen(HB.handR, HB.armR, -1, X) * 0.9
		)
		const run = clamp((speed - 1.2) / 3.5)
		const upL = clamp(
			((at(this.P, Number.increment(HB.foreL * 3)) - at(this.P, Number.increment(HB.armL * 3))) / 0.245 + 0.65) / 0.6
		)
		const upR = clamp(
			((at(this.P, Number.increment(HB.foreR * 3)) - at(this.P, Number.increment(HB.armR * 3))) / 0.245 + 0.65) / 0.6
		)
		const open = pipe(
			evalCapeParam(Option.fromUndefinedOr(w.open), 0, ct),
			Number.max(free),
			Number.max(Predicate.isUndefined(m.gait) ? 0 : run)
		)
		this.cape.step(
			dt,
			{
				drag: w.drag ?? 2.6,
				fall: w.fall ?? 2,
				flare: evalCapeParam(Option.fromUndefinedOr(w.flare), 0, ct),
				hold: evalCapeParam(Option.fromUndefinedOr(w.hold), 80, ct),
				...(Predicate.isUndefined(w.loose) ? {} : {loose: w.loose}),
				open,
				...(Predicate.isUndefined(w.quick) ? {} : {quick: w.quick}),
				trail: evalCapeParam(
					Option.fromUndefinedOr(w.trail),
					Predicate.isUndefined(m.gait) ? 0 : clamp((speed - 1.5) / 7.5),
					ct
				),
				up: [upL, upR]
			},
			(out, x, y, z, soft) => {
				this.placeCapeNode(out, x, y, z, soft, {X, up})
			},
			this.solidCaps.subarray(0, off),
			this.y
		)
	}

	write() {
		forRange(0, this.n, 1, i => {
			const j = i * 4
			const x = at(this.Q, j)
			const y = at(this.Q, Number.increment(j))
			const z = at(this.Q, j + 2)
			const w = at(this.Q, j + 3, 1)
			const o = i * 12
			const r = HERO_K.rest[i] ?? [0, 0, 0]
			const a = 1 - 2 * (y * y + z * z)
			const b = 2 * (x * y - w * z)
			const c = 2 * (x * z + w * y)
			const d = 2 * (x * y + w * z)
			const e = 1 - 2 * (x * x + z * z)
			const f = 2 * (y * z - w * x)
			const g = 2 * (x * z - w * y)
			const h = 2 * (y * z + w * x)
			const k = 1 - 2 * (x * x + y * y)
			this.boneData[o] = a
			this.boneData[Number.increment(o)] = b
			this.boneData[o + 2] = c
			this.boneData[o + 3] = at(this.P, i * 3) - a * r[0] - b * r[1] - c * r[2]
			this.boneData[o + 4] = d
			this.boneData[o + 5] = e
			this.boneData[o + 6] = f
			this.boneData[o + 7] = at(this.P, Number.increment(i * 3)) - d * r[0] - e * r[1] - f * r[2]
			this.boneData[o + 8] = g
			this.boneData[o + 9] = h
			this.boneData[o + 10] = k
			this.boneData[o + 11] = at(this.P, i * 3 + 2) - g * r[0] - h * r[1] - k * r[2]
		})
		this.cape.write(this.capeData)
		uploadRgba32fTexture(this.gl, this.boneTex, this.n * 3, 1, this.boneData)
		uploadRgba32fTexture(this.gl, this.capeTex, CAPE_COLS, CAPE_ROWS, this.capeData)
		this.cold = false
	}

	drawColor(stage: Stage, progs: HeroPrograms, mesh: SkinnedMeshGpu, assets: LookAssets) {
		if (!this.visible) return
		drawSkinnedColor(stage, progs.color, mesh, assets, this.boneTex, () => {
			progs.color.uTex('uCape', 7, this.capeTex)
			progs.color.u1f('uHide', this.hideSword ? 1 : 0)
			progs.color.u1f('uLit', this.lit)
			progs.color.u1f('uInkMode', this.inkMode)
			progs.color.u1i('uSign', this.sign)
			progs.color.u3f('uLoud', this.loud[0], this.loud[1], this.loud[2])
		})
	}

	drawShadow(stage: Stage, progs: HeroPrograms, mesh: SkinnedMeshGpu, lightViewProj: Mat4) {
		if (!this.visible) return
		drawSkinnedShadow(stage, progs.depth, mesh, this.boneTex, lightViewProj, {
			bindExtra: () => {
				progs.depth.uTex('uCape', 7, this.capeTex)
				progs.depth.u1f('uHide', this.hideSword ? 1 : 0)
			}
		})
	}

	dispose() {
		this.gl.deleteTexture(this.boneTex)
		this.gl.deleteTexture(this.capeTex)
	}
}
