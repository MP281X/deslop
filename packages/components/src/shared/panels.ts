import {Array, Number, Option, Predicate, Struct, Tuple, pipe} from 'effect'

// A manga page of slanted panels, read from the right. Everything is a share of the page's width, so one drawing serves every size.
// The page is cut into bands, a band into slabs about as wide as a phone, and a slab into panels. Neighbours share their corners, so the gutter between them is even everywhere.

// How many panels the slabs further down hold, dense enough to find a chapter by its number.
const HOLDS = [5, 6, 4, 5, 3, 5, 6, 5, 4] as const

// What is cut no further.
const PANEL = {beside: true, parts: []} as const

// Shares of a slab's width: how high its bands are, and what a mark in a corner takes.
const HEIGHTS = {band: 0.75, large: 1.15, largeAlone: 0.7}
const MARK = {height: 0.075, margin: 0.03, width: 0.18}

type Point = {readonly x: number; readonly y: number}
type Line = readonly [from: Point, to: Point]
type Quad = {readonly bottomLeft: Point; readonly bottomRight: Point; readonly topLeft: Point; readonly topRight: Point}

type Panel = {
	readonly box: Point & {readonly height: number; readonly width: number}
	// The middle of what shows between its slants, as shares of that box.
	readonly centre: Point
	// Its corners as shares of that box, clockwise from the top left.
	readonly corners: readonly Point[]
	// How far a mark in its top right corner stands from the box's right and top to clear the slants, as shares of it.
	readonly mark: Point
}

// How a slab is cut: into parts beside or under each other, the first at the right or on top. One with none is a panel.
type Cut = {readonly beside: boolean; readonly parts: readonly Cut[]}

const PAIR: Cut = {beside: true, parts: [PANEL, PANEL]}
const THREE: Cut = {beside: true, parts: [PANEL, PANEL, PANEL]}
const STACK: Cut = {beside: false, parts: [PANEL, PANEL]}

// The ways to cut a slab into one panel, two, and so on. None is a flat strip, which would leave nothing of a cover.
const CUTS: readonly (readonly Cut[])[] = [
	[PANEL],
	[PAIR],
	[
		{beside: true, parts: [PANEL, STACK]},
		{beside: true, parts: [STACK, PANEL]}
	],
	[
		{beside: false, parts: [PAIR, PAIR]},
		{beside: true, parts: [STACK, STACK]}
	],
	[
		{beside: false, parts: [PAIR, THREE]},
		{beside: true, parts: [PANEL, STACK, STACK]},
		{beside: false, parts: [THREE, PAIR]},
		{beside: true, parts: [STACK, STACK, PANEL]},
		{beside: true, parts: [STACK, PANEL, STACK]}
	],
	[
		{beside: false, parts: [THREE, THREE]},
		{beside: true, parts: [STACK, STACK, STACK]}
	]
]
// The same for a slab beside the large panel, whose band is higher.
const TALL_CUTS: readonly Cut[] = [
	PANEL,
	STACK,
	{beside: false, parts: [PAIR, PANEL]},
	{beside: false, parts: [PAIR, PAIR]},
	{beside: false, parts: [PAIR, THREE]}
]

// A number between 0 and 1, always the same for the same place.
function chance(...place: readonly number[]) {
	const wave = Math.sin(Array.reduce(place, 17, (sum, part) => sum * 31.7 + part * 12.9898)) * 43_758.5453
	return wave - Math.floor(wave)
}

// The point a share of the way along a line.
function along(line: Line, share: number) {
	const [from, to] = line
	return {x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share}
}

function panelsIn(cut: Cut): number {
	return Array.isReadonlyArrayEmpty(cut.parts) ? 1 : Number.sumAll(Array.map(cut.parts, panelsIn))
}

// Where two lines cross.
function crossing(first: Line, second: Line) {
	const [a, b] = first
	const [c, d] = second
	const one = {x: b.x - a.x, y: b.y - a.y}
	const other = {x: d.x - c.x, y: d.y - c.y}
	return along(first, ((c.x - a.x) * other.y - (c.y - a.y) * other.x) / (one.x * other.y - one.y * other.x))
}

const rounded = Number.round(4)

// A panel's side, moved in by half the gutter unless it is the page's own edge.
function side(from: Point, to: Point, slab: number) {
	if (Array.some([0, 1], x => Math.hypot(from.x - x, to.x - x) < 0.000001)) return Tuple.make(from, to)
	const by = Math.hypot(from.y, to.y) < 0.000001 ? 0 : (0.01 * slab) / Math.hypot(to.x - from.x, to.y - from.y)
	const [across, down] = [(from.y - to.y) * by, (to.x - from.x) * by]
	return Tuple.make({x: from.x + across, y: from.y + down}, {x: to.x + across, y: to.y + down})
}

// Where what was read of a panel ends, from its right: across its box, at the top and the foot. It leans as the panel's sides do, least near them so a small share still shows.
export function readEdge(
	panel: {readonly corners: readonly {readonly x: number; readonly y: number}[]},
	share: number
) {
	const [topLeft, topRight, bottomRight, bottomLeft] = panel.corners
	if (
		Predicate.isUndefined(topLeft) ||
		Predicate.isUndefined(topRight) ||
		Predicate.isUndefined(bottomRight) ||
		Predicate.isUndefined(bottomLeft)
	) {
		return {bottom: 1 - share, top: 1 - share}
	}
	const lean = (topLeft.x + topRight.x < bottomLeft.x + bottomRight.x ? -0.28 : 0.28) * share * (1 - share)
	// Less of a side that is higher is as much of the panel.
	const [right, left] = [bottomRight.y - topRight.y, bottomLeft.y - topLeft.y]
	const middle = share - (share * (1 - share) * (right - left)) / (right + left)
	const top = along([topRight, topLeft], middle - lean)
	const bottom = along([bottomRight, bottomLeft], middle + lean)
	function across(y: number) {
		return rounded(along([top, bottom], (y - top.y) / (bottom.y - top.y)).x)
	}
	return {bottom: across(1), top: across(0)}
}

// Cuts a slab, or a part of one, into its panels.
function cutUp(quad: Quad, cut: Cut, place: {readonly seed: number; readonly slab: number}): readonly Panel[] {
	if (Array.isReadonlyArrayEmpty(cut.parts)) {
		const top = side(quad.topLeft, quad.topRight, place.slab)
		const right = side(quad.topRight, quad.bottomRight, place.slab)
		const bottom = side(quad.bottomRight, quad.bottomLeft, place.slab)
		const left = side(quad.bottomLeft, quad.topLeft, place.slab)
		const topLeft = crossing(left, top)
		const topRight = crossing(top, right)
		const bottomRight = crossing(right, bottom)
		const bottomLeft = crossing(bottom, left)
		const x = Number.min(topLeft.x, bottomLeft.x)
		const y = Number.min(topLeft.y, topRight.y)
		const width = Number.max(topRight.x, bottomRight.x) - x
		const height = Number.max(bottomLeft.y, bottomRight.y) - y
		// A mark stands under the lower end of the top side over it, and left of the nearer end of the right side beside it.
		const across = ((MARK.width + MARK.margin) * place.slab) / (topRight.x - topLeft.x)
		const under = ((MARK.height + MARK.margin) * place.slab) / (bottomRight.y - topRight.y)
		const corners = Array.map([topLeft, topRight, bottomRight, bottomLeft], point => ({
			x: rounded((point.x - x) / width),
			y: rounded((point.y - y) / height)
		}))
		const sides = Array.zipWith(corners, Array.rotate(corners, -1), (from, to) => ({
			area: from.x * to.y - to.x * from.y,
			x: from.x + to.x,
			y: from.y + to.y
		}))
		// By its area, as the middle of its box can lie well beside it.
		const area = Number.sumAll(Array.map(sides, Struct.get('area'))) * 3
		return [
			{
				box: {height: rounded(height), width: rounded(width), x: rounded(x), y: rounded(y)},
				centre: {
					x: rounded(Number.sumAll(Array.map(sides, part => part.x * part.area)) / area),
					y: rounded(Number.sumAll(Array.map(sides, part => part.y * part.area)) / area)
				},
				corners,
				mark: {
					x: rounded(
						(x + width - Number.min(topRight.x, along([topRight, bottomRight], under).x) + MARK.margin * place.slab) /
							width
					),
					y: rounded(
						(Number.max(topRight.y, along([topRight, topLeft], across).y) - y + MARK.margin * place.slab) / height
					)
				}
			}
		]
	}
	const isMixed = Array.some(cut.parts, part => part !== PANEL)
	// Where its parts end, none exactly even; a single one beside a stack is larger.
	const ends = pipe(
		cut.parts,
		Array.map((part, at) => (part === PANEL && isMixed ? 1.25 : 1) * (0.9 + 0.2 * chance(place.seed, at))),
		Array.scan(0, Number.sum)
	)
	// Each cut's two ends lean against each other, the other way than the cut before.
	const lines = Array.map(ends, (length, at) => {
		const end = length / Array.lastNonEmpty(ends)
		const way = (at + place.seed) % 2 === 0 ? 1 : -1
		const lean = at > 0 && at < cut.parts.length ? way * (0.03 + 0.035 * chance(place.seed, at, 5)) : 0
		return cut.beside
			? {
					from: along([quad.topRight, quad.topLeft], end + lean),
					to: along([quad.bottomRight, quad.bottomLeft], end - lean)
				}
			: {
					from: along([quad.topLeft, quad.bottomLeft], end + lean),
					to: along([quad.topRight, quad.bottomRight], end - lean)
				}
	})
	return pipe(
		Array.zip(lines, Array.drop(lines, 1)),
		Array.zipWith(cut.parts, (between, part) => {
			const [first, last] = between
			return {
				inner: cut.beside
					? {bottomLeft: last.to, bottomRight: first.to, topLeft: last.from, topRight: first.from}
					: {bottomLeft: last.from, bottomRight: last.to, topLeft: first.from, topRight: first.to},
				part
			}
		}),
		Array.flatMap((at, index) =>
			cutUp(at.inner, at.part, {seed: Number.increment(place.seed * 3 + index), slab: place.slab})
		)
	)
}

// How the slabs of a band are cut, right to left. The last bands share what is left, so none ends the page alone.
function bandOf(left: number, band: number, slabs: number) {
	const free = Array.makeBy(slabs, at => HOLDS[(band * 4 + at * 7) % HOLDS.length] ?? 1)
	const isFree = left > Number.sumAll(free) + slabs * 3
	const now = left > slabs * CUTS.length ? Math.ceil(left / 2) : left
	const used = Number.min(slabs, now)
	return Array.makeBy(isFree ? slabs : used, at => {
		const share = Math.floor(now / used) + (at < now % used ? 1 : 0)
		const cuts = CUTS[Number.decrement((isFree ? free[at] : undefined) ?? share)] ?? []
		// Never the cut of the band above.
		return cuts[(band + at) % cuts.length] ?? PANEL
	})
}

// The large panel with the slabs beside it.
function firstBand(count: number, slabs: number) {
	const rest = Number.decrement(count)
	// As many as there are panels for, so a few still fill the page's width.
	const beside = Number.min(Number.decrement(slabs), rest)
	return {
		cuts: [
			PANEL,
			...Array.map(beside === 0 ? [] : Array.range(1, beside), (_, at) => {
				const share = Math.floor(rest / beside) + (at < rest % beside ? 1 : 0)
				return TALL_CUTS[rest > beside * TALL_CUTS.length ? 2 + (at % 3) : Number.decrement(share)] ?? PANEL
			})
		],
		// With one more under it, the first still is the larger. Fewer than the slabs are wider, and up to half higher.
		height:
			(slabs === 1 && rest > 1 ? HEIGHTS.largeAlone : HEIGHTS.large) / Number.max(Number.increment(beside), slabs / 1.5)
	}
}

// The page for so many panels, `slabs` wide. The first is the largest.
export function panelPage(count: number, slabs: number) {
	if (count === 0 || slabs === 0) return {height: 0, panels: [], slabs}
	const first = firstBand(count, slabs)
	const rest = Array.unfold({band: 1, left: count - panelsIn({beside: true, parts: first.cuts})}, state => {
		if (state.left <= 0) return Option.none()
		const cuts = bandOf(state.left, state.band, slabs)
		return Option.some(
			Tuple.make(
				{cuts, height: (HEIGHTS.band * (0.94 + 0.12 * chance(state.band, 3))) / slabs},
				{band: Number.increment(state.band), left: state.left - panelsIn({beside: true, parts: cuts})}
			)
		)
	})
	// Fewer panels than slabs still share the whole width.
	const across = Number.min(count, slabs)
	const tops = Array.scan([first, ...rest], 0, (top, band) => top + band.height)
	// A corner that two bands and two slabs share. Every other one stands higher, so each edge leans the other way than the next.
	function corner(edge: number, at: number) {
		const way = (edge + at) % 2 === 0 ? 1 / slabs : -1 / slabs
		// The page's top and foot are level.
		const isLevel = edge === 0 || edge === Number.increment(rest.length)
		const isAtSide = at === 0 || at === across
		// The large panel takes a little of its neighbour's room.
		const more = edge < 2 && at === 1 ? 0.12 / slabs : 0
		return {
			x: 1 - at / across - (isAtSide ? 0 : way * (0.05 + 0.04 * chance(edge, at, 2)) + more),
			y: (tops[edge] ?? 0) + (isLevel ? 0 : way * 0.055 * (0.7 + 0.3 * chance(edge, at)))
		}
	}
	return {
		height: Array.lastNonEmpty(tops),
		panels: Array.flatMap([first, ...rest], (band, edge) =>
			Array.flatMap(band.cuts, (cut, at) => {
				const under = Number.increment(edge)
				const next = Number.increment(at)
				return cutUp(
					{
						bottomLeft: corner(under, next),
						bottomRight: corner(under, at),
						topLeft: corner(edge, next),
						topRight: corner(edge, at)
					},
					cut,
					{seed: edge * 7 + next, slab: 1 / slabs}
				)
			})
		),
		slabs
	}
}
