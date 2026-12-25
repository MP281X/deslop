// What the giants with a game of their own have in common in clay: how a part, a painted face and the pieces of it are made.
import {Array, Function, HashSet, Number, Option, Order, Predicate, Struct, Tuple, pipe} from 'effect'

import {GrowList, IDENTITY_FRAME, Shape, egg, field, rng, rod} from './clay.ts'
import type {Field, Lump, PlanePoint, RodOptions, Sculpture, SculptureName, SkinOptions, SurfaceHit} from './clay.ts'

import {add, at, clamp, dot, normal, scale, sub, turn} from '#rig/space.ts'
import type {Frame, Vector} from '#rig/space.ts'

// So many points are tried for the pieces, and from this one on they may lie closer and closer.
const TRIES = 60_000
const CLOSER = 20_000

// The colours every giant has, by their number in its paint. From 9 on they are its own.
export const PAINT = {bone: 4, cloak: 0, dark: 1, eye: 7, gold: 3, heart: 5, ink: 6, inside: 8, skin: 2} as const

// Lumps in one colour, and how far they melt into each other.
export type PartOptions = {
	readonly cell: number
	readonly colour: number
	readonly look?: SkinOptions
	readonly lumps: readonly Lump[]
	readonly melt: number
}
// Something flat painted on a part: how far it lies above it, and its outline seen along a bone's z.
export type Mark = {readonly colour: number; readonly lift: number; readonly points: readonly PlanePoint[]}
export type FaceOptions = {
	readonly bone: number
	readonly isBehind?: boolean
	readonly marks: readonly Mark[]
	readonly part: number
}
// How many pieces it breaks into at most, how far they are from each other, and how many of them hang on one bone.
export type PiecesOptions = {readonly apart: number; readonly each?: (bone: number) => number; readonly most: number}
export type BeastOptions = {
	readonly faces: readonly FaceOptions[]
	readonly parts: readonly PartOptions[]
	readonly pieces: PiecesOptions
	readonly rest: readonly Frame[]
	// Bones whose clay comes off in one piece.
	readonly whole?: readonly number[]
}

type Part = PartOptions & {readonly skin: Field}
type Seed = {readonly bone: number; readonly p: Vector}

export function both<A>(make: (side: number) => readonly A[]) {
	return Array.flatMap([-1, 1], make)
}

// So many things in a ring, by the angle and the number of each.
export function around<A>(count: number, make: (angle: number, n: number) => readonly A[], from = 0) {
	return Array.flatten(Array.makeBy(count, n => make(from + (n / count) * 6.2832, n)))
}

// A bent rod, as wide as this at its two ends.
export function way(
	bone: number,
	points: readonly Vector[],
	ends: readonly [from: number, to: number],
	options: RodOptions = {}
) {
	const less = (ends[1] - ends[0]) / Number.decrement(points.length)
	return pipe(
		points,
		Array.zip(Array.drop(points, 1)),
		Array.map((pair, n) =>
			rod(bone, pair[0], pair[1], ends[0] + less * n, ends[0] + less * Number.increment(n), options)
		)
	)
}

// A round mark.
export function disc(count: number, x: number, y: number, wide: number, high = wide) {
	return around(count, angle => [[x + Math.cos(angle) * wide, y + Math.sin(angle) * high] satisfies PlanePoint])
}

// The same marks on the other side too.
export function twice(marks: readonly Mark[]) {
	return both(side =>
		Array.map(marks, mark => ({
			...mark,
			points: Array.map(mark.points, point => [point[0] * side, point[1]] satisfies PlanePoint)
		}))
	)
}

// Patches as on an animal: more than about 1 in one of ten places.
export function wild(p: Vector, fine = 1) {
	const [x, y, z] = scale(p, fine)
	return Math.sin(x * 9.1 + z * 4.3) + Math.sin(y * 11.7 - z * 7.7 + 2) + Math.sin(z * 8.3 + x * 5.1 + y * 3)
}

// `more` are lumps that melt into it.
export function heart(bone: number, size: number, from: Vector = [0, 0, 0], more: readonly Lump[] = []) {
	return {
		colour: PAINT.heart,
		look: {
			pick: (p: Vector) =>
				Math.sin(p[0] * 41 + p[1] * 23) + Math.sin(p[1] * 37 - p[0] * 19) > 1.05 ? PAINT.inside : PAINT.heart,
			size: 0.07,
			strokes: 170,
			tilt: 0.2
		},
		lumps: [
			egg(bone, from, [0.155 * size, 0.165 * size, 0.14 * size]),
			egg(bone, add(from, [-0.05, 0.07, 0.03], size), [0.1 * size, 0.1 * size, 0.1 * size]),
			egg(bone, add(from, [0.06, 0.06, 0.02], size), [0.1 * size, 0.1 * size, 0.1 * size]),
			...more
		],
		melt: 0.05
	}
}

// What of its parts hangs on these bones, by their number in the list. A part without any is left out.
function partsOn(clay: BeastOptions, isOn: (bone: number) => boolean) {
	return pipe(
		clay.parts,
		Array.map((part, n) => {
			const lumps = Array.filter(part.lumps, lump => isOn(lump.bone))
			return Array.some(lumps, lump => lump.cut !== true)
				? Option.some({n, part: {...part, lumps, skin: field(lumps, clay.rest, part.melt)} satisfies Part})
				: Option.none()
		}),
		Array.getSomes
	)
}

// Where the skin is under a point of the bone's plane, if there is any.
function under(skin: Field, frame: Frame, side: number, point: PlanePoint) {
	const down = turn(frame, 0, 0, -side)
	const p = Array.reduce(Array.range(1, 70), at(frame, point[0], point[1], 0.8 * side), ray =>
		add(ray, down, skin.distance(ray) * 0.85)
	)
	function slope(e: Vector) {
		return skin.distance(add(p, e)) - skin.distance(sub(p, e))
	}
	return Math.abs(skin.distance(p)) > 0.02
		? Option.none()
		: Option.some({n: normal([slope([0.01, 0, 0]), slope([0, 0.01, 0]), slope([0, 0, 0.01])]), p} satisfies SurfaceHit)
}

// A face on its part, only where there is something to paint on.
function paint(shape: Shape, skin: Field, face: FaceOptions, options: {readonly bone: number; readonly frame: Frame}) {
	function cast(point: PlanePoint) {
		return under(skin, options.frame, face.isBehind === true ? -1 : 1, point)
	}
	for (const mark of face.marks) {
		const points = Array.filter(mark.points, point => Option.isSome(cast(point)))
		pipe(
			points,
			Array.head,
			Option.flatMap(cast),
			Option.filter(() => points.length > 2),
			Option.map(first =>
				shape.paint(
					Array.map(points, point => [point[1], point[0]] satisfies PlanePoint),
					mark.colour,
					(y, x) => Option.getOrElse(cast([x, y]), Function.constant(first)),
					[[options.bone, 1]],
					mark.lift
				)
			)
		)
	}
}

// All of it, or what hangs on one bone, with its painted faces. `bone` is the number its corners get.
function model(shape: Shape, clay: BeastOptions, isOn: (bone: number) => boolean, bone: (bone: number) => number) {
	for (const one of partsOn(clay, isOn)) {
		shape.skin(one.part.skin, one.part.cell, one.part.colour, {
			...one.part.look,
			bones: p => Array.map(one.part.skin.weights(p), weight => Tuple.make(bone(weight[0]), weight[1]))
		})
	}
	for (const one of partsOn(clay, isOn)) {
		for (const face of clay.faces) {
			if (face.part === one.n && isOn(face.bone)) {
				paint(shape, one.part.skin, face, {bone: bone(face.bone), frame: clay.rest[face.bone] ?? IDENTITY_FRAME})
			}
		}
	}
	return shape
}

function deepest(parts: readonly Part[], p: Vector) {
	return Array.reduce(parts, {colour: 0, distance: 1e9}, (best, part) => {
		const distance = part.skin.distance(p)
		return distance < best.distance ? {colour: part.look?.pick?.(p, [0, 1, 0]) ?? part.colour, distance} : best
	})
}

// Points inside the clay, each on the bone of a lump it lies in.
function seeds(clay: BeastOptions, parts: readonly Part[]) {
	const rnd = rng(5)
	const lumps = Array.flatMap(parts, part => Array.filter(part.lumps, lump => lump.cut !== true))
	const found = new GrowList<Seed>()
	const tried = {n: 0}
	while (tried.n < TRIES) {
		tried.n += 1
		const lump = lumps[Math.floor(rnd() * lumps.length)]
		if (Predicate.isUndefined(lump) || found.length >= clay.pieces.most) break
		const [x, y, z] = lump.kind === 'egg' ? lump.c : add(lump.a, sub(lump.b, lump.a), rnd())
		const wide = lump.kind === 'egg' ? Array.min(lump.r, Order.Number) * 0.6 : Number.min(lump.ra, lump.rb) * 0.5
		const p = at(
			clay.rest[lump.bone] ?? IDENTITY_FRAME,
			x + (rnd() - 0.5) * wide,
			y + (rnd() - 0.5) * wide,
			z + (rnd() - 0.5) * wide
		)
		const apart = clay.pieces.apart * (1 - clamp((tried.n - CLOSER) / (TRIES - CLOSER), 0, 1) * 0.7)
		if (
			Array.countBy(found.items, seed => seed.bone === lump.bone) < (clay.pieces.each?.(lump.bone) ?? TRIES) &&
			Array.every(found.items, seed => Math.hypot(...sub(p, seed.p)) >= apart) &&
			deepest(parts, p).distance <= -0.008
		) {
			found.add({bone: lump.bone, p})
		}
	}
	return found.items
}

// The chunk round one of these points, cut where it is as far to the next.
function cut(
	shape: Shape,
	parts: readonly Part[],
	all: readonly Seed[],
	one: {readonly n: number; readonly wide: number}
) {
	const centre = all[one.n]?.p ?? [0, 0, 0]
	const walls = pipe(
		all,
		Array.map(seed => {
			const out = sub(seed.p, centre)
			return {long: Math.hypot(...out), middle: scale(add(centre, seed.p), 0.5), out}
		}),
		Array.filter(wall => wall.long > 0 && wall.long < one.wide * 2)
	)
	shape.skin(
		{
			box: [sub(centre, [one.wide, one.wide, one.wide]), add(centre, [one.wide, one.wide, one.wide])],
			distance: p =>
				pipe(
					Array.reduce(walls, -1e9, (most, wall) => Number.max(most, dot(sub(p, wall.middle), wall.out) / wall.long)),
					// Broken clay is rough.
					Number.sum(0.01 + 0.012 * Math.sin(p[0] * 31 + one.n) * Math.sin(p[1] * 27) * Math.sin(p[2] * 29)),
					Number.max(deepest(parts, p).distance),
					Number.max(Math.hypot(...sub(p, centre)) - one.wide)
				),
			weights: () => [[one.n, 1]]
		},
		Number.max(0.036, one.wide / 11),
		0,
		{
			pick: p => {
				const hit = deepest(parts, p)
				return hit.distance < -0.02 ? PAINT.inside : hit.colour
			}
		}
	)
}

// The same giant in pieces: real chunks with an inside, each on the bone it came from.
function rubble(clay: BeastOptions) {
	const shape = new Shape('rubble', 29)
	const solid = clay.whole ?? []
	const blocks = HashSet.fromIterable(solid)
	const parts = Array.map(
		partsOn(clay, bone => !HashSet.has(blocks, bone)),
		Struct.get('part')
	)
	const all = seeds(clay, parts)
	// What was made since then is one piece, counted from its middle.
	function off(from: number) {
		const piece = shape.recenterFrom(from)
		return Array.map([...piece.mean, piece.radius], value => Number.round(value, 3))
	}
	const chunks = Array.flatMap(all, (_, n) => {
		const from: number = shape.vertexCount
		cut(shape, parts, all, {n, wide: Number.min(0.62, clay.pieces.apart * 1.7)})
		return off(from)
	})
	const heads = Array.flatMap(solid, (bone, n) => {
		const from: number = shape.vertexCount
		model(shape, clay, one => one === bone, Function.constant(all.length + n))
		return off(from)
	})
	shape.centres = Option.some([...chunks, ...heads])
	shape.bones = Option.some([...Array.map(all, Struct.get('bone')), ...solid])
	return shape
}

export function beast(name: SculptureName, make: () => BeastOptions) {
	return {
		name,
		shapes: {
			rubble: () => rubble(make()),
			whole: () => model(new Shape('whole', 23), make(), Function.constTrue, Function.identity)
		}
	} satisfies Sculpture
}
