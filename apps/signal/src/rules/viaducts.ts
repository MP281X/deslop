// Where a road stands too high over a river to come down and wade it: a stone bridge on piers, as long as that bend of
// the road. The valley under it stays open.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import {exactHypot} from './exact.ts'
import {Facing, Frame, Mason} from './mason.ts'
import {forRange, larger, smaller} from './math.ts'
import type {Flat} from './math.ts'
import {FIELD} from './survey.ts'
import type {Leg, Watershed} from './watershed.ts'

const HALF = 2.2
const ARCH = 4.2
const PAVING = 0.3
// What a foot climbs without a jump, with some to spare.
const RISER = 0.3

function rail(
	m: Mason,
	of: {readonly from: number; readonly high: number; readonly low: number; readonly side: number; readonly wide: number}
) {
	const v = of.side * (HALF - 0.15)
	const size = [of.wide, of.high - of.low, 0.3] as const
	m.put('parapet', {u: of.from + of.wide / 2, v, y: of.low}, of.side < 0 ? Facing.Down : Facing.Up, size)
	m.solid({u0: of.from, u1: of.from + of.wide, v0: v - 0.15, v1: v + 0.15, y0: of.low, y1: of.high}, 'parapet')
}

function otherEnd(next: Leg, at: Flat) {
	const last = {x: next.x + next.dx, z: next.z + next.dz}
	if (exactHypot(next.x - at.x, next.z - at.z) < 0.5) return last
	if (exactHypot(last.x - at.x, last.z - at.z) < 0.5) return next
	return undefined
}

// The rail outside a bend runs on until it meets that of the next bridge.
function corner(
	m: Mason,
	leg: Leg,
	end: {readonly ahead: number; readonly roads: readonly Leg[]; readonly u: number; readonly y: number}
) {
	const trim = {left: 0, right: 0}
	const at = {x: m.frame.east(end.u, 0), z: m.frame.south(end.u, 0)}
	Array.forEach(end.roads, next => {
		if (next === leg) return
		const far = otherEnd(next, at)
		if (Predicate.isUndefined(far)) return
		const v = m.frame.up(far.x, far.z)
		const on = (m.frame.along(far.x, far.z) - end.u) * end.ahead
		if (Math.abs(v) < 0.5) return
		const reach = (HALF * Math.abs(v)) / (exactHypot(on, v) + on)
		const wide = reach + 0.1
		// At a hairpin the inner rail would run across the other deck.
		// Join the two inner edges at their intersection instead.
		// An unrailed approach needs that opening too, but no
		// extension across the bare road on the opposite side.
		if (wide > 3 || Option.isNone(next.spans)) {
			if (v < 0) trim.left = larger(trim.left, reach)
			else trim.right = larger(trim.right, reach)
			return
		}
		rail(m, {
			from: end.ahead < 0 ? end.u - wide : end.u,
			high: end.y + 0.9,
			low: end.y - 0.4,
			side: v < 0 ? 1 : -1,
			wide
		})
	})
	return (side: number) => (side < 0 ? trim.left : trim.right)
}

function build(
	land: Watershed,
	leg: Leg,
	cell: {readonly i: number; readonly j: number; readonly roads: readonly Leg[]}
) {
	const length = exactHypot(leg.dx, leg.dz)
	const m = new Mason(new Frame(leg, {x: -leg.dz / length, z: leg.dx / length}), [
		Math.floor(leg.x),
		Math.floor(leg.z),
		land.seed + 7000
	])
	const n = larger(Math.ceil(length / 2.4), Math.ceil(Math.abs(leg.dy) / RISER))
	const step = length / n
	function top(k: number) {
		return leg.y + (leg.dy * (k + 0.5)) / n + 0.05
	}
	const bays = larger(2, Number.round(length / 6.4, 0))
	const bay = length / bays
	// The arch lies under the lowest tread it carries.
	function crown(k: number) {
		const first = Math.floor((k * bay) / step + 0.01)
		const last = smaller(n, Math.ceil((Number.increment(k) * bay) / step - 0.01))
		return smaller(top(first), top(Number.decrement(last))) - PAVING
	}
	forRange(0, n, k => {
		const u0 = k * step
		const under = crown(smaller(Number.decrement(bays), Math.floor((u0 + step / 2) / bay)))
		m.put('flags', {u: u0 + step / 2, v: 0, y: top(k) - PAVING}, Facing.Up, [step, PAVING, HALF * 2])
		if (top(k) - PAVING > under) {
			m.put('pier', {u: u0 + step / 2, v: 0, y: under}, Facing.Down, [step, top(k) - PAVING - under, HALF * 2 - 0.1])
		}
		m.solid({u0: u0 - 0.002, u1: u0 + step + 0.002, v0: -HALF, v1: HALF, y0: under - 0.1, y1: top(k)}, 'span')
	})
	forRange(0, bays, k => {
		const high = crown(k)
		m.put('span', {u: (k + 0.5) * bay, v: 0, y: high - ARCH}, Facing.Down, [bay, ARCH, HALF * 2])
		m.solid({u0: k * bay, u1: Number.increment(k) * bay, v0: -HALF, v1: HALF, y0: high - 0.7, y1: high}, 'span')
	})
	// Where two bridges meet in a bend they share the pier under it: it is the first one's.
	const joint = {
		first: Option.exists(leg.spans, open => open.from < 0) ? 1 : 0,
		last: Option.exists(leg.spans, open => open.to > length) ? length : length - 1.6
	}
	forRange(joint.first, Number.increment(bays), k => {
		// The outer ones stand before the end of the bank.
		const u = Number.clamp(k * bay, {maximum: joint.last, minimum: 1.6})
		const high = smaller(crown(larger(0, Number.decrement(k))), crown(smaller(Number.decrement(bays), k))) - 0.7
		const low =
			Array.reduce([-HALF, 0, HALF], Infinity, (least, v) =>
				smaller(least, land.read(m.frame.east(u, v), m.frame.south(u, v), 'bed'))
			) - 0.8
		if (high - low < 1) return
		// Tall piers are built in drums.
		const drums = Math.ceil((high - low) / 4.5)
		const drum = (high - low) / drums
		forRange(0, drums, q => m.put('pier', {u, v: 0, y: low + q * drum}, Facing.Down, [1.7, drum, HALF * 2 + 0.2]))
		m.solid({u0: u - 0.85, u1: u + 0.85, v0: -HALF - 0.1, v1: HALF + 0.1, y0: low, y1: high}, 'pier')
	})
	// Where it rests on the bank, or two of them meet in a bend.
	for (const end of [0, 1]) {
		const y = leg.y + leg.dy * end + 0.05
		m.put('flags', {u: end * length, v: 0, y: y - 0.6}, Facing.Up, [1.2, 0.6, HALF * 2 + 0.3])
		m.solid(
			{u0: end * length - 0.6, u1: end * length + 0.6, v0: -HALF - 0.15, v1: HALF + 0.15, y0: y - 0.6, y1: y},
			'span'
		)
	}
	const start = corner(m, leg, {ahead: -1, roads: cell.roads, u: 0, y: leg.y})
	const finish = corner(m, leg, {ahead: 1, roads: cell.roads, u: length, y: leg.y + leg.dy})
	const pieces = Math.ceil(length / 2.8)
	for (const side of [-1, 1]) {
		const inset = start(side)
		const last = finish(side)
		// Very acute forks share the full width of this run. The inner
		// rail starts only where the two decks are actually separate.
		const piece = (length - inset - last) / pieces
		forRange(0, piece > 0 ? pieces : 0, k => {
			// Some of it has fallen into the river, but nothing at the bends.
			if (k > 0 && k < Number.decrement(pieces) && m.roll() < 0.14) return
			const ends = Array.map(
				[k, Number.increment(k)],
				end => leg.y + (inset + last > 0 ? (leg.dy * (inset + end * piece)) / length : (leg.dy * end) / pieces)
			)
			const low = Array.reduce(ends, Infinity, smaller)
			const high = Array.reduce(ends, -Infinity, larger) + 0.8
			rail(m, {from: inset + k * piece, high, low, side, wide: piece})
		})
	}
	return {i: cell.i, j: cell.j, solids: m.solids, stamps: m.stamps}
}

// The bridges whose middle lies in that field.
export function viaducts(
	land: Watershed,
	cell: {readonly i: number; readonly j: number; readonly roads: readonly Leg[]}
) {
	return pipe(
		cell.roads,
		Array.filter(
			leg =>
				Option.isSome(leg.spans) &&
				Math.floor((leg.x + leg.dx / 2) / FIELD) === cell.i &&
				Math.floor((leg.z + leg.dz / 2) / FIELD) === cell.j
		),
		Array.map(leg => build(land, leg, cell))
	)
}
