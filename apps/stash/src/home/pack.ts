import {Array, Function, Number, Option, Order, Predicate, Struct, pipe} from 'effect'

// Between two blocks, both ways, and around the page.
export const GAP = 20
// The narrowest column a line reads well in, and the widest.
const COLUMN = {maximum: 440, minimum: 280}
// The most of the screen's height the large picture takes, so that what it is stays in sight.
const TALLEST = {alone: 0.6, beside: 0.82}
// How much taller or shorter than itself the large picture may be cut, to end where the page does.
const CUTS = [1, 0.96, 0.92, 0.88, 0.84, 1.04, 1.08, 1.12]
// The least of a tall picture that a page with few words shows, to fill what they leave.
const SHOWN = 0.5
// How far under the highest place a block may go, so that the page is still read from its top.
const BELOW = 160
// How many ends the last blocks are tried in.
const TRIES = 2048
// What the large picture may leave empty beside a column before it grows.
const EMPTY = 160

type Room = {readonly height: number; readonly width: number}
// `height` is the large picture's, and `span` how many columns it is wide.
type Stand = {readonly columns: number; readonly height: number; readonly span: number; readonly width: number}

// How many columns a page has, and how large its picture stands in them; never more than it has to say. A wide picture takes more of them.
export function standOf(room: Room, page: {readonly cells: number; readonly shape: Option.Option<number>}): Stand {
	const fits = Number.max(1, Math.floor((room.width - GAP) / (COLUMN.minimum + GAP)))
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
			const most = fits === 2 && shape > 1.2 ? 2 : Math.ceil(fits / 2)
			const span = pipe(
				Array.range(1, most),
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

function endOf(packed: Packed) {
	return Array.reduce(packed.ends, 0, Number.max)
}

// The longest column counts, then that the page is read in its order.
const byEnd = Order.mapInput(Order.Number, (packed: Packed) => endOf(packed) + (packed.above + packed.over) / 4)

// Each block in the place that is highest. The last ones also try those a little under it, and end as level as they can.
function pack(packed: Packed, cells: readonly Cell[]): Packed {
	const [cell, ...rest] = cells
	if (Predicate.isUndefined(cell)) return packed
	const count = packed.ends.length
	const span = cell.wide ? Number.min(2, count) : 1
	const places = pipe(
		Array.makeBy(count - span + 1, column => ({
			column,
			top: Array.reduce(Array.take(Array.drop(packed.ends, column), span), 0, Number.max)
		})),
		Array.sortWith(Struct.get('top'), Order.Number)
	)
	const highest = places[0]?.top ?? 0
	const open =
		count ** cells.length > TRIES ? Array.take(places, 1) : Array.filter(places, place => place.top <= highest + BELOW)
	return pipe(
		open,
		Array.map(({column, top}) =>
			pack(
				{
					above: packed.above + Number.max(0, (packed.tops.at(-1) ?? 0) - top),
					columns: [...packed.columns, column],
					ends: Array.map(packed.ends, (end, at) =>
						at >= column && at < column + span ? top + cell.height + GAP : end
					),
					over:
						packed.over + Number.sumAll(Array.map(Array.take(Array.drop(packed.ends, column), span), end => top - end)),
					tops: [...packed.tops, top]
				},
				rest
			)
		),
		Array.reduce(Option.none<Packed>(), (best, way) =>
			Option.some(Option.match(best, {onNone: () => way, onSome: before => Order.min(byEnd)(before, way)}))
		),
		Option.getOrElse(() => packed)
	)
}

const byUneven = Order.mapInput(Order.Number, (page: {readonly uneven: number}) => page.uneven)

// The page as it stands with its picture cut a little, so that the columns end level.
function cut(stand: Stand, cells: readonly Cell[]) {
	return pipe(
		stand.span > 0 && stand.span < stand.columns ? CUTS : Array.of(1),
		Array.map(by => {
			const height = stand.height * by
			const ends = Array.makeBy(stand.columns, column => (column < stand.span ? height + GAP : GAP))
			const page = pack({above: 0, columns: [], ends, over: 0, tops: []}, cells)
			const placed = Array.map(Array.zip(cells, page.tops), ([cell, top], at) => ({
				cell,
				isLast: !cell.wide && page.ends[page.columns[at] ?? 0] === top + cell.height + GAP,
				top
			}))
			// Pictures at the foot of a column give or take a little, so that all end on one line.
			const spare = Array.map(page.ends, (end, column) =>
				Array.reduce(placed, end, (least, one, at) =>
					one.isLast && page.columns[at] === column ? one.top + one.cell.least + GAP : least
				)
			)
			const length = Array.reduce(spare, 0, Number.max)
			const heights = Array.map(placed, ({cell, isLast, top}) =>
				isLast ? Number.clamp(length - GAP - top, {maximum: cell.most, minimum: cell.least}) : cell.height
			)
			const grown = Number.sumAll(heights) - Number.sumAll(Array.map(cells, Struct.get('height')))
			const empty = length * stand.columns - Number.sumAll(page.ends) - grown + page.over
			return {
				...page,
				empty,
				heights,
				length,
				stand: {...stand, height},
				uneven: empty + Math.abs(height - stand.height) / 2
			}
		}),
		Array.min(byUneven)
	)
}

// Where each block stands, and how large the picture is for them to close up around it. Where a few words would leave the screen empty, it grows into what they leave.
export function packedPage(
	room: Room,
	page: {readonly cells: readonly Cell[]; readonly shape: Option.Option<number>; readonly whole: boolean},
	stand: Stand
) {
	// How far its columns end above the foot of the screen, together.
	function leftOf(one: ReturnType<typeof cut>) {
		return one.empty + Number.max(0, room.height - one.length) * one.stand.columns
	}
	const first = cut(stand, page.cells)
	if (stand.span === 0 || !page.whole || first.length > room.height || leftOf(first) < EMPTY) return first
	const shape = Option.getOrElse(page.shape, Function.constant(1))
	const words = cut({...stand, height: 0, span: 0}, page.cells).length
	return pipe(
		Array.makeBy(stand.columns - stand.span, more => stand.span + more + 1),
		Array.map(span => {
			const own = (span * (stand.width + GAP)) / shape
			return {height: Number.min(own, span === stand.columns ? room.height - words : room.height), own, span}
		}),
		Array.filter(larger => larger.height >= larger.own * SHOWN),
		Array.map(larger => cut({...stand, height: larger.height, span: larger.span}, page.cells)),
		Array.reduce(first, (best, larger) => (leftOf(larger) < leftOf(best) - EMPTY / 2 ? larger : best))
	)
}
