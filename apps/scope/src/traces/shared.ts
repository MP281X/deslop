import {Array, Boolean, Duration, Number, Option, Order, Record, Schema, Struct, pipe} from 'effect'

import {TraceSpan, spanKey} from '#telemetry/contract.ts'
import type {SpanLocator} from '#telemetry/contract.ts'

type SpanNode = typeof SpanNode.Type
export const SpanNode = Schema.Struct(Struct.pick(TraceSpan.fields, ['depth', 'parent', 'spanId', 'traceId']))

type SpanDirection = typeof SpanDirection.Type
export const SpanDirection = Schema.Literals(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'])

// Use trace order, not the packed lanes, for peers at the same depth.
export function spanInDirection(spans: readonly SpanNode[], key: string, direction: SpanDirection) {
	return pipe(
		spans,
		Array.findFirst(item => spanKey(item) === key),
		Option.flatMap(current => {
			if (direction === 'ArrowUp') {
				return Option.flatMap(current.parent, parent =>
					Array.findFirst(spans, item => spanKey(item) === spanKey(parent))
				)
			}
			if (direction === 'ArrowDown') {
				return Array.findFirst(spans, item => Option.exists(item.parent, parent => spanKey(parent) === key))
			}
			const peers = Array.filter(spans, item => item.depth === current.depth)
			return pipe(
				peers,
				Array.findFirstIndex(item => item === current),
				Option.flatMap(index =>
					Array.get(
						peers,
						Boolean.match(direction === 'ArrowLeft', {onFalse: () => index + 1, onTrue: () => index - 1})
					)
				)
			)
		})
	)
}

export type FlameSpan = SpanLocator & {depth: number; durationMs: Duration.Duration; offsetMs: Duration.Duration}

type Interval = {end: Duration.Duration; start: Duration.Duration}
type Lane = readonly Interval[]

function byStart<T extends FlameSpan>() {
	return pipe(
		Duration.Order,
		Order.mapInput((span: T) => span.offsetMs),
		Order.combine(Order.mapInput(Order.flip(Duration.Order), (span: T) => span.durationMs))
	)
}

// A zero-length extent occupies its instant, so it collides with an interval ending there.
function collides(extent: Interval, interval: Interval) {
	if (Duration.isZero(Duration.subtract(extent.end, extent.start))) {
		return (
			Duration.isLessThanOrEqualTo(interval.start, extent.start) &&
			Duration.isLessThanOrEqualTo(extent.start, interval.end)
		)
	}
	return Duration.isLessThan(extent.start, interval.end) && Duration.isLessThan(interval.start, extent.end)
}

// The time a span's label takes before its start and after its end.
export type Reservation = {after: Duration.Duration; before: Duration.Duration}

function extentOf(span: FlameSpan, reservations: Record<string, Reservation>) {
	const reservation = pipe(
		reservations,
		Record.get(spanKey(span)),
		Option.getOrElse(() => ({after: Duration.zero, before: Duration.zero}))
	)
	return {
		end: Duration.sum(span.offsetMs, Duration.sum(span.durationMs, reservation.after)),
		start: Duration.max(Duration.zero, Duration.subtract(span.offsetMs, reservation.before))
	}
}

// Labels reserve time in the same lane so later bars cannot cover them.
export function lanesOf<T extends FlameSpan>(spans: readonly T[], reservations: Record<string, Reservation> = {}) {
	const root = Array.findFirst(spans, span => span.depth === 0)
	const jobs = pipe(
		spans,
		Array.filter(span => span.depth === 1),
		Array.sort(byStart<T>())
	)
	const rest = pipe(
		spans,
		Array.filter(span => span.depth > 1 || (span.depth === 0 && !Option.contains(root, span))),
		Array.sort(byStart<T>())
	)
	const initial = Array.appendAll(Option.toArray(root), jobs)
	const [, placed] = Array.mapAccum(
		rest,
		Array.map<T[], Lane>(initial, span => Array.make(extentOf(span, reservations))),
		(existing, span) => {
			const extent = extentOf(span, reservations)
			return pipe(
				existing,
				Array.findFirstIndex(lane => Array.every(lane, interval => !collides(extent, interval))),
				Option.match({
					onNone: () => [Array.append(existing, Array.make(extent)), {lane: existing.length, span}] as const,
					onSome: lane =>
						[
							Array.map(existing, (current, index) => {
								if (index === lane) return Array.append(current, extent)
								return current
							}),
							{lane, span}
						] as const
				})
			)
		}
	)
	return pipe(
		initial,
		Array.map((span, lane) => ({lane, span})),
		Array.appendAll(placed)
	)
}

// A drawn mark in px: its lane and the extent of its bar and any label after it.
export type FlameMark = {lane: number; left: number; right: number}

// Where two neighbours in a lane split the taps between them: halfway across the free time between them, or, where their 2px minimums overlap, halfway between their centres.
function boundary(first: FlameMark, second: FlameMark) {
	if (first.right <= second.left) return (first.right + second.left) / 2
	return (first.left + first.right + second.left + second.right) / 4
}

// Each mark's tap area, in the marks' order: its own extent, widened to `minimum` px into the free time around it in its lane, never past the boundary with a neighbour in that lane nor outside the graph's `width`, so a small mark is easier to hit without taking its neighbour's taps.
export function hitAreasOf(marks: readonly FlameMark[], width: number, minimum: number) {
	return Array.map(marks, mark => {
		const lane = Array.filter(marks, other => other !== mark && other.lane === mark.lane)
		const before = pipe(
			lane,
			Array.filter(other => other.left < mark.left),
			Array.map(other => boundary(other, mark)),
			Array.reduce(0, Number.max)
		)
		const after = pipe(
			lane,
			Array.filter(other => other.left > mark.left),
			Array.map(other => boundary(mark, other)),
			Array.reduce(width, Number.min)
		)
		const start = Number.max(0, before)
		const end = Number.min(width, after)
		const spare = Number.max(0, minimum - (mark.right - mark.left)) / 2
		const left = Number.max(start, Number.min(mark.left - spare, end - minimum))
		return {left, width: Number.max(0, Number.min(end, Number.max(mark.right + spare, left + minimum)) - left)}
	})
}
