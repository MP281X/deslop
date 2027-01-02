// The ways over a river: an arch of stone where the old gates stood, else two iron hoops to throw across at.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import {exactCos, exactHypot, exactSin} from './exact.ts'
import {STEP_HEIGHT, gripOn} from './land.ts'
import {forRange, larger} from './math.ts'
import type {Flat} from './math.ts'
import {LOW_BEND, ROPE, shoulderOf} from './passage.ts'
import {makeBox} from './solid.ts'
import {feature} from './structures.ts'
import type {Feature} from './structures.ts'
import {FIELD} from './survey.ts'
import {Vec} from './vector.ts'
import {distanceToRoad} from './watershed.ts'
import type {Leg, Watershed} from './watershed.ts'

// A bank may rise across a tread even when its centre is clear.
// Check the full block, including its rotated ends, against both surfaces.
function deckLevel(land: Watershed, at: Vec, angle: number, block: {readonly half: number; readonly width: number}) {
	const cos = exactCos(angle)
	const sin = exactSin(angle)
	const high = {y: -Infinity}
	for (const along of [-block.half, 0, block.half]) {
		forRange(-5, 6, k => {
			const side = (k * block.width) / 5
			const u = at.x + along * cos - side * sin
			const v = at.z + along * sin + side * cos
			high.y = larger(high.y, larger(land.read(u, v, 'bed'), land.read(u, v, 'water')))
		})
	}
	return high.y + 0.09
}

// A straight way over the water: through where, and in which direction.
type Line = Flat & {
	readonly angle: number
	readonly cos: number
	// Of what is built there.
	readonly seed: number
	readonly sin: number
	readonly water: number
}

// A single arch at the old gates. Each voussoir is a walkable solid;
// below the deck, the intrados rises more steeply than the paving.
function gate(land: Watershed, line: Line, from: Vec, to: Vec) {
	const length = from.distance(to)
	const n = Math.ceil(length / 0.52)
	const half = exactHypot(to.x - from.x, to.z - from.z) / (2 * n) + 0.003
	const width = 1.24
	const blocks = Array.makeBy(n, index => {
		const t = (index + 0.5) / n
		const point = new Vec().between(from, to, t)
		const high = deckLevel(land, point, line.angle, {half, width})
		const arc = 4 * t * (1 - t)
		const top = larger(high, point.y + 0.08 + arc * 0.94)
		const stone = makeBox({
			a: line.angle,
			hx: half,
			hz: width,
			name: 'causeway',
			x: point.x,
			y0: top - 0.38 - 1.6 * (1 - arc) ** 2,
			y1: top,
			z: point.z
		})
		return feature(stone, line.seed)
	})
	if (
		!Array.every(
			blocks,
			(block, k) =>
				Math.abs(block.solid.y1 - (blocks[Number.decrement(k)]?.solid.y1 ?? from.y)) <= STEP_HEIGHT &&
				(k !== Number.decrement(n) || Math.abs(block.solid.y1 - to.y) <= STEP_HEIGHT)
		)
	) {
		return []
	}
	const columns = Array.flatMap([from, to], foot =>
		Array.map([-1, 1], sign => {
			const x = foot.x - 1.69 * sign * line.sin
			const z = foot.z + 1.69 * sign * line.cos
			const column = makeBox({
				a: line.angle,
				hx: 0.4,
				hz: 0.4,
				name: 'column',
				x,
				y0: Number.decrement(land.read(x, z, 'bed')),
				y1: foot.y + 3.6 + sign * line.seed,
				z
			})
			return feature(column, line.seed)
		})
	)
	return [...blocks, ...columns]
}

// With the room a landing takes on either side.
function isWithin(value: number, field: number) {
	return Math.floor((value - 2.45) / FIELD) === field && Math.floor((value + 2.45) / FIELD) === field
}

// The nearest dry landing on one side. Both stay inside the field of the water: its neighbours grow their trees without
// asking what crosses the border.
function bank(land: Watershed, line: Line, sign: number) {
	return Option.getOrUndefined(
		Array.findFirst(Array.range(3, 10), r => {
			const u = line.x + sign * line.cos * r
			const v = line.z + sign * line.sin * r
			if (
				!isWithin(u, Math.floor(line.x / FIELD)) ||
				!isWithin(v, Math.floor(line.z / FIELD)) ||
				!land.clear(u, v, 0.86)
			) {
				return Option.none()
			}
			const y = land.read(u, v, 'bed')
			return y > line.water + 0.24 && y < line.water + 5 ? Option.some(new Vec(u, y, v)) : Option.none()
		})
	)
}

// An iron hoop on a short pier beside the landing `to`, for whoever throws from the other bank.
function anchor(land: Watershed, line: Line, way: {readonly from: Vec; readonly sign: number; readonly to: Vec}) {
	const x = way.to.x - way.sign * line.sin * 1.35
	const z = way.to.z + way.sign * line.cos * 1.35
	const y = land.read(x, z, 'bed')
	if (y < land.read(x, z, 'water') + 0.25 || Math.abs(y - way.to.y) > 0.48) return Option.none()
	const solid = makeBox({
		a: line.angle,
		hx: 0.31,
		hz: 0.31,
		name: 'anchor',
		stand: false,
		x,
		y0: y - 1.6,
		// The same lip must be high enough to bite from the uphill bank.
		y1: larger(y + 1.96, way.from.y + 1.7),
		z
	})
	const out = new Vec(way.sign * line.cos, 0, way.sign * line.sin)
	const at = gripOn(solid, out)
	if (at.distance(way.from) > ROPE.hold - 0.25 || !land.clears(shoulderOf(way.from, new Vec()), at, 0)) {
		return Option.none()
	}
	return Option.some(feature(solid, line.seed, Option.some({at, out, to: way.to})))
}

function over(land: Watershed, line: Line, options: {readonly gated: boolean}) {
	const left = bank(land, line, -1)
	const right = bank(land, line, 1)
	if (Predicate.isUndefined(left) || Predicate.isUndefined(right)) return []
	const slope = Math.abs(left.y - right.y)
	// Leave room for the shoulders and the rope (on opposite sides
	// of the flight line), in both directions. Reserve it before trees.
	if (slope > 2.8 || !land.clears(left, right, LOW_BEND + slope * 0.5)) return []
	const arch = options.gated && left.distance(right) > 9 ? gate(land, line, left, right) : Array.empty<Feature>()
	if (Array.isArrayNonEmpty(arch)) return arch
	const pair = Array.getSomes([
		anchor(land, line, {from: right, sign: 1, to: left}),
		anchor(land, line, {from: left, sign: -1, to: right})
	])
	return pair.length === 2 ? pair : []
}

// The first of six directions, from `angle` on, in which one can cross the water there.
export function crossing(
	land: Watershed,
	at: {readonly angle: number; readonly x: number; readonly z: number},
	seed: number,
	options: {readonly gated: boolean; readonly roads: readonly Leg[]}
) {
	const bed = land.read(at.x, at.z, 'bed')
	const water = land.read(at.x, at.z, 'water')
	if (water < bed + 0.18 || water - bed > 2.6 || water < 0.3) return []
	return pipe(
		Array.range(0, 5),
		Array.findFirst(k => {
			const angle = at.angle + (k * Math.PI) / 6
			return Option.liftPredicate(
				over(land, {angle, cos: exactCos(angle), seed, sin: exactSin(angle), water, x: at.x, z: at.z}, options),
				span =>
					Array.isReadonlyArrayNonEmpty(span) &&
					Array.every(
						span,
						item =>
							item.solid.name !== 'anchor' ||
							distanceToRoad(options.roads, item.solid.centre.x, item.solid.centre.z) > 1.45
					)
			)
		}),
		Option.getOrElse(() => Array.empty<Feature>())
	)
}
