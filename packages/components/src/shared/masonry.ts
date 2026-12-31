import {Array, Function, Number, Option, Order, Predicate, Record, Struct, Tuple, pipe} from 'effect'

// The newest tiles of a column share what it is too long or too short by, a few percent each, so that every older one stands still.
const SHARED_BY = 10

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

// Where a tile stands, in columns across and column widths down, so it holds at any width.
export type MasonryBox = {readonly column: number; readonly height: number; readonly span: number; readonly top: number}

// How far a column is filled, with the gap after its last tile.
type Column = {readonly at: number; readonly top: number}

const byTop = Order.mapInput(Order.Number, (column: Column) => column.top)

function shortest(columns: readonly Column[]) {
	return Array.isReadonlyArrayNonEmpty(columns) ? Option.some(Array.min(columns, byTop)) : Option.none()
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
	wall: {
		readonly columns: number
		readonly first?: number
		readonly gap: number
		readonly prior?: readonly Option.Option<MasonryBox & {readonly index: number}>[]
	}
): readonly MasonryBox[] {
	return Array.match(shapes, {
		onEmpty: Array.empty,
		onNonEmpty: all => {
			const large =
				2 / Option.match(Array.headNonEmpty(all), {onNone: () => PLAIN.lead, onSome: Number.clamp(LEAD_SHAPES)})
			const heights = Array.map(
				Array.tailNonEmpty(all),
				shape => 1 / Option.match(shape, {onNone: () => PLAIN.tile, onSome: Number.clamp(SHAPES)})
			)
			const empty: readonly Column[] = Array.makeBy(wall.columns, at => ({at, top: 0}))
			function underLead(height: number) {
				return Array.map(empty, column => (column.at < 2 ? {...column, top: height + wall.gap} : column))
			}
			const [heads, near] = Array.mapAccum(heights, underLead(large), (columns: readonly Column[], height) =>
				put(columns, {
					gap: wall.gap,
					height,
					on: Option.filter(shortest(Array.drop(columns, 2)), column => column.top < large - SLACK)
				})
			)
			const beside = Array.getSomes(near)
			const [feet, up] = Array.mapAccum(
				Array.reverse(Array.drop(heights, beside.length)),
				empty,
				(columns, height, index) => {
					// Keep a surviving tile in its column unless repeated removals have left another over two tiles short.
					const least = shortest(columns)
					const kept = pipe(
						wall.prior?.[Number.decrement(all.length - index)] ?? Option.none<MasonryBox>(),
						Option.flatMap(box => Array.get(columns, box.column)),
						Option.filter(column => Option.exists(least, low => column.top - low.top <= 2 / SHAPES.minimum))
					)
					return put(columns, {gap: wall.gap, height, on: Option.orElse(kept, () => least)})
				}
			)
			const dealt = Array.reverse(Array.getSomes(up))
			if (Predicate.isNotUndefined(wall.prior) && Array.some(wall.prior, Option.isSome)) {
				const first = wall.first ?? 0
				const priorLead = Option.getOrUndefined(wall.prior[0])
				const initial = priorLead?.span === 2 ? priorLead.height : large
				const tiles = Array.map([...beside, ...dealt], (box, index) => {
					const old = Option.getOrUndefined(wall.prior?.[Number.increment(index)] ?? Option.none())
					const kept = old?.column === box.column && old.span === 1
					return {
						anchor: kept && old.index >= first ? Option.some(old.top) : Option.none<number>(),
						column: box.column,
						height: kept ? old.height : box.height,
						index
					}
				})
				// Stop at the reading line in each column. Only the pictures above it share a change.
				const groups = Array.groupBy(tiles, tile => `${tile.column}`)
				const bands = Array.map(empty, column => {
					const group = groups[`${column.at}`] ?? []
					const prefix = Array.takeWhile(group, tile => Option.isNone(tile.anchor))
					const height = Number.sumAll(Array.map(prefix, Struct.get('height')))
					const under = column.at < 2 ? initial + wall.gap : 0
					const end = Option.getOrUndefined(group[prefix.length]?.anchor ?? Option.none<number>())
					return {
						count: prefix.length,
						height,
						last: Array.last(prefix),
						shift: Predicate.isUndefined(end) ? 0 : under + height + prefix.length * wall.gap - end
					}
				})
				// When nothing else fits above the reader under the two-wide picture, its height alone sets the shift.
				const shift = Number.sumAll(Array.map(bands, Struct.get('shift'))) / wall.columns
				const lead = pipe(
					bands,
					Array.take(2),
					Array.findFirst(band => first > 0 && band.count === 0),
					Option.match({
						onNone: () => initial,
						onSome: band => Number.clamp(initial + shift - band.shift, {maximum: 3.2, minimum: 1})
					})
				)
				const scales = Array.map(bands, (band, column) => {
					const extra = column < 2 ? initial - lead : 0
					return first === 0 || band.height === 0 ? 1 : 1 + (shift - band.shift + extra) / band.height
				})
				const [, packed] = Array.mapAccum(tiles, underLead(lead), (filled: readonly Column[], tile) =>
					put(filled, {
						gap: wall.gap,
						// Bound the result, not each adjustment: a run of arrivals must not shrink a picture to a line.
						height: Option.exists(bands[tile.column]?.last ?? Option.none(), last => tile.index <= last.index)
							? Number.clamp(tile.height * (scales[tile.column] ?? 1), {maximum: 2.4, minimum: 0.35})
							: tile.height,
						on: Array.get(filled, tile.column)
					})
				)
				return [{column: 0, height: lead, span: 2, top: 0}, ...Array.getSomes(packed)]
			}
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
