import {Array, Function, HashMap, Number, Option, Order, Record, Struct, Tuple, pipe} from 'effect'

// The newest tiles of a column share what it is too long or too short by, a few percent each, so that every older one stands still.
const SHARED_BY = 10
// How much of itself one may give where fewer come over those that stay.
const GIVEN = {maximum: 2, minimum: 0.5}

// The widest and the tallest a picture stands, width over height: a phone's whole screen fits, a banner or a long page is cut.
const SHAPES = {maximum: 2, minimum: 9 / 16}
// The large first one, so that more than it shows on a phone.
const LEAD_SHAPES = {maximum: 2, minimum: 0.65}
// One with no picture, which says its title.
const PLAIN = {lead: 1.5, tile: 1}
// Between two tiles, of a column's width: a line on the web, and room for the iPhone's round corners.
export const MASONRY_GAP = {round: 0.053, square: 0.022}
// How much of a column may stay empty beside the large one's foot.
const SLACK = 0.35
// How far apart two columns may end, about two tall ones, before all are dealt anew.
const UNEVEN = 2 / SHAPES.minimum

// Where a tile stands, in columns across and column widths down, so it holds at any width.
export type MasonryBox = {readonly column: number; readonly height: number; readonly span: number; readonly top: number}

// How far a column is filled, with the gap after its last tile.
type Column = {readonly at: number; readonly top: number}

const byTop = Order.mapInput(Order.Number, (column: Column) => column.top)

function shortest(columns: readonly Column[]) {
	return Array.isReadonlyArrayNonEmpty(columns) ? Option.some(Array.min(columns, byTop)) : Option.none()
}

function heightOf(shape: Option.Option<number>) {
	return 1 / Option.match(shape, {onNone: () => PLAIN.tile, onSome: Number.clamp(SHAPES)})
}

function leadHeightOf(shape: Option.Option<number>) {
	return 2 / Option.match(shape, {onNone: () => PLAIN.lead, onSome: Number.clamp(LEAD_SHAPES)})
}

// The columns with one more tile at the foot of one of them, and where it stands.
function put(
	columns: readonly Column[],
	tile: {readonly gap: number; readonly height: number; readonly on: Option.Option<Column>}
) {
	return Option.match(tile.on, {
		onNone: () => Tuple.make(columns, Option.none<MasonryBox>()),
		onSome: foot =>
			Tuple.make(
				Array.map(columns, column =>
					column.at === foot.at ? {at: foot.at, top: foot.top + tile.height + tile.gap} : column
				),
				Option.some<MasonryBox>({column: foot.at, height: tile.height, span: 1, top: foot.top})
			)
	})
}

// Each picture in its own shape, the newest two columns wide with the next ones beside it, in at least three columns. The rest are dealt from the oldest up and stand from the foot up, so a new one leaves every older one where it is.
export function masonry(
	shapes: readonly Option.Option<number>[],
	wall: {readonly columns: number; readonly gap: number}
): readonly MasonryBox[] {
	return Array.match(shapes, {
		onEmpty: Array.empty,
		onNonEmpty: all => {
			const large = leadHeightOf(Array.headNonEmpty(all))
			const heights = Array.map(Array.tailNonEmpty(all), heightOf)
			const empty: readonly Column[] = Array.makeBy(wall.columns, at => ({at, top: 0}))
			const [heads, near] = Array.mapAccum(
				heights,
				Array.map(empty, column => (column.at < 2 ? {...column, top: large + wall.gap} : column)),
				(columns: readonly Column[], height) =>
					put(columns, {
						gap: wall.gap,
						height,
						on: Option.filter(shortest(Array.drop(columns, 2)), column => column.top < large - SLACK)
					})
			)
			const beside = Array.getSomes(near)
			const [feet, up] = Array.mapAccum(Array.reverse(Array.drop(heights, beside.length)), empty, (columns, height) =>
				put(columns, {gap: wall.gap, height, on: shortest(columns)})
			)
			const dealt = Array.reverse(Array.getSomes(up))
			const byColumn = Array.groupBy(dealt, box => `${box.column}`)
			const columns = Array.zipWith(heads, feet, (head, foot) => ({
				end: head.top + foot.top,
				newest: pipe(
					byColumn,
					Record.get(`${head.at}`),
					Option.getOrElse(Array.empty<MasonryBox>),
					Array.take(SHARED_BY)
				)
			}))
			const end = Number.sumAll(Array.map(columns, Struct.get('end'))) / wall.columns
			// A short wall ends as it does.
			const isShort = Array.some(columns, column => column.newest.length < SHARED_BY)
			const shares = Array.map(columns, column => ({
				// Dealt from the foot up, the newest stand highest.
				above: pipe(column.newest, Array.last, Option.match({onNone: Function.constant(0), onSome: Struct.get('top')})),
				scale: isShort ? 1 : 1 + (end - column.end) / Number.sumAll(Array.map(column.newest, Struct.get('height')))
			}))
			const [, rest] = Array.mapAccum(dealt, heads, (filled, box) =>
				put(filled, {
					gap: wall.gap,
					height: pipe(
						Array.get(shares, box.column),
						Option.filter(share => box.top >= share.above),
						Option.match({onNone: () => box.height, onSome: share => box.height * share.scale})
					),
					on: Array.get(filled, box.column)
				})
			)
			return [{column: 0, height: large, span: 2, top: 0}, ...beside, ...Array.getSomes(rest)]
		}
	})
}

// How far down the lowest tile reaches.
export function masonryFoot(boxes: readonly MasonryBox[]) {
	return Array.reduce(boxes, 0, (foot, box) => Number.max(foot, box.top + box.height))
}

// The wall's rhythm while its pictures are on their way.
export const MASONRY_BONES = Array.map(
	Array.flatten(Array.replicate([1.05, 0.72, 1.35, 0.56, 1.18, 0.75, 0.95, 1.5, 0.8, 1.33, 0.66, 1], 4)),
	Option.some
)

// A wall as it was last laid out, each tile under its own id.
export type Placed = {
	readonly boxes: readonly MasonryBox[]
	readonly ids: readonly string[]
	readonly shapes: readonly Option.Option<number>[]
}

// One of those above, by its place among all.
type Dealt = {readonly height: number; readonly index: number}

// How far down a column ends with what it holds so far.
const byEnd = Order.mapInput(Order.Number, (column: {readonly end: number}) => column.end)
const byIndex = Order.mapInput(Order.Number, (tile: {readonly index: number}) => tile.index)

// The wall once pictures came or went. Those from the one being read down stay in their column, where a gap closes from below. The newer ones are dealt anew over them, and give what it takes to meet them.
export function masonryAfter(
	last: Placed,
	now: Omit<Placed, 'boxes'>,
	wall: {readonly columns: number; readonly gap: number; readonly reading: string}
): readonly MasonryBox[] {
	const foot = masonryFoot(last.boxes)
	const places = HashMap.fromIterable(
		Array.map(last.boxes, (box, at) => {
			const stretch = box.height / heightOf(Option.flatten(Array.get(last.shapes, at)))
			return Tuple.make(last.ids[at] ?? '', {at, column: box.column, over: foot - box.top, stretch})
		})
	)
	// The large one stands over two columns, and is dealt anew.
	const line = pipe(
		places,
		HashMap.get(wall.reading),
		Option.match({onNone: Function.constant(1), onSome: Struct.get('at')}),
		Number.max(1)
	)
	const [, ...tiles] = Array.map(now.shapes, (shape, index) => {
		const stood = pipe(
			places,
			HashMap.get(now.ids[index] ?? ''),
			Option.filter(was => was.at >= line)
		)
		const stretch = Option.match(stood, {onNone: Function.constant(1), onSome: Struct.get('stretch')})
		return {height: heightOf(shape) * stretch, index, stood}
	})
	const lead = {column: 0, height: leadHeightOf(Option.flatten(Array.head(now.shapes))), index: 0, span: 2, top: 0}
	const stays = Array.makeBy(wall.columns, at => {
		const older = Array.filter(tiles, tile => Option.exists(tile.stood, was => was.column === at))
		const top = at < 2 ? lead.height + wall.gap : 0
		return {
			at,
			end: pipe(
				Array.head(older),
				Option.flatMap(Struct.get('stood')),
				Option.match({onNone: Function.constant(top), onSome: was => top + was.over})
			),
			newer: Array.empty<Dealt>(),
			older,
			top
		}
	})
	const columns = pipe(
		tiles,
		Array.filter(tile => Option.isNone(tile.stood)),
		Array.reduceRight(stays, (all, tile) => {
			const lowest = Array.min(all, byEnd)
			return Array.map(all, column =>
				column.at === lowest.at
					? {...column, end: column.end + tile.height + wall.gap, newer: [tile, ...column.newer]}
					: column
			)
		})
	)
	// All meet where the column being read does, or another with nothing to give, else halfway.
	const fixed = Array.filter(columns, column => Array.isReadonlyArrayEmpty(column.newer))
	const end = pipe(
		fixed,
		Array.findFirst(column => column.at === last.boxes[line]?.column),
		Option.orElse(() => Array.last(fixed)),
		Option.match({
			onNone: () => Number.sumAll(Array.map(columns, Struct.get('end'))) / wall.columns,
			onSome: Struct.get('end')
		})
	)
	const filled = Array.map(columns, column => {
		const given = Number.sumAll(Array.map(column.newer, Struct.get('height')))
		const scale = Number.clamp(1 + (end - column.end) / given, GIVEN)
		return Array.mapAccum([...column.newer, ...column.older], column.top, (top, tile, at) => {
			const height = at < column.newer.length ? tile.height * scale : tile.height
			return Tuple.make(top + height + wall.gap, {column: column.at, height, index: tile.index, span: 1, top})
		})
	})
	const ends = Array.map(filled, Tuple.get(0))
	const apart = Array.max(ends, Order.Number) - Array.min(ends, Order.Number)
	// Nobody reads further down than the top.
	if (line === 1 && apart > UNEVEN) return masonry(now.shapes, wall)
	return pipe(filled, Array.flatMap(Tuple.get(1)), Array.prepend(lead), Array.sort(byIndex))
}
