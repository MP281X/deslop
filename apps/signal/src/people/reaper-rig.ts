// From a drawn pose of the reaper to his bones, and how they come apart.
import {Array, Number, Option} from 'effect'

import {
	ARMS,
	BLADE,
	CLOTH,
	CROWN,
	FINGER,
	HIPS,
	LEGS,
	MASK,
	NECK,
	POINT,
	SPINE,
	TAIL,
	TIP,
	TRAIL,
	WRIST
} from './reaper-sketch.ts'
import type {Sketch} from './reaper-sketch.ts'
import {BACK, CHIPS, COLLAR, FIST, GRIP, HEAD, HEM, KNOT, OPEN_HANDS, PELVIS, Skeleton, TOOL} from './skeleton.ts'
import {HERE, X, Z, angles, cross, minus, mix, plus, times, unit, within} from './vectors.ts'
import type {Frame} from './vectors.ts'

import {soft} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const SIDES = [0, 1] as const
// Each bone, how far over the ground a heap of him holds it, and how much of it is left once he is broken.
const HEAP = [
	[30, 0.014],
	[91, 0.47],
	[50, 1],
	[0, 1],
	[0, 1],
	[53, 1],
	[55, 0.32],
	[20, 0.32],
	[16, 0.014],
	[70, 1],
	[71, 0.32],
	[51, 0.014],
	[49, 0.014],
	[7, 1],
	[8, 1],
	[40, 1],
	[53, 0.32],
	[47, 0.014],
	[0, 1],
	[0, 1],
	[0, 1],
	[0, 1],
	[0, 1],
	[51, 0.014],
	[69, 1],
	[0, 1]
] as const

// Pixels of a drawing to one of his metres.
export const PIXELS = 262
// How he stands turned from the drawings.
export const WHEEL = angles(HERE, 1.061)

export type Shape = {
	// How far he has come apart.
	readonly broken: number
	// The end of the haft while it flies.
	readonly butt: Option.Option<Vec3>
	// How far the sickle has left his fist.
	readonly drop: number
	readonly sketch: Sketch
	// How the chips tumble.
	readonly spin: number
}

function link(from: Vec3, to: Vec3, span = 100) {
	const way = minus(to, from)
	const up = unit(way)
	const x = unit(cross(up, Math.abs(up[2]) > 0.998 ? X : Z))
	return {p: from, x, y: times(way, 1 / span), z: unit(cross(x, up))} satisfies Frame
}

// A hand that points along `way`.
function claw(wrist: Vec3, way: Vec3) {
	return link(wrist, plus(wrist, unit(way)), 1)
}

function mountLimbs(skeleton: Skeleton, sketch: Sketch) {
	for (const side of SIDES) {
		const bone = 6 + side * 6
		const hip = sketch.get(LEGS[side])
		const knee = sketch.get(Number.increment(LEGS[side]))
		const ankle = sketch.get(LEGS[side] + 2)
		const foot = sketch.get(LEGS[side] + 3)
		const elbow = sketch.get(Number.increment(ARMS[side]))
		const wrist = sketch.get(ARMS[side] + 2)
		skeleton.put(bone, link(hip, knee))
		skeleton.put(Number.increment(bone), link(knee, ankle))
		skeleton.put(bone + 2, {
			p: ankle,
			x: [0, Number.min(-0.3, (foot[1] - ankle[1]) / 32), 0],
			y: times(minus(foot, ankle), 1 / 58),
			z: Z
		})
		skeleton.put(bone + 3, link(sketch.get(ARMS[side]), elbow))
		skeleton.put(bone + 4, link(elbow, wrist))
	}
}

function mountSickle(skeleton: Skeleton, shape: Shape) {
	const wrist = shape.sketch.get(WRIST)
	const heel = shape.sketch.get(BLADE)
	const spine = minus(shape.sketch.get(SPINE), heel)
	const lift = times(spine, 1 / 129)
	const side = times(plus(minus(shape.sketch.get(POINT), heel), lift, -95), 1 / 135)
	// The low crouch foreshortens the blade; its bevel turns into the light there.
	const shine = soft((heel[0] - wrist[0]) / 37, 0.02, 0.91) * soft(spine[0], 61, 99)
	skeleton.put(TOOL, {
		p: heel,
		x: times(side, 1 + 0.106 * shine),
		y: lift,
		z: times(unit(cross(side, lift)), 1 + 1.83 * shine)
	})
	const loose = plus(heel, unit(mix(unit(lift), [0.58, 0.81, -0.117], 1 - shape.broken)), -46)
	const held = shape.drop > 0 ? mix(wrist, loose, shape.drop) : wrist
	const haft = link(
		Option.getOrElse(shape.butt, () => held),
		heel,
		43
	)
	const closed = shape.drop > 0.9 ? 0 : 1 - soft(shape.drop, 0.411, 0.9)
	skeleton.put(GRIP, haft)
	skeleton.put(FIST, {p: wrist, x: times(haft.x, closed), y: times(unit(haft.y), closed), z: times(haft.z, closed)})
}

function mountHands(skeleton: Skeleton, shape: Shape) {
	const wrist = shape.sketch.get(WRIST)
	const other = shape.sketch.get(ARMS[1] + 2)
	skeleton.put(OPEN_HANDS[0], claw(other, minus(shape.sketch.get(FINGER), other)))
	if (shape.drop <= 0.05) return
	const opened = soft(shape.drop, 0.049, 0.475)
	skeleton.put(OPEN_HANDS[1], claw(wrist, [0.581, 0.813, 0.07]))
	skeleton.stretch(OPEN_HANDS[1], opened, opened, opened)
}

function toMetres(at: Vec3) {
	return times(within(WHEEL, at[0], at[1], at[2]), 1 / PIXELS)
}

// Leans what stood until it lies.
function lay(at: Vec3, lean: number, high: number) {
	return [at[0], at[1] * high, at[2] - at[1] * lean] satisfies Vec3
}

function shatter(skeleton: Skeleton, broken: number, spin: number) {
	Array.forEach(HEAP, (piece, bone) => {
		const left = 1 - broken * (1 - piece[1])
		skeleton.stretch(bone, left, left, left)
	})
	for (const heap of [0, 1, 2]) {
		const high = 3 + 48 * Math.abs(Math.sin(spin * 1.1 + heap)) * (1 - broken)
		skeleton.put(CHIPS + heap, angles([-174 + heap * 187, high, -53 + heap * 57], spin * (1 + heap), spin * 0.561, 0))
		skeleton.stretch(CHIPS + heap, broken, broken, broken)
	}
	// The pieces lie on the ground instead of hanging where they were drawn.
	const land = soft(broken, 0.24, 1)
	Array.forEach(HEAP, (piece, bone) => {
		const frame = skeleton.get(bone)
		const p = plus(frame.p, [0, -piece[0] * land, -2.337 * piece[0] * land])
		if (bone === TOOL || bone === GRIP) {
			skeleton.put(bone, {
				p: lay(p, land * 1.17, 1 - 0.817 * land),
				x: lay(frame.x, land * 1.17, 1 - 0.817 * land),
				y: lay(frame.y, land * 1.17, 1 - 0.817 * land),
				z: lay(frame.z, land * 1.17, 1 - 0.817 * land)
			})
			return
		}
		const isChip = bone >= CHIPS && bone < CHIPS + 3
		skeleton.put(bone, {...frame, p, y: isChip ? lay(frame.y, land * 1.31, 1 - 0.807 * land) : frame.y})
	})
}

export function mount(shape: Shape) {
	const skeleton = new Skeleton()
	const corner = shape.sketch.get(MASK)
	const middle = mix(corner, shape.sketch.get(Number.increment(MASK)), 0.5)
	const chin = shape.sketch.get(MASK + 2)
	const band = shape.sketch.get(CLOTH)
	skeleton.put(PELVIS, link(shape.sketch.get(HIPS), shape.sketch.get(NECK)))
	skeleton.put(BACK, link(shape.sketch.get(NECK), shape.sketch.get(TIP)))
	skeleton.put(HEAD, {
		p: corner,
		x: times(minus(shape.sketch.get(Number.increment(MASK)), corner), 0.01),
		y: times(minus(middle, chin), 0.01),
		z: times(minus(shape.sketch.get(CROWN), mix(middle, chin, 0.5)), 1 / 36)
	})
	skeleton.put(HEM, link(shape.sketch.get(HIPS), shape.sketch.get(TAIL)))
	skeleton.put(KNOT, link(shape.sketch.get(NECK), shape.sketch.get(TRAIL)))
	skeleton.stretch(HEM, 1 - shape.broken * 0.498, 1, 1)
	skeleton.stretch(KNOT, 1 - shape.broken * 0.273, 1, 1)
	skeleton.put(COLLAR, {
		p: band,
		x: times(minus(shape.sketch.get(Number.increment(CLOTH)), band), 0.01),
		y: times(minus(shape.sketch.get(CLOTH + 2), band), 0.01),
		z: Z
	})
	mountLimbs(skeleton, shape.sketch)
	mountSickle(skeleton, shape)
	mountHands(skeleton, shape)
	if (shape.broken > 0) shatter(skeleton, shape.broken, shape.spin)
	Array.forEach(HEAP, (_piece, bone) => {
		const frame = skeleton.get(bone)
		skeleton.put(bone, {p: toMetres(frame.p), x: toMetres(frame.x), y: toMetres(frame.y), z: toMetres(frame.z)})
	})
	return skeleton
}
