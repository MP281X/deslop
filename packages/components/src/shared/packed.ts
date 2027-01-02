import {Array, Function, Number, Option, Order, Predicate, Struct, pipe} from 'effect'

// The narrowest column a line reads well in, and the widest.
const COLUMN = {maximum: 440, minimum: 280}
// The most of the screen's height the large picture takes, so that what it is stays in sight.
const TALLEST = {alone: 0.6, beside: 0.82}
// What the large picture may leave empty beside a column before it grows.
const EMPTY = 160
// Between two blocks, both ways, and around the page.
export const GAP = 20

export type Room = {readonly height: number; readonly width: number}
// `height` is the large picture's, and `span` how many columns it is wide.
export type Stand = {readonly columns: number; readonly height: number; readonly span: number; readonly width: number}

// How many columns a page has, and how large its picture stands in them; never more than it has to say. A wide picture takes more of them.
export function standOf(room: Room, page: {readonly cells: number; readonly shape: Option.Option<number>}): Stand {
	// On a very wide screen they stand in its middle, near enough to be read as one page.
	const fits = Number.clamp(Math.floor((room.width - GAP) / (COLUMN.minimum + GAP)), {maximum: 5, minimum: 1})
	function widthOf(columns: number) {
		return Number.min((room.width - GAP) / columns - GAP, columns === 1 ? Infinity : COLUMN.maximum)
	}
	return Option.match(page.shape, {
		onNone: () => {
			const columns = Number.clamp(page.cells, {maximum: fits, minimum: 1})
			return {columns, height: 0, span: 0, width: widthOf(columns)}
		},
		onSome: shape => {
			const tallest = room.height * (fits === 1 ? TALLEST.alone : TALLEST.beside)
			// Half of a page, and on one of two columns all of it for a wide one.
			const span = pipe(
				Array.range(1, fits === 2 && shape > 1.2 ? 2 : Math.ceil(fits / 2)),
				Array.findLast(columns => (columns * (widthOf(fits) + GAP)) / shape <= tallest),
				Option.getOrElse(Function.constant(1))
			)
			const columns = Number.min(fits, span + page.cells)
			const width = widthOf(columns)
			return {columns, height: Number.min((span * (width + GAP)) / shape, tallest), span, width}
		}
	})
}

// `least` and `most` are how high it may stand, where it ends with pictures. A wide one takes two columns where there are two, such as a long table.
export type Cell = {readonly height: number; readonly least: number; readonly most: number; readonly wide: boolean}

type Packed = {
	// How far blocks stand over the one before them, together.
	readonly above: number
	readonly columns: readonly number[]
	readonly ends: readonly number[]
	// What wide blocks leave empty over them.
	readonly over: number
	readonly tops: readonly number[]
}

// The longest column counts, then that the page is read in its order.
const byEnd = Order.mapInput(
	Order.Number,
	(packed: Packed) => Array.reduce(packed.ends, 0, Number.max) + (packed.above + packed.over) / 4
)

// Each block in the place that is highest. The last ones also try those a little under it, and end as level as they can.
function pack(packed: Packed, cells: readonly Cell[]): Packed {
	const [cell, ...rest] = cells
	if (Predicate.isUndefined(cell)) return packed
	const span = cell.wide ? Number.min(2, packed.ends.length) : 1
	const [highest, ...others] = pipe(
		Array.range(0, packed.ends.length - span),
		Array.map(column => {
			const under = Array.filter(packed.ends, (_, one) => one >= column && one < column + span)
			const top = Array.reduce(under, 0, Number.max)
			return {column, over: top * span - Number.sumAll(under), top}
		}),
		Array.sortWith(Struct.get('top'), Order.Number)
	)
	return pipe(
		others,
		// Few enough ends are left to try them all, none so far down that the page is no longer read from its top.
		Array.filter(place => packed.ends.length ** cells.length <= 512 && place.top <= highest.top + 160),
		Array.prepend(highest),
		Array.map(place =>
			pack(
				{
					above: packed.above + Number.max(0, (packed.tops[Number.decrement(packed.tops.length)] ?? 0) - place.top),
					columns: [...packed.columns, place.column],
					ends: Array.map(packed.ends, (end, one) =>
						one >= place.column && one < place.column + span ? place.top + cell.height + GAP : end
					),
					over: packed.over + place.over,
					tops: [...packed.tops, place.top]
				},
				rest
			)
		),
		Array.min(byEnd)
	)
}

// The page as it stands.
function laid(room: Room, stand: Stand, cells: readonly Cell[]) {
	const page = pack(
		{
			above: 0,
			columns: [],
			ends: Array.makeBy(stand.columns, column => (column < stand.span ? stand.height + GAP : GAP)),
			over: 0,
			tops: []
		},
		cells
	)
	const placed = pipe(
		cells,
		Array.zip(page.tops),
		Array.map((both, at) => ({
			cell: both[0],
			column: page.columns[at] ?? 0,
			isLast: !both[0].wide && page.ends[page.columns[at] ?? 0] === both[1] + both[0].height + GAP,
			top: both[1]
		}))
	)
	// Pictures at the foot of a column give or take a little, so that all end on one line.
	const length = Array.reduce(page.ends, 0, (longest, end, column) =>
		pipe(
			Array.findLast(placed, one => one.isLast && one.column === column),
			Option.match({onNone: () => end, onSome: one => one.top + one.cell.least + GAP}),
			Number.max(longest)
		)
	)
	const heights = Array.map(placed, one =>
		one.isLast
			? Number.clamp(length - GAP - one.top, {maximum: one.cell.most, minimum: one.cell.least})
			: one.cell.height
	)
	const grown = Number.sumAll(heights) - Number.sumAll(Array.map(cells, Struct.get('height')))
	return {
		...page,
		// What is left over its columns, between them and down to the foot of the screen.
		empty: Number.max(length, room.height) * stand.columns - Number.sumAll(page.ends) - grown + page.over,
		heights,
		length,
		stand
	}
}

// The picture cut a little where that leaves less empty.
function cut(room: Room, stand: Stand, cells: readonly Cell[]) {
	return pipe(
		// How much taller or shorter than itself it may be cut.
		Array.make(1, 0.96, 0.92, 0.88, 0.84, 1.04, 1.08, 1.12),
		Array.map(by => {
			const isBeside = stand.span > 0 && stand.span < stand.columns
			return laid(room, {...stand, height: isBeside ? stand.height * by : stand.height}, cells)
		}),
		Array.min(
			Order.mapInput(
				Order.Number,
				(page: ReturnType<typeof laid>) => page.empty + Math.abs(page.stand.height - stand.height) / 2
			)
		)
	)
}

// Where each block stands, and how large the picture is for them to close up around it. Where a few words would leave the screen empty, it grows into what they leave, but not while more are on the way.
export function packedPage(
	room: Room,
	page: {readonly cells: readonly Cell[]; readonly shape: Option.Option<number>; readonly whole: boolean},
	stand: Stand
) {
	if (!page.whole) return laid(room, stand, page.cells)
	const first = cut(room, stand, page.cells)
	if (stand.span === 0 || stand.span === stand.columns || first.length > room.height || first.empty < EMPTY) {
		return first
	}
	const shape = Option.getOrElse(page.shape, Function.constant(1))
	const words = laid(room, {...stand, height: 0, span: 0}, page.cells).length
	return pipe(
		Array.makeBy(stand.columns - stand.span, more => Number.increment(stand.span + more)),
		Array.map(span => {
			const own = (span * (stand.width + GAP)) / shape
			return {height: Number.min(own, span === stand.columns ? room.height - words : room.height), own, span}
		}),
		// Half of a tall one is the least that is shown.
		Array.filter(larger => larger.height >= larger.own / 2),
		Array.map(larger => cut(room, {...stand, height: larger.height, span: larger.span}, page.cells)),
		Array.reduce(first, (best, larger) => (larger.empty < best.empty - EMPTY / 2 ? larger : best))
	)
}
