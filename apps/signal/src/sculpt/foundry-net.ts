// The light of the foundry on one sheet: a net of points over every surface, close where the player goes and wide far off.
import {Array, MutableHashMap, Number, Option, Order, pipe} from 'effect'

import {endsOf} from './foundry-faces.ts'
import {isInside} from './foundry-planes.ts'
import type {Flat, Lying, Outline, Surface} from './foundry-planes.ts'
import {KIND} from './foundry-wear.ts'
import {Numbers} from './numbers.ts'
import {distance} from './vectors.ts'

import {clamp, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Where a point beside a large surface looks for the face closest to it.
const CLOSE = [
	[0, 0],
	[1, 0],
	[-1, 0],
	[0, 1],
	[0, -1]
] as const

export const NET_WIDTH = 2048

// A piece of the net: which way it lies in its plane, how far apart its points are, and where its first one is.
export type Net = {
	readonly high: number
	readonly left: number
	readonly lying: Array.NonEmptyReadonlyArray<Lying>
	readonly step: number
	readonly surface: Surface
	readonly top: number
	readonly way: Flat
	readonly wide: number
}

export type Chart = Net & {
	// Where it lies on the sheet.
	readonly x: number
	readonly y: number
}

function turned(at: Flat, way: Flat) {
	return [at[0] * way[0] + at[1] * way[1], at[1] * way[0] - at[0] * way[1]] satisfies Flat
}

function edgesOf(outline: Outline) {
	return Array.map(outline, (from, index) => {
		const to = outline[Number.increment(index)] ?? outline[0]
		return {from, high: to[1] - from[1], wide: to[0] - from[0]}
	})
}

function netAlong(surface: Surface, lying: Net['lying'], step: number, way: Flat) {
	const spots = Array.flatMap(lying, one => Array.map(one.outline, at => turned(at, way)))
	const across = Array.map(spots, at => at[0])
	const over = Array.map(spots, at => at[1])
	const left = Math.floor(Array.min(across, Order.Number) / step + 1e-3)
	const top = Math.floor(Array.min(over, Order.Number) / step + 1e-3)
	return {
		high: Number.increment(Math.ceil(Array.max(over, Order.Number) / step - 1e-3) - top),
		left,
		lying,
		step,
		surface,
		top,
		way,
		wide: Number.increment(Math.ceil(Array.max(across, Order.Number) / step - 1e-3) - left)
	} satisfies Net
}

function countOf(net: Net) {
	return net.wide * net.high
}

// A thin face gets a net turned along itself, all others the net of their plane.
function netOf(surface: Surface, lying: Net['lying'], step: number) {
	const plain = netAlong(surface, lying, step, [1, 0])
	if (lying.length > 1) return plain
	const edge = Array.max(
		edgesOf(lying[0].outline),
		Order.mapInput(Order.Number, one => Math.hypot(one.wide, one.high))
	)
	const long = Math.hypot(edge.wide, edge.high)
	const own = netAlong(surface, lying, step, [edge.wide / long, edge.high / long])
	return countOf(own) < countOf(plain) * 0.55 ? own : plain
}

function stepFor(lit: number) {
	if (lit < 2.5) return 0.16
	if (lit < 8) return 0.32
	if (lit < 20) return 0.64
	return lit < 50 ? 1.28 : 2.56
}

function netsOf(surface: Surface) {
	if (surface.kind === KIND.river || surface.kind === KIND.glow) return Array.empty<Net>()
	const isThin = Array.every(surface.lying, one => {
		const [a, b, c] = endsOf(one.face.places)
		return one.area / Number.max(distance(a, b), distance(b, c)) < 0.42
	})
	const fine = stepFor(surface.lit)
	const plain = surface.kind === KIND.painted || isThin ? Number.max(fine, 0.32) : fine
	const start = surface.plane.normal[1] < -0.7 ? plain * 2 : plain
	function split(step: number): Array.NonEmptyReadonlyArray<Net> {
		const each = Array.map(surface.lying, lying => netOf(surface, [lying], step))
		return Array.every(each, net => countOf(net) < 9000) ? each : split(step * 2)
	}
	const each = split(start)
	const whole = netOf(surface, surface.lying, each[0].step)
	return countOf(whole) <= Number.sumAll(Array.map(each, countOf)) * 1.15 && whole.wide <= 1024 ? [whole] : each
}

type Shelf = {readonly high: number; left: number; readonly y: number}

// The sheet in shelves, each filled from the tallest down.
class Sheet {
	high = 0
	private shelves: readonly Shelf[] = []

	add(net: Net) {
		const shelf = pipe(
			this.shelves,
			Array.findFirst(
				one => one.left >= net.wide && one.high >= net.high && one.high <= Number.increment(net.high * 1.5)
			),
			Option.getOrElse(() => {
				const made: Shelf = {high: net.high, left: NET_WIDTH, y: this.high}
				this.high += net.high
				this.shelves = [...this.shelves, made]
				return made
			})
		)
		const x = NET_WIDTH - shelf.left
		shelf.left -= net.wide
		return {...net, x, y: shelf.y} satisfies Chart
	}
}

// Where a point of a net lies in its plane.
export function pointOf(net: Net, column: number, row: number) {
	const a = (net.left + column) * net.step
	const b = (net.top + row) * net.step
	return [a * net.way[0] - b * net.way[1], a * net.way[1] + b * net.way[0]] satisfies Flat
}

// A point beside its surface moves just inside.
function drawnIn(net: Net, x: number, y: number) {
	if (Array.some(net.surface.plane.close(x, y), one => isInside(one.outline, x, y, 0.004))) return [x, y] satisfies Flat
	const close =
		net.surface.lying.length < 40
			? net.surface.lying
			: Array.flatMap(CLOSE, one => net.surface.plane.close(x + one[0] * net.step, y + one[1] * net.step))
	// The closest place on the edge of any of them.
	const found = pipe(
		Array.isReadonlyArrayNonEmpty(close) ? close : net.surface.lying,
		Array.flatMap(one =>
			Array.map(edgesOf(one.outline), edge => {
				const square = edge.wide * edge.wide + edge.high * edge.high
				const along = (x - edge.from[0]) * edge.wide + (y - edge.from[1]) * edge.high
				const share = square > 0 ? clamp(along / square) : 0
				const right = edge.from[0] + edge.wide * share
				const up = edge.from[1] + edge.high * share
				return {one, right, square: (x - right) ** 2 + (y - up) ** 2, up}
			})
		),
		Array.min(Order.mapInput(Order.Number, place => place.square))
	)
	const wide = (found.one.low[0] + found.one.high[0]) / 2 - found.right
	const high = (found.one.low[1] + found.one.high[1]) / 2 - found.up
	const size = Math.hypot(wide, high)
	const long = size === 0 ? 1 : size
	const move = Number.min(0.02, long * 0.5)
	return [found.right + (wide / long) * move, found.up + (high / long) * move] satisfies Flat
}

// What the net asks of the light, no point twice.
class Questions {
	readonly numbers = new Numbers()
	private readonly same = MutableHashMap.empty<string, number>()

	of(key: string, chart: Chart, column: number, row: number) {
		return this.same.pipe(
			MutableHashMap.get(key),
			Option.getOrElse(() => {
				const [x, y] = pointOf(chart, column, row)
				const next = MutableHashMap.size(this.same)
				this.numbers.add(
					...chart.surface.plane.place(...drawnIn(chart, x, y)),
					...chart.surface.plane.normal,
					chart.step
				)
				MutableHashMap.set(this.same, key, next)
				return next
			})
		)
	}
}

// Two surfaces that touch in one plane ask at the very same points.
export class LightNet {
	readonly charts: readonly Chart[]
	readonly high: number
	// For each point of the sheet the question whose answer it shows.
	readonly slots: Int32Array
	private readonly byFace = MutableHashMap.empty<number, Chart>()

	constructor(surfaces: readonly Surface[]) {
		const sheet = new Sheet()
		this.charts = pipe(
			surfaces,
			Array.flatMap(netsOf),
			Array.sortBy(
				Order.mapInput(Order.flip(Order.Number), (net: Net) => net.high),
				Order.mapInput(Order.flip(Order.Number), (net: Net) => net.wide)
			),
			Array.map(net => sheet.add(net))
		)
		this.high = sheet.high
		this.slots = new Int32Array(NET_WIDTH * sheet.high)
		for (const chart of this.charts) {
			for (const one of chart.lying) MutableHashMap.set(this.byFace, one.face.triangle, chart)
		}
	}

	// Each point, the way it looks and how wide it stands for.
	questions() {
		const asked = new Questions()
		Array.forEach(this.charts, (chart, index) => {
			const owner = chart.way[0] === 1 ? `s${chart.surface.id}` : `c${index}`
			forRange(0, chart.high * chart.wide, point => {
				const column = point % chart.wide
				const row = Math.floor(point / chart.wide)
				const key = `${owner},${chart.left + column},${chart.top + row}`
				this.slots[(chart.y + row) * NET_WIDTH + chart.x + column] = asked.of(key, chart, column, row)
			})
		})
		return Float32Array.from(asked.numbers.plain())
	}

	// Where on the sheet a place on a face finds its light, if it has any of its own.
	spotOf(triangle: number, at: Vec3) {
		return this.byFace.pipe(
			MutableHashMap.get(triangle),
			Option.map(chart => {
				const [x, y] = turned(chart.surface.plane.laid(at), chart.way)
				return [chart.x + x / chart.step - chart.left + 0.5, chart.y + y / chart.step - chart.top + 0.5] satisfies Flat
			})
		)
	}
}
