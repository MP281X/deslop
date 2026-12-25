// Six blocks of the street's own concrete, held together by dark: head, chest, hips, arms, legs, hands and boots. Hard pieces, each carried by one bone.
import {Array, Number, Predicate, Record, Tuple} from 'effect'

import {cross, forRange, mul, sub, unit} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {NIGHTY, concrete, eight, felt, leather, onSheet, slab} from '#shape/carve.ts'
import {Chance} from '#shape/chance.ts'
import {HOME, Pile, within} from '#shape/pile.ts'
import type {Frame} from '#shape/pile.ts'

const HEAD_SIZE = 1.19
const INKY: Vec3 = [0.1, 0.08, 0.13]
const FACE = {brow: [0.108, 0.15, 0.075], cheek: [0.124, -0.03, 0.066], ridge: [0, -0.05, 0.176]} as const
// Each half of the hood, from the hem up: front edge, side, back of the side, ridge.
const HOOD: readonly (readonly [Vec3, Vec3, Vec3, Vec3])[] = [
	[
		[0.132, -0.226, 0.106],
		[0.162, -0.232, -0.03],
		[0.104, -0.24, -0.158],
		[0, -0.246, -0.182]
	],
	[
		[0.163, 0.01, 0.134],
		[0.187, 0, -0.02],
		[0.12, -0.015, -0.196],
		[0, -0.025, -0.226]
	],
	[
		[0.128, 0.172, 0.186],
		[0.14, 0.162, 0.012],
		[0.092, 0.142, -0.162],
		[0, 0.128, -0.204]
	],
	[
		[0.05, 0.252, 0.212],
		[0.052, 0.244, 0.05],
		[0.036, 0.22, -0.08],
		[0, 0.206, -0.132]
	],
	[
		[0.005, 0.28, 0.22],
		[0.005, 0.272, 0.07],
		[0.004, 0.25, -0.04],
		[0, 0.24, -0.076]
	]
]
const SHUT: readonly Finger[] = [
	[[0.026, 0.03, 0.056], [0.072, 0.062, 0.04], 0.012],
	[[0.026, -0.035, 0.054], [0.07, 0.06, 0.038], 0.012],
	[[-0.026, 0.028, 0.036], [0.034, 0.058, 0.056], 0.01],
	[[-0.025, -0.034, 0.034], [0.032, 0.056, 0.052], 0.01],
	[[-0.004, 0.078, 0.022], [0.09, 0.036, 0.042], 0.01]
]
const OPEN: readonly Finger[] = [
	[[0.04, 0.032, 0.076], [0.036, 0.06, 0.082], 0.011],
	[[0.038, -0.034, 0.072], [0.034, 0.058, 0.074], 0.011],
	[[0.026, 0.031, 0.13], [0.034, 0.054, 0.044], 0.01],
	[[0.024, -0.033, 0.12], [0.032, 0.052, 0.04], 0.01],
	[[0.012, 0.076, 0.026], [0.038, 0.036, 0.082], 0.01]
]

const FACING = unit(cross(sub(FACE.cheek, FACE.brow), sub(FACE.ridge, FACE.brow)))
const HOOD_FACES = [
	...Array.flatMap([0, 1, 2, 3], i =>
		Array.makeBy(6, j => [i * 7 + j, i * 7 + 7 + j, i * 7 + 8 + j, Number.increment(i * 7 + j)])
	),
	[28, 34, 33, 29],
	[29, 33, 32, 30],
	[30, 32, 31]
]
type Finger = readonly [middle: Vec3, size: Vec3, cut: number]

// The head is a little bigger than he is.
export const BIG: Frame = {at: HOME.at, x: mul(HOME.x, HEAD_SIZE), y: mul(HOME.y, HEAD_SIZE), z: mul(HOME.z, HEAD_SIZE)}

export const BONES = {
	bootL: 7,
	bootR: 8,
	chest: 1,
	foreL: 3,
	foreR: 4,
	handL: 9,
	handR: 10,
	head: 0,
	hips: 2,
	shinL: 5,
	shinR: 6,
	// Cloth and limbs, laid anew in every picture where they are.
	skin: 12,
	tool: 11
} as const

function block(pile: Pile, rings: readonly (readonly Vec3[])[]) {
	pile.loft(rings, concrete, {pen: 1.05, soft: 0.8})
}

function mirrored(p: Vec3) {
	return Tuple.make(-p[0], p[1], p[2])
}

function onFace(x: number, y: number, out = 0.004) {
	const deep = (FACING[0] * (Math.abs(x) - FACE.brow[0]) + FACING[1] * (y - FACE.brow[1])) / FACING[2]
	return Tuple.make(x, y, FACE.brow[2] - deep + out)
}

// One flat patch of dark, seen from the side `n` points to.
function patch(pile: Pile, points: readonly Vec3[], n: Vec3, tint: Vec3) {
	const first = points[0] ?? n
	forRange(2, points.length, 1, i => {
		pile.tri([first, points[Number.decrement(i)] ?? n, points[i] ?? n], n, () => onSheet(0.9, 2.1), tint, 0.35)
	})
}

// One eye and one cut through the mask.
function mark(pile: Pile, outline: readonly (readonly [number, number])[], side: number) {
	const points = Array.map(outline, p => onFace(p[0], p[1]))
	const a = points[0] ?? FACING
	patch(
		pile,
		cross(sub(points[1] ?? a, a), sub(points[2] ?? a, a))[2] > 0 ? points : Array.reverse(points),
		[side * Math.abs(FACING[0]), FACING[1] * Math.sign(FACING[2]), Math.abs(FACING[2])],
		INKY
	)
}

// A ring of the boot is where it is, how wide, from where to where, its cut and its toe.
function bootRing(z: number, w: number, low: number, high: number, cut: number, x = 0) {
	return Array.map(
		[
			[w, low],
			[w, high - cut],
			[w - cut, high],
			[cut - w, high],
			[-w, high - cut],
			[-w, low]
		] as const,
		p => Tuple.make((p[0] + x) * 1.26, p[1], z * 1.16)
	)
}

function boot(pile: Pile) {
	pile.loft(
		[
			bootRing(-0.09, 0.04, -0.088, -0.01, 0.012),
			bootRing(-0.064, 0.056, -0.088, 0.036, 0.018),
			bootRing(0.022, 0.06, -0.088, 0.034, 0.02),
			bootRing(0.1, 0.07, -0.088, -0.02, 0.016)
		],
		concrete,
		{soft: 0.6}
	)
	for (const x of [-1, 1]) {
		pile.loft(
			[
				bootRing(0.092, 0.034, -0.088, -0.022, 0.014, x * 0.037),
				bootRing(0.16, 0.033, -0.088, -0.034, 0.014, x * 0.038),
				bootRing(0.19, 0.022, -0.086, -0.058, 0.008, x * 0.036)
			],
			concrete,
			{pen: 0.9, soft: 0.7}
		)
	}
}

// y along what it holds, z the way the fingers point; the bar runs through the middle.
function hand(pile: Pile, side: number, fingers: readonly Finger[]) {
	slab(pile, [0.044 * side, 0, -0.012], [0.04, 0.128, 0.104], 0.014, {pen: 0.95, soft: 0.7})
	for (const f of fingers) slab(pile, [f[0][0] * side, f[0][1], f[0][2]], f[1], f[2], {pen: 0.8, soft: 0.7})
}

function fore(pile: Pile) {
	block(pile, [
		eight(-0.006, 0.046, 0.05),
		eight(-0.05, 0.072, 0.078),
		eight(-0.2, 0.096, 0.1),
		eight(-0.24, 0.092, 0.096),
		eight(-0.264, 0.062, 0.066)
	])
}

// Drawn up over the knee.
function shin(pile: Pile) {
	block(pile, [
		eight(0.074, 0.03, 0.018, 0.34, 0.062),
		eight(0.04, 0.064, 0.044, 0.34, 0.04),
		eight(-0.004, 0.084, 0.08, 0.34, 0.014),
		eight(-0.085, 0.094, 0.098, 0.34, -0.004),
		eight(-0.27, 0.072, 0.076),
		eight(-0.312, 0.054, 0.058)
	])
}

const PIECES = {
	bootL: boot,
	bootR: boot,
	chest: pile => {
		block(pile, [
			eight(0.218, 0.092, 0.066, 0.34, -0.006),
			eight(0.186, 0.176, 0.106, 0.32),
			eight(0.145, 0.204, 0.124, 0.32),
			eight(0.02, 0.182, 0.146, 0.34, 0.006),
			eight(-0.088, 0.12, 0.102, 0.34, 0.002)
		])
	},
	foreL: fore,
	foreR: fore,
	handR: pile => {
		hand(pile, -1, SHUT)
	},
	head: pile => {
		const brush = pile
		brush.frame = within(BIG, HOME)
		// The mask: one eye and one cut through it.
		pile.poly(
			[
				onFace(0, 0.175, 0),
				FACE.brow,
				FACE.cheek,
				FACE.ridge,
				[0.056, -0.215, 0.1],
				[0, -0.225, 0.134],
				mirrored(FACE.brow),
				mirrored(FACE.cheek),
				[-0.056, -0.215, 0.1],
				[0, 0, -0.02]
			],
			[
				[0, 1, 2, 3],
				[3, 2, 4],
				[3, 4, 5],
				[0, 3, 7, 6],
				[3, 8, 7],
				[3, 5, 8]
			],
			p => onSheet(2.1 + p[0] * 1.2, 1.6 - p[1] * 1.2),
			{soft: 0.99}
		)
		mark(
			pile,
			[
				[-0.02, 0.03],
				[-0.05, 0.068],
				[-0.088, 0.062],
				[-0.106, 0.026],
				[-0.09, -0.014],
				[-0.05, -0.024]
			],
			-1
		)
		mark(
			pile,
			[
				[0.053, 0.092],
				[0.063, 0.092],
				[0.06, -0.052],
				[0.055, -0.052]
			],
			1
		)
		pile.loft(
			[eight(-0.21, 0.066, 0.07, 0.4, -0.02), eight(-0.05, 0.105, 0.085, 0.4, -0.02), eight(0.12, 0.095, 0.08, 0.4)],
			leather,
			{pen: 0.4, tint: NIGHTY}
		)
		// The hood, a prow over the face, one ridge falling to the back, the hem lying out on the shoulders; then its thick front edge, and the dark behind it.
		pile.poly(
			Array.flatMap(HOOD, half => [...half, mirrored(half[2]), mirrored(half[1]), mirrored(half[0])]),
			HOOD_FACES,
			felt,
			{pen: 1.1, soft: 0.8}
		)
		const front = Array.map(HOOD, half => half[0])
		const edge = [...front, ...Array.map(Array.reverse(front), mirrored)]
		const inner = Array.map(edge, p => Tuple.make(p[0] * 0.86, p[1] - (p[1] > 0.2 ? 0.026 : 0), p[2] - 0.004))
		const deep = Array.map(edge, p => Tuple.make(p[0] * 0.8, p[1] - (p[1] > 0.2 ? 0.05 : 0), p[2] - 0.15))
		const n = edge.length
		pile.poly(
			[...edge, ...inner],
			Array.makeBy(Number.decrement(n), i => [i, Number.increment(i), n + Number.increment(i), n + i]),
			felt,
			{open: true, pen: 0.95, soft: 0.5, tint: [1.12, 1.1, 1.06]}
		)
		Array.forEach(inner, (a, i) => {
			const b = inner[Number.increment(i)]
			const c = deep[Number.increment(i)]
			const d = deep[i]
			if (Predicate.isUndefined(b) || Predicate.isUndefined(c) || Predicate.isUndefined(d)) return
			const way = unit(cross(sub(b, a), sub(c, a)))
			const isOut = way[0] * (a[0] + c[0]) + way[1] * (a[1] + c[1] - 0.04) > 0
			patch(pile, isOut ? [d, c, b, a] : [a, b, c, d], isOut ? mul(way, -1) : way, NIGHTY)
		})
		brush.frame = HOME
	},
	hips: pile => {
		block(pile, [
			eight(0.066, 0.112, 0.086),
			eight(0.016, 0.148, 0.114),
			eight(-0.03, 0.132, 0.108),
			eight(-0.092, 0.058, 0.074)
		])
	},
	shinL: shin,
	shinR: shin
} satisfies Readonly<Record<string, (pile: Pile) => void>>

// Everything built by `build`, carried by one bone.
export function carried(bone: number, build: (pile: Pile) => void) {
	const pile = new Pile(new Chance(5))
	pile.hang = [0, 0, 0, -Number.increment(bone)]
	build(pile)
	return pile
}

export function shellPile() {
	const pile = new Pile(new Chance(5))
	for (const piece of Record.toEntries(PIECES)) {
		pile.hang = [0, 0, 0, -Number.increment(BONES[piece[0]])]
		piece[1](pile)
	}
	return pile
}

// His left hand, open and shut.
export function palmPile(look: {readonly isShut: boolean}) {
	return carried(BONES.handL, pile => {
		hand(pile, 1, look.isShut ? SHUT : OPEN)
	})
}
