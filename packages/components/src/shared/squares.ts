import {Array, Boolean, Function, Number, Option, Order, Record, Schema, String, pipe} from 'effect'

// One square is a quarter of an hour, four under each other to a column.
export const QUARTER_MS = 15 * 60_000
export const HOUR_QUARTERS = 4
export const DAY_QUARTERS = 24 * HOUR_QUARTERS
export const WEEK_DAYS = 7
const WEEK_QUARTERS = WEEK_DAYS * DAY_QUARTERS

// One square as it is sent: nobody measured then, something failed, or how busy it was, from 0 for nothing at all to 8.
export const UNMEASURED = '.'
export const FAILED = '!'

// A week with nothing in it, which stands until the first answer.
export const QUIET_WEEK = String.repeat('0', WEEK_QUARTERS)

// How bright a quarter of an hour is that ran this much, against how much one with anything in it usually runs: the brightest at six times that.
export function levelOf(runs: number, usual: number) {
	if (runs === 0) return '0'
	return pipe(
		(8 * Math.log1p(runs / usual)) / Math.log1p(6),
		Number.round(0),
		Number.clamp({maximum: 8, minimum: 1}),
		String.String
	)
}

// How opaque a square is that was measured, in its row's colour.
export function squareOpacity(cell: string) {
	const level = Option.getOrElse(Number.parse(cell), Function.constant(0))
	return level === 0 ? 0.13 : Number.round(0.2 + 0.1 * level, 1)
}

// The last day of a week, from a whole hour on, so its last column may still fill.
export const lastDay = String.slice(WEEK_QUARTERS - DAY_QUARTERS)

// The last 24 hours of a week of quarters, a square to an hour: failed if any quarter did, else as bright as its brightest.
export function daySquares(cells: string) {
	return pipe(
		Array.fromIterable(cells),
		// A week starts on a whole hour, and the one under way may still be short.
		Array.chunksOf(HOUR_QUARTERS),
		Array.takeRight(DAY_QUARTERS / HOUR_QUARTERS),
		Array.map(hour => {
			if (Array.contains(hour, FAILED)) return FAILED
			const levels = Array.getSomes(Array.map(hour, Number.parse))
			return Array.isReadonlyArrayNonEmpty(levels) ? `${Array.reduce(levels, 0, Number.max)}` : UNMEASURED
		})
	)
}

// The first quarter of the week that ends with this one, on a whole hour.
export function weekFrom(last: number) {
	return last - (last % HOUR_QUARTERS) + HOUR_QUARTERS - WEEK_QUARTERS
}

// The last week of each thing a screen watches, a square to a quarter of an hour: one character each, by its id, the oldest first.
export class Squares extends Schema.Class<Squares, {readonly brand: unique symbol}>('components/Squares')({
	// The quarter the first square stands for, counted from 1970.
	from: Schema.Int,
	rows: Schema.Record(Schema.String, Schema.String)
}) {
	static waiting(ids: readonly string[]) {
		return Squares.make({from: 0, rows: Record.fromIterableWith(ids, id => [id, QUIET_WEEK])})
	}

	// How many of the last days of 24 hours anything was measured in, back to the oldest.
	static days(squares: Squares) {
		return pipe(
			Record.values(squares.rows),
			Array.map(cells => Array.findFirstIndex(Array.fromIterable(cells), cell => cell !== UNMEASURED)),
			Array.getSomes,
			Array.reduce(Number.decrement(WEEK_QUARTERS), Number.min),
			oldest => WEEK_DAYS - Math.floor(oldest / DAY_QUARTERS)
		)
	}

	// The squares from the oldest one on that is not as it was sent; the whole week when nothing was. What a screen watches stays the same while its server runs.
	static since(sent: Option.Option<Squares>, now: Squares) {
		return Option.match(sent, {
			onNone: Function.constant(now),
			onSome: before => {
				const moved = now.from - before.from
				const rows = Record.toEntries(now.rows)
				const length = pipe(
					rows,
					Array.map(row => row[1].length),
					Array.reduce(0, Number.max)
				)
				const at = pipe(
					Array.makeBy(length, index =>
						Array.every(rows, row => row[1][index] === before.rows[row[0]]?.[index + moved])
					),
					Array.findFirstIndex(Boolean.not),
					Option.getOrElse(Function.constant(length))
				)
				return Squares.make({from: now.from + at, rows: Record.map(now.rows, String.slice(at))})
			}
		})
	}

	// The week after what came since is laid over what was known.
	static joined(known: Option.Option<Squares>, next: Squares) {
		return Option.match(known, {
			onNone: Function.constant(next),
			onSome: before => {
				const rows = Record.map(
					next.rows,
					(cells, id) => `${String.slice(before.rows[id] ?? '', 0, next.from - before.from)}${cells}`
				)
				const length = pipe(Record.values(rows), Array.map(String.length), Array.reduce(0, Number.max))
				const from = weekFrom(before.from + Number.decrement(length))
				return Squares.make({from, rows: Record.map(rows, String.slice(from - before.from))})
			}
		})
	}
}

// How much a quarter of an hour with anything in it usually runs. Told by whole days alone where they have any, so a new quarter dims none of those before it.
export function usualRuns(runs: readonly number[], from: number) {
	return pipe(
		[
			pipe(
				runs,
				Array.take(Math.floor((from + runs.length) / DAY_QUARTERS) * DAY_QUARTERS - from),
				Array.drop(Math.ceil(from / DAY_QUARTERS) * DAY_QUARTERS - from)
			),
			runs
		],
		Array.map(Array.filter(Number.isGreaterThan(0))),
		Array.findFirst(Array.isReadonlyArrayNonEmpty),
		Option.map(Array.sort(Order.Number)),
		Option.flatMap(ran => Array.get(ran, Math.floor(ran.length / 2))),
		Option.getOrElse(Function.constant(1))
	)
}
