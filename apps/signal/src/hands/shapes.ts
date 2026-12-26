// Brush marks as outlines, each a little unsteady like a hand.
import {Array, MutableHashMap, Number, Option, Record, Schema, Tuple, pipe} from 'effect'

import file from './spines.json' with {type: 'json'}

import {clamp, forRange, nextDice, shown} from '#rules/math.ts'

const STEPS = 30

export type Shape = typeof Shape.Type
const Shape = Schema.Literals(['dodge', 'hit', 'jump', 'ring', 'splash', 'stroke'])

// Where the middle of a stroke runs in a square of 256, with the weight of the hand at each point.
const Spine = Schema.Array(Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]))

// Both edges of a stroke at one step, in halves of the square.
type Edges = readonly [leftX: number, leftY: number, rightX: number, rightY: number]
export type Point = readonly [x: number, y: number]

export class Dice {
	private value: number

	constructor(seed: number) {
		this.value = seed
	}

	roll() {
		this.value = nextDice(this.value)
		return shown(this.value)
	}
}

// Smoothly through the points of a spine, a share of the way from one to the next.
function curve(spine: typeof Spine.Type, index: number, axis: number, share: number) {
	const last = Number.decrement(spine.length)
	const a = spine[clamp(Number.decrement(index), 0, last)]?.[axis] ?? 0
	const b = spine[index]?.[axis] ?? 0
	const c = spine[Number.increment(index)]?.[axis] ?? 0
	const d = spine[clamp(index + 2, 0, last)]?.[axis] ?? 0
	return (
		0.5 * (2 * b + (c - a) * share + (2 * a - 5 * b + 4 * c - d) * share * share + (3 * b - a - 3 * c + d) * share ** 3)
	)
}

export type PlaceOptions = {
	// Which part of the mark is there, from 0 to 1.
	readonly from?: number
	readonly tall?: number
	readonly to?: number
	readonly turn?: number
	// Half its size, in points.
	readonly wide: number
	readonly x: number
	readonly y: number
}

// Closed through the middle of every side, so no corner shows.
function close(path: Path2D, points: readonly Point[]) {
	const last = points[Number.decrement(points.length)] ?? [0, 0]
	const first = points[0] ?? last
	path.moveTo((last[0] + first[0]) / 2, (last[1] + first[1]) / 2)
	forRange(0, points.length, index => {
		const here = points[index] ?? first
		const next = points[Number.increment(index) % points.length] ?? first
		path.quadraticCurveTo(here[0], here[1], (here[0] + next[0]) / 2, (here[1] + next[1]) / 2)
	})
	path.closePath()
}

// The marks of one pair of thumbs. Those that never change their form are made once.
export class Shapes {
	private readonly kept = MutableHashMap.empty<string, Path2D>()
	private readonly lines = Record.map(
		// oxlint-disable-next-line effecttsgo/schema-sync -- This file is part of the code, and a thumb must not wait for its marks.
		Schema.decodeUnknownSync(Schema.Record(Shape, Schema.Array(Spine)))(file),
		strokes =>
			Array.map(strokes, (spine, stroke) => {
				// Both edges sway a little from step to step.
				const dice = new Dice(stroke * 7 + 3)
				const middle = Array.map(Array.range(0, STEPS), step => {
					const at = (step / STEPS) * Number.decrement(spine.length)
					const index = Number.min(spine.length - 2, Math.floor(at))
					return Tuple.make(
						curve(spine, index, 0, at - index),
						curve(spine, index, 1, at - index),
						curve(spine, index, 2, at - index)
					)
				})
				return Array.mapAccum(middle, {left: 0, right: 0}, (sway, here, step) => {
					const before = middle[Number.decrement(step)] ?? here
					const after = middle[Number.increment(step)] ?? here
					const far = Number.max(0.001, Math.hypot(after[0] - before[0], after[1] - before[1]))
					const half = Number.max(1, here[2] / 2)
					const left = sway.left * 0.6 + (dice.roll() - 0.5) * 0.42
					const right = sway.right * 0.5 + (dice.roll() - 0.5) * 0.42
					const x = (before[1] - after[1]) / far
					const y = (after[0] - before[0]) / far
					const edges = [
						Number.decrement((here[0] + x * half * (1 + left)) / 128),
						Number.decrement((here[1] + y * half * (1 + left)) / 128),
						Number.decrement((here[0] - x * half * (1 + right)) / 128),
						Number.decrement((here[1] - y * half * (1 + right)) / 128)
					] satisfies Edges
					return Tuple.make({left, right}, edges)
				})[1]
			})
	)

	path(shape: Shape, at: PlaceOptions) {
		const path = new Path2D()
		const strokes = this.lines[shape]
		const cos = Math.cos(at.turn ?? 0)
		const sin = Math.sin(at.turn ?? 0)
		const tall = at.tall ?? at.wide
		forRange(0, strokes.length, index => {
			const from = Number.round(clamp((at.from ?? 0) * strokes.length - index) * STEPS, 0)
			const to = Number.round(clamp((at.to ?? 1) * strokes.length - index) * STEPS, 0)
			if (to <= from) return
			const there = pipe(strokes[index] ?? [], Array.drop(from), Array.take(Number.increment(to - from)))
			close(
				path,
				Array.map(
					[
						...Array.map(there, edges => Tuple.make(edges[0] * at.wide, edges[1] * tall)),
						...pipe(
							there,
							Array.reverse,
							Array.map(edges => Tuple.make(edges[2] * at.wide, edges[3] * tall))
						)
					],
					point => Tuple.make(at.x + point[0] * cos - point[1] * sin, at.y + point[0] * sin + point[1] * cos)
				)
			)
		})
		return path
	}

	fixed(shape: Shape, at: PlaceOptions) {
		const key = Array.join([shape, `${at.x}`, `${at.y}`, `${at.wide}`, `${at.turn ?? 0}`], ' ')
		return pipe(
			this.kept,
			MutableHashMap.get(key),
			Option.getOrElse(() => {
				const path = this.path(shape, at)
				MutableHashMap.set(this.kept, key, path)
				return path
			})
		)
	}

	// One stroke of the brush between two points.
	trail(from: Point, to: Point, how: {readonly from?: number; readonly to?: number; readonly weight: number}) {
		const x = to[0] - from[0]
		const y = to[1] - from[1]
		return this.path('stroke', {
			from: how.from ?? 0,
			tall: how.weight * 2.4,
			to: how.to ?? 1,
			turn: Math.atan2(y, x),
			wide: Math.hypot(x, y) / 2 + how.weight * 0.5,
			x: (from[0] + to[0]) / 2,
			y: (from[1] + to[1]) / 2
		})
	}
}
