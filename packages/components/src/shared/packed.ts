import {Array, Function, Number, Option, Order, Struct, pipe} from 'effect'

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

// The blocks seated so far.
type Seated = {
	// How many screens down it is, and which of its columns is filled.
	readonly band: number
	readonly column: number
	readonly ends: readonly number[]
	readonly order: readonly number[]
	// What wide blocks leave empty over them.
	readonly over: number
}

// One block, in the column filled now while it ends above the band's foot, or else in the next one, and after the last in the band under it, from its highest.
function seat(seated: Seated, cell: Cell, screen: number): readonly [Seated, {column: number; top: number}] {
	const column = seated.order[seated.column] ?? 0
	const isWide = cell.wide && seated.ends.length > 1
	const first = isWide ? Number.min(column, seated.ends.length - 2) : column
	const isUnder = Number.between({maximum: isWide ? Number.increment(first) : first, minimum: first})
	const under = Array.filter(seated.ends, (_, one) => isUnder(one))
	const top = Array.reduce(under, 0, Number.max)
	const end = top + cell.height + GAP
	if (end <= screen * Number.increment(seated.band) || seated.ends.length === 1) {
		return [
			{
				...seated,
				ends: Array.map(seated.ends, (one, at) => (isUnder(at) ? end : one)),
				over: seated.over + top * under.length - Number.sumAll(under)
			},
			{column: first, top}
		]
	}
	const next = Number.increment(seated.column)
	return next < seated.order.length
		? seat({...seated, column: next}, cell, screen)
		: seat(
				{
					...seated,
					band: Number.increment(seated.band),
					column: 0,
					order: pipe(
						seated.ends,
						Array.map((foot, at) => ({at, foot})),
						Array.sortWith(Struct.get('foot'), Order.Number),
						Array.map(Struct.get('at'))
					)
				},
				cell,
				screen
			)
}

// How far apart its columns end.
function unevenOf(ends: readonly number[]) {
	return Array.reduce(ends, 0, Number.max) - Array.reduce(ends, Infinity, Number.min)
}

// The page as it stands: the blocks down each column in turn, about a screen at a time, so that they are read in their order, and so much of it that they end level.
function laid(room: Room, stand: Stand, cells: readonly Cell[]) {
	const columns = Array.range(0, Number.decrement(stand.columns))
	const page = pipe(
		Array.range(4, 24),
		Array.map(share => {
			const seated = Array.mapAccum(
				cells,
				{
					band: 0,
					column: 0,
					ends: Array.map(columns, column => (column < stand.span ? stand.height + GAP : GAP)),
					// Beside the picture first, then under it.
					order: Array.rotate(columns, -stand.span),
					over: 0
				},
				// Some of it always fits.
				(before: Seated, cell) => seat(before, cell, (Number.max(room.height, 200) * share) / 16)
			)
			return {
				...seated[0],
				columns: Array.map(seated[1], Struct.get('column')),
				tops: Array.map(seated[1], Struct.get('top'))
			}
		}),
		// Long columns count the most, then how level they end, then that few are begun anew.
		Array.min(
			Order.mapInput(
				Order.Number,
				(seated: Seated & {readonly columns: readonly number[]; readonly tops: readonly number[]}) =>
					Number.sumAll(Array.map(seated.ends, end => end ** 4)) ** (1 / 4) +
					unevenOf(seated.ends) / 2 +
					seated.over / 4 +
					seated.band * 100
			)
		)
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
		Array.make(1, 0.96, 0.92, 0.88, 0.84, 1.04),
		Array.map(by => {
			const isBeside = stand.span > 0 && stand.span < stand.columns
			return laid(room, {...stand, height: isBeside ? stand.height * by : stand.height}, cells)
		}),
		Array.min(
			Order.mapInput(
				Order.Number,
				(page: ReturnType<typeof laid>) =>
					// Columns that all end within the screen are level already.
					page.empty +
					unevenOf(Array.map(page.ends, Number.max(room.height))) +
					Math.abs(page.stand.height - stand.height) / 2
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
		Array.range(stand.span, stand.columns),
		Array.map(span => {
			const own = (span * (stand.width + GAP)) / shape
			return {height: Number.min(own, span === stand.columns ? room.height - words : room.height), own, span}
		}),
		// Half of a tall one is the least that is shown.
		Array.filter(larger => larger.height >= larger.own / 2),
		Array.map(larger => cut(room, {...stand, height: larger.height, span: larger.span}, page.cells)),
		Array.reduce(first, (best, larger) => {
			// Another column has to be worth it.
			const least = larger.stand.span > stand.span ? EMPTY / 2 : 0
			return larger.empty < best.empty - least ? larger : best
		})
	)
}
