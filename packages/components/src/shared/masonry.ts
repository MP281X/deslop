import {Array, Number, Option, Order, Tuple, pipe} from 'effect'

// The widest and the tallest a picture stands, width over height: a phone's whole screen fits, a banner or a long page is cut.
const SHAPES = {maximum: 2, minimum: 9 / 16}
// The large first one, so that more than it shows on a phone.
const LEAD_SHAPES = {maximum: 2, minimum: 0.65}
// One with no picture, which says its title.
const PLAIN = {lead: 1.5, tile: 1}
// About how much of a column a gap is, to tell which column is shorter.
const GAP = 0.025
// How much of a column may stay empty beside the large one's foot.
const SLACK = 0.35

// Where a tile stands, in columns across and column widths down, with the gaps over it, so it holds at any width.
export type MasonryBox = {
	readonly column: number
	readonly gaps: number
	readonly height: number
	readonly span: number
	readonly top: number
}

// How far down a column is filled.
type Column = {readonly at: number; readonly gaps: number; readonly top: number}

function reach(column: Omit<Column, 'at'>) {
	return column.top + column.gaps * GAP
}

const byReach = Order.mapInput(Order.Number, (column: Column) => reach(column))

function shortest(columns: readonly Column[]) {
	return Array.isReadonlyArrayNonEmpty(columns) ? Option.some(Array.min(columns, byReach)) : Option.none()
}

// The columns with one more tile at the foot of one of them, and where it stands.
function put(columns: readonly Column[], tile: {readonly height: number; readonly on: Option.Option<Column>}) {
	return Option.match(tile.on, {
		onNone: () => Tuple.make(columns, Option.none<MasonryBox>()),
		onSome: foot =>
			Tuple.make(
				Array.map(columns, column =>
					column.at === foot.at ? {at: foot.at, gaps: Number.increment(foot.gaps), top: foot.top + tile.height} : column
				),
				Option.some<MasonryBox>({column: foot.at, gaps: foot.gaps, height: tile.height, span: 1, top: foot.top})
			)
	})
}

// Each picture whole in its own shape, the newest two columns wide with the next ones beside it, in at least three columns. The rest are dealt from the oldest up, so a new one leaves every older one in its column.
export function masonry(shapes: readonly Option.Option<number>[], count: number): readonly MasonryBox[] {
	return Array.match(shapes, {
		onEmpty: Array.empty,
		onNonEmpty: all => {
			const large =
				2 / Option.match(Array.headNonEmpty(all), {onNone: () => PLAIN.lead, onSome: Number.clamp(LEAD_SHAPES)})
			const heights = Array.map(
				Array.tailNonEmpty(all),
				shape => 1 / Option.match(shape, {onNone: () => PLAIN.tile, onSome: Number.clamp(SHAPES)})
			)
			const empty: readonly Column[] = Array.makeBy(count, at => ({at, gaps: 0, top: 0}))
			const [filled, near] = Array.mapAccum(
				heights,
				Array.map(empty, column => (column.at < 2 ? {...column, gaps: 1, top: large} : column)),
				(columns: readonly Column[], height) =>
					put(columns, {
						height,
						on: Option.filter(shortest(Array.drop(columns, 2)), column => reach(column) < large - SLACK)
					})
			)
			const beside = Array.getSomes(near)
			const [, dealt] = Array.mapAccum(Array.reverse(Array.drop(heights, beside.length)), empty, (columns, height) =>
				put(columns, {height, on: shortest(columns)})
			)
			const [, rest] = Array.mapAccum(Array.reverse(Array.getSomes(dealt)), filled, (columns, box) =>
				put(columns, {height: box.height, on: Array.get(columns, box.column)})
			)
			return [{column: 0, gaps: 0, height: large, span: 2, top: 0}, ...beside, ...Array.getSomes(rest)]
		}
	})
}

// How far down the lowest tile reaches.
export function masonryFoot(boxes: readonly MasonryBox[]) {
	return pipe(
		boxes,
		Array.map(box => ({gaps: box.gaps, top: box.top + box.height})),
		Array.reduce({gaps: 0, top: 0}, (foot, end) => (reach(end) > reach(foot) ? end : foot))
	)
}

// The wall's rhythm while its pictures are on their way.
export const MASONRY_BONES = Array.map(
	Array.flatten(Array.replicate([1.05, 0.72, 1.35, 0.56, 1.18, 0.75, 0.95, 1.5, 0.8, 1.33, 0.66, 1], 4)),
	Option.some
)
