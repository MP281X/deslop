// Lines through points in time: smooth ones, steady ones that never overshoot, and the smoothing of a recording.
import {Array, Number, Tuple, pipe} from 'effect'

import {clamp, lerp} from '#rules/math.ts'

// A moment, then what is there.
export type Points = Array.NonEmptyReadonlyArray<readonly [number, ...(readonly number[])]>

function read(list: readonly number[], index: number) {
	return list[index] ?? 0
}

function gaps(list: readonly number[]) {
	return pipe(
		list,
		Array.drop(1),
		Array.zipWith(list, (after, before) => after - before)
	)
}

// Goes through each point with the slope it has there.
function curve(x: readonly number[], y: readonly number[], slopes: readonly number[]) {
	const last = x.length - 2
	return (at: number) => {
		const from = clamp(Number.decrement(Array.countBy(x, one => one <= at)), 0, last)
		const long = read(x, Number.increment(from)) - read(x, from)
		const by = (at - read(x, from)) / long
		const rise = read(y, Number.increment(from)) - read(y, from)
		const here = read(slopes, from) * long
		const next = read(slopes, Number.increment(from)) * long
		return read(y, from) + by * (here + by * (3 * rise - 2 * here - next + by * (here + next - 2 * rise)))
	}
}

// A cubic whose bend is continuous too; its first two and its last two pieces are one curve each.
function smoothSlopes(x: readonly number[], y: readonly number[]) {
	const wide = gaps(x)
	const steep = Array.zipWith(gaps(y), wide, (rise, long) => rise / long)
	const last = Number.decrement(x.length)
	function end(near: number, next: number) {
		const both = read(wide, near) + read(wide, next)
		return {
			about: read(wide, next),
			beside: both,
			is:
				((read(wide, near) + 2 * both) * read(wide, next) * read(steep, near) +
					read(wide, near) ** 2 * read(steep, next)) /
				both
		}
	}
	const start = end(0, 1)
	const stop = end(Number.decrement(last), last - 2)
	const [final, forward] = Array.mapAccum(
		Array.range(1, Number.decrement(last)),
		{next: start.beside / start.about, value: start.is / start.about},
		(before, index) => {
			const left = read(wide, Number.decrement(index))
			const right = read(wide, index)
			const about = 2 * (left + right) - right * before.next
			const is = 3 * (right * read(steep, Number.decrement(index)) + left * read(steep, index))
			const row = {next: left / about, value: (is - right * before.value) / about}
			return Tuple.make(row, row)
		}
	)
	const closing = (stop.is - stop.beside * final.value) / (stop.about - stop.beside * final.next)
	return pipe(
		[{next: start.beside / start.about, value: start.is / start.about}, ...forward],
		Array.reverse,
		Array.scan(closing, (after, row) => row.value - row.next * after),
		Array.reverse
	)
}

// Level at each peak and valley, and never steeper than the points around it.
function steadySlopes(x: readonly number[], y: readonly number[]) {
	const wide = gaps(x)
	const steep = Array.zipWith(gaps(y), wide, (rise, long) => rise / long)
	if (steep.length === 1) return [read(steep, 0), read(steep, 0)]
	function end(near: number, next: number) {
		const m = read(steep, near)
		const n = read(steep, next)
		const both = read(wide, near) + read(wide, next)
		const slope = ((read(wide, near) + both) * m - read(wide, near) * n) / both
		if (Math.sign(slope) !== Math.sign(m)) return 0
		return Math.sign(m) !== Math.sign(n) && Math.abs(slope) > 3 * Math.abs(m) ? 3 * m : slope
	}
	const last = Number.decrement(steep.length)
	const middle = Array.map(Array.range(1, last), index => {
		const before = read(steep, Number.decrement(index))
		const after = read(steep, index)
		if (before * after <= 0) return 0
		const heavy = 2 * read(wide, index) + read(wide, Number.decrement(index))
		const light = read(wide, index) + 2 * read(wide, Number.decrement(index))
		return (heavy + light) / (heavy / before + light / after)
	})
	return [end(0, 1), ...middle, end(last, Number.decrement(last))]
}

export function smoothLine(x: readonly number[], y: readonly number[]) {
	return curve(x, y, smoothSlopes(x, y))
}

// What is there at any moment, never beyond the points unless it is smooth; `part` says which of the values.
export function through(points: Points, options: {readonly isSmooth?: boolean} = {}) {
	const x = Array.map(points, row => row[0])
	const lines = pipe(
		points[0],
		Array.drop(1),
		Array.map((_first, index) => {
			const y = Array.map(points, row => row[Number.increment(index)] ?? 0)
			return curve(x, y, options.isSmooth === true ? smoothSlopes(x, y) : steadySlopes(x, y))
		})
	)
	return (at: number, part = 0) => lines[part]?.(at) ?? 0
}

// Evens out a list over so many of its steps, as if a mirror stood at both ends.
export function blurred(list: readonly number[], width: number) {
	const reach = Math.floor(4 * width + 0.5)
	const weights = Array.map(Array.range(-reach, reach), step => Math.exp((-0.5 * step * step) / (width * width)))
	const whole = Number.sumAll(weights)
	const mirrored = [...Array.reverse(Array.take(list, reach)), ...list, ...Array.reverse(Array.takeRight(list, reach))]
	return Array.map(list, (_value, index) =>
		Array.reduce(weights, 0, (sum, weight, step) => sum + (weight / whole) * read(mirrored, index + step))
	)
}

// So many moments from 0 to the end, evenly.
export function evenly(count: number, end = 1) {
	return Array.makeBy(count, index => lerp(0, end, index / Number.decrement(count)))
}
