import {
	Array,
	DateTime,
	Effect,
	Filter,
	Function,
	HashSet,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import type {View} from 'effect/ui'

import {STARTER_TINTS} from './apps.gen.ts'
import type {AppName} from './apps.gen.ts'
import {DELETE, SIGN_OUT, appTitle} from './components.ts'
import {dayOf, hourSpan} from './format.ts'
import {Brand} from './marks.ts'
import {SymbolName} from './model.ts'
import type {AccountSignOut, Press, QuestionOptions, Selection} from './model.ts'
import type {PaneRead} from './panes.ts'
import type {WallRange} from './range.ts'
import {FAILED, Squares} from './squares.ts'
import {APP_TINTS} from './tokens.ts'
import type {Scheme} from './tokens.ts'

// What an ordinary tile takes of a wall.
const ONE = {across: 1, down: 1} as const
const HOUR_MS = 3_600_000

// Each app's own colour, which its last 24 hours are drawn in, beside its mark.
export const TILE_COLORS: Record.ReadonlyRecord<string, Record.ReadonlyRecord<Scheme, string>> = {
	...APP_TINTS,
	...STARTER_TINTS,
	portfolio: {dark: '#d8d8dc', light: '#4a4a4f'},
	'purcit-in-ostarie': {dark: '#ffaf7d', light: '#ae6a48'},
	signal: {dark: '#ff8469', light: '#b3251f'}
} satisfies Record<AppName, Record.ReadonlyRecord<Scheme, string>>

// How something stands: as usual, unlike its usual, or not working.
export type Health = typeof Health.Type
export const Health = Schema.Literals(['broken', 'fine', 'odd'])

// How many hours a tile's shape draws, the newest last.
export const HOURS = 24

// One hour against the usual hour: 1 is the usual, 2 twice it, and 0 nothing at all.
export class Hour extends Schema.Class<Hour, {readonly brand: unique symbol}>('components/Hour')({
	// When this hour or day stood, floored to the clock hour in UTC so idle walls stay equal and each device reads it in its own clock.
	at: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromMillis).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	health: Health,
	// What happened in it, in a word the opened tile writes under it, such as Release.
	label: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	much: Schema.Finite,
	// The highest of its chart's hours or days.
	peak: Schema.Boolean.pipe(
		Schema.withConstructorDefault(Effect.succeed(false)),
		Schema.withDecodingDefaultTypeKey(Effect.succeed(false))
	),
	// What happened in it, as a person reads it, such as `$1.42`, `42 calls` or `18 %`.
	value: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone))
}) {
	// How full something was in an hour, from 0 to 1, for what has a whole, such as a disk.
	static full(share: number) {
		return 1 + 1.6 * share
	}

	// How far its bar reaches from a dot, at 0, to the whole height, at 1 and two and a half times the usual.
	static reach(hour: Hour) {
		return Number.clamp(Number.decrement(hour.much) / 1.6, {maximum: 1, minimum: 0})
	}

	// The clock hour `ago` hours before `now`.
	static clockAt(now: DateTime.Utc, ago: number) {
		return DateTime.makeUnsafe((Math.floor(DateTime.toEpochMillis(now) / HOUR_MS) - ago) * HOUR_MS)
	}

	// The clock hour owning rolling 1-hour bucket `at` (0..HOURS-1, newest last), floored so idle walls compare equal.
	static rollingAt(now: DateTime.Utc, at: number) {
		return Hour.clockAt(DateTime.subtract(now, {minutes: 30}), Number.decrement(HOURS) - at)
	}

	// The latest index with the largest positive value, none when every bucket is empty or zero.
	static peakIndex(values: readonly Option.Option<number>[]) {
		return Option.liftPredicate(
			Array.reduce(values, {at: -1, value: 0}, (best, item, at) =>
				Option.match(item, {
					onNone: () => best,
					onSome: value => (value > 0 && value >= best.value ? {at, value} : best)
				})
			).at,
			at => at >= 0
		)
	}

	// When a bar stood, in this device's clock: an hour span (`12–13`), or its day (`19 Dec`) for a chart of days.
	static when(hour: Hour, options: {readonly days: boolean; readonly now: DateTime.Utc}) {
		return Option.map(hour.at, at => (options.days ? dayOf(at, options.now) : hourSpan(at)))
	}

	// The peak bar of a chart, when one is marked.
	static peakOf(hours: readonly Hour[]) {
		return Array.findFirst(hours, Struct.get('peak'))
	}

	// The latest bar's instant, used as the reference year when naming a chart's days.
	static end(hours: readonly Hour[]) {
		return pipe(hours, Array.last, Option.flatMap(Struct.get('at')))
	}

	// When a chart's peak was, and how much unless that is already written in `shown`.
	static peakText(
		hours: readonly Hour[],
		options: {readonly days: boolean; readonly prefix: string; readonly shown?: string}
	) {
		return pipe(
			Hour.peakOf(hours),
			Option.zipWith(Hour.end(hours), (hour, now) => ({hour, now})),
			Option.flatMap(found =>
				Option.map(Hour.when(found.hour, {days: options.days, now: found.now}), when =>
					pipe(
						found.hour.value,
						Option.filter(text => text !== options.shown),
						Option.match({
							onNone: () => `${options.prefix}${when}`,
							onSome: text => `${options.prefix}${text} · ${when}`
						})
					)
				)
			)
		)
	}
}

export type TileId = typeof TileId.Type
export const TileId = Schema.String.pipe(Schema.brand('TileId'))

export const TileActionId = Schema.String.pipe(Schema.brand('TileActionId'))
// What the button of a tile that `takes` presses.
export const PASTE = TileActionId.make('paste')

// What stands for a tile or one of its shares: an app's own icon, a company's logo, another picture's data, or a symbol in the screen's own colour.
export type TileMark = typeof TileMark.Type
export const TileMark = Schema.TaggedUnion({
	App: {app: Schema.String},
	Brand: {brand: Brand},
	Logo: {source: Schema.String},
	Symbol: {symbol: SymbolName}
})

// What ends for good once its question is answered: a delete, or a sign-out.
export class TileRemoval extends Schema.Class<TileRemoval, {readonly brand: unique symbol}>('components/TileRemoval')({
	id: TileActionId,
	kind: Schema.Literals(['delete', 'signOut']),
	question: Schema.String
}) {
	static act(removal: TileRemoval) {
		return removal.kind === 'delete' ? DELETE : SIGN_OUT
	}
}

// One of a tile's numbers over a range: every step in hundredths of what the top stands for, none where nothing was read.
export class Chart extends Schema.Class<Chart, {readonly brand: unique symbol}>('components/Chart')({
	label: Schema.String,
	// Its value now, beside its peak.
	now: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	peak: Schema.String,
	// When its peak stood, none where that is now.
	peakAt: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromMillis).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	steps: Schema.Array(Schema.OptionFromNullOr(Schema.Int))
}) {}

// A tile over the range its page asked for, drawn in place of its 24 hours.
export class Timeline extends Schema.Class<Timeline, {readonly brand: unique symbol}>('components/Timeline')({
	// The first is the one its row draws.
	charts: Schema.Array(Chart),
	from: Schema.DateTimeUtcFromMillis,
	// What happened at a step, such as Release.
	marks: Schema.Array(Schema.Struct({at: Schema.Int, label: Schema.String})),
	to: Schema.DateTimeUtcFromMillis,
	// The step it went wrong in, and since when it runs.
	troubled: Schema.OptionFromOptionalKey(Schema.Int),
	up: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromMillis)
}) {}

// One of those who share what a tile counts, drawn as a line: its mark, its name, a bar and its value.
export class TilePart extends Schema.Class<TilePart, {readonly brand: unique symbol}>('components/TilePart')({
	// It begins the shares of another whole, a step apart from those before it.
	apart: Schema.Boolean.pipe(
		Schema.withConstructorDefault(Effect.succeed(false)),
		Schema.withDecodingDefaultTypeKey(Effect.succeed(false))
	),
	mark: Schema.OptionFromOptionalKey(TileMark).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	name: Schema.String,
	// How much of its bar is full, from 0 to 1.
	share: Schema.Finite,
	value: Schema.String
}) {}

// One thing a screen watches. Its mark alone names it on the wall; its name is what VoiceOver reads and the opened tile's title.
export class Tile extends Schema.Class<Tile, {readonly brand: unique symbol}>('components/Tile')({
	// On the corner of its mark, such as the device a browser runs on. The iPhone draws it, as a web row says its name.
	badge: Schema.OptionFromOptionalKey(SymbolName).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// What its row in a list ends with while it is fine, where that is not its figure and words, such as 110 MB. The iPhone draws none.
	brief: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// Why it is odd or broken, in one line of its own words.
	cause: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// What its 24 hours measure, such as Cost, and the most in one of them, over their graph on the web.
	counted: Schema.OptionFromOptionalKey(
		Schema.Struct({label: Schema.String, peak: Schema.OptionFromOptionalKey(Schema.String)})
	).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// Nothing is set up behind it yet, so its mark is faint.
	dimmed: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	// What else the opened tile says, each a word and its value.
	facts: Schema.Array(Schema.Struct({label: Schema.String, value: Schema.String})),
	// The one number that stands large, such as 42 or 2.4×, and two or three words for it.
	figure: Schema.String,
	health: Health,
	hours: Schema.Array(Hour),
	// Its address, and its mark when it names an app of the catalog, such as `stash`.
	id: TileId,
	// What it is where a wall holds more than one kind, such as a key: the web draws a brighter line between two, and the iPhone may stand one kind small.
	kind: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	mark: Schema.OptionFromOptionalKey(TileMark).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// Its further numbers, each drawn under the first with its own 24 hours. One named as what the tile counts has the tile's own hours, so they are drawn there alone.
	measures: Schema.Array(
		Schema.Struct({
			figure: Schema.String,
			// The day it starts on, where its steps are days, each against the highest one.
			from: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
			hours: Schema.Array(Hour),
			symbol: Schema.OptionFromOptionalKey(SymbolName).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
			words: Schema.String
		})
	).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
	name: Schema.String,
	// Who took how much of what it counts, the most first. A wall a device kept from before has none.
	parts: Schema.Array(TilePart).pipe(
		Schema.withConstructorDefault(Effect.succeed([])),
		Schema.withDecodingDefaultTypeKey(Effect.succeed([]))
	),
	// It has nothing to say today, so the wall leaves it out.
	quiet: Schema.Boolean.pipe(
		Schema.withConstructorDefault(Effect.succeed(false)),
		Schema.withDecodingDefaultTypeKey(Effect.succeed(false))
	),
	removal: Schema.OptionFromOptionalKey(TileRemoval).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// Its shares are of its first further number, and the iPhone's wall shows both without opening it.
	shared: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	// Opened, it takes what the clipboard holds, such as a key, by its one filled button.
	takes: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	// Only where a page asked for a range, which the iPhone never does.
	timeline: Schema.OptionFromOptionalKey(Timeline).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// Where its opened tile leads, such as an app's own address.
	url: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// The tile that holds it: it stands inside that one, which opens into a list of them, and not on the wall.
	within: Schema.OptionFromOptionalKey(TileId).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	words: Schema.String
}) {
	// Where it opens, which its alerts and the other apps link to.
	static address(id: string) {
		return `/?tile=${encodeURIComponent(id)}`
	}

	// What stands for it: its own mark, else the icon of the app it names.
	static face(tile: Tile) {
		return Option.getOrElse(tile.mark, () => TileMark.cases.App.make({app: tile.id}))
	}

	// Whether this further number is what its own hours count.
	static counts(tile: Tile, measure: Tile['measures'][number]) {
		return Option.exists(tile.counted, counted => counted.label === measure.words)
	}

	// What VoiceOver reads of a tile on the wall.
	static spoken(tile: Tile) {
		return tile.health === 'fine' && !tile.dimmed ? `${tile.name}, fine` : `${tile.name}, ${tile.figure} ${tile.words}`
	}
}

// The kind of tile a screen stands small under the others, in place of any that holds them.
export type SmallTiles = {
	readonly kind: string
	// About how many, for the shapes before the first answer.
	readonly likely: number
}

// A whole screen, described once: the web, the iPhone and the card in T3 each draw this.
export class Wall extends Schema.Class<Wall, {readonly brand: unique symbol}>('components/Wall')({
	// A week of each tile, which the page draws in place of its tiles and lists.
	squares: Schema.OptionFromOptionalKey(Squares).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	tiles: Schema.Array(Tile)
}) {
	// What a page is sent of a wall after another one, and that joined to what it had: of the squares only what changed.
	static since(sent: Option.Option<Wall>, now: Wall) {
		return Wall.make({
			squares: Option.map(now.squares, squares => Squares.since(Option.flatMap(sent, Struct.get('squares')), squares)),
			tiles: now.tiles
		})
	}

	static joined(known: Option.Option<Wall>, next: Wall) {
		return Wall.make({
			squares: Option.map(next.squares, squares =>
				Squares.joined(Option.flatMap(known, Struct.get('squares')), squares)
			),
			tiles: next.tiles
		})
	}

	// The tiles in rows, what needs a look first.
	static ranked(wall: Wall, opened: Option.Option<string> = Option.none()) {
		const found = Array.groupBy(Wall.drawn(wall, opened), Struct.get('health'))
		return [...(found.broken ?? []), ...(found.odd ?? []), ...(found.fine ?? [])]
	}

	// Before the first answer: about as many empty tiles, or squares by their ids, the same marks over quiet ones.
	static waiting(tiles: number | readonly string[], small: Option.Option<SmallTiles> = Option.none()) {
		const bare = Predicate.isNumber(tiles)
		const likely = Option.match(small, {onNone: Function.constant(0), onSome: Struct.get('likely')})
		const ids = bare ? Array.makeBy(tiles + likely, at => `${at}`) : tiles
		return Wall.make({
			squares: bare ? Option.none() : Option.some(Squares.waiting(ids)),
			tiles: Array.map(ids, (id, at) =>
				Tile.make({
					dimmed: true,
					facts: [],
					figure: '',
					health: 'fine',
					hours: [],
					id: TileId.make(id),
					kind: pipe(
						small,
						Option.filter(() => bare && at >= tiles),
						Option.map(Struct.get('kind'))
					),
					name: bare ? '' : appTitle(id),
					words: ''
				})
			)
		})
	}

	// A tile's week, where the wall is one of squares.
	static cells(wall: Wall, tile: Tile) {
		return Option.flatMap(wall.squares, squares => Record.get(squares.rows, tile.id))
	}

	// What is read of a tile's squares in place of them: how it stands, its number, and whether anything failed in its week, however much of that is drawn.
	static spoken(wall: Wall, tile: Tile) {
		if (tile.dimmed) return tile.name
		const standing = `${tile.figure} ${tile.words}`
		if (tile.health !== 'fine') return `${tile.name}, ${standing}`
		const failed = Option.exists(Wall.cells(wall, tile), String.includes(FAILED))
		return `${tile.name}, fine, ${standing}${failed ? ', failed this week' : ''}`
	}

	// The tiles another one holds.
	static held(wall: Wall, id: TileId) {
		return Array.filter(wall.tiles, tile => Option.contains(tile.within, id))
	}

	// An opened tile, and the one on the wall it opens in: itself, or the one that holds it.
	static opened(wall: Wall, id: Option.Option<string>) {
		return pipe(
			id,
			Option.flatMap(wanted => Array.findFirst(wall.tiles, tile => tile.id === wanted)),
			Option.bindTo('tile'),
			Option.bind('on', found =>
				Array.findFirst(wall.tiles, other => other.id === Option.getOrElse(found.tile.within, () => found.tile.id))
			)
		)
	}

	// What needs a look the most, if anything does.
	static lead(wall: Wall) {
		return pipe(
			wall.tiles,
			Array.findFirst(tile => tile.health === 'broken'),
			Option.orElse(() => Array.findFirst(wall.tiles, tile => tile.health === 'odd'))
		)
	}

	static health(wall: Wall) {
		return Option.match(Wall.lead(wall), {onNone: Function.constant('fine' as const), onSome: Struct.get('health')})
	}

	// The tiles as they are drawn: what needs a look leads, and the rest keep their places. A quiet one is there only while it is opened, as by a link.
	static drawn(wall: Wall, opened: Option.Option<string> = Option.none()) {
		const tiles = Array.filter(
			wall.tiles,
			tile => Option.isNone(tile.within) && (!tile.quiet || Option.contains(opened, tile.id))
		)
		return Option.match(Wall.lead(wall), {
			onNone: () => tiles,
			onSome: lead => [lead, ...Array.filter(tiles, tile => tile !== lead)]
		})
	}

	// The tiles left out while they have nothing to say.
	static resting(wall: Wall) {
		return pipe(
			wall.tiles,
			Array.filter(tile => tile.quiet),
			Array.map(Struct.get('id')),
			HashSet.fromIterable
		)
	}

	// The wall as somebody looking at it keeps seeing it. What was quiet when they came, in `resting`, comes back at the end once it has something to say, and what turns quiet stays, so neither moves the others.
	static seated(wall: Wall, resting: HashSet.HashSet<TileId>) {
		const [seated, rested] = Array.partition(
			wall.tiles,
			Filter.fromPredicate(tile => !tile.quiet && HashSet.has(resting, tile.id))
		)
		return Wall.make({
			squares: wall.squares,
			tiles: [
				...Array.map(rested, tile =>
					tile.quiet && !HashSet.has(resting, tile.id) ? Tile.make(Struct.assign(tile, {quiet: false})) : tile
				),
				...seated
			]
		})
	}

	// The copy a device keeps for the next launch: of a failure's words only that there were some, so their line is held, and nothing to press.
	static kept(wall: Wall) {
		return Wall.make({
			squares: wall.squares,
			tiles: Array.map(wall.tiles, tile =>
				Tile.make({...Struct.omit(tile, ['removal', 'takes', 'url']), cause: Option.as(tile.cause, ''), facts: []})
			)
		})
	}
}

// A press in an opened tile, and what was pasted with it: maybe a key, so it is never written out.
export class TilePress extends Schema.Class<TilePress, {readonly brand: unique symbol}>('components/TilePress')({
	action: TileActionId,
	pasted: Schema.OptionFromOptionalKey(Schema.RedactedFromValue(Schema.String)).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	)
}) {}

// What `wallApp` in the runtime gives each surface to draw: the wall as it reads now, the tile opened, and its presses.
export type WallScreenOptions = {
	readonly accountSignOut: AccountSignOut
	// What was pressed in a tile, as `pressOf` reads it from the event.
	readonly act: View.Part<
		string,
		[event: string, pressOf: (payload: unknown) => Option.Option<TilePress>, tile: Option.Option<string>]
	>
	readonly appName: string
	// Asks before a tile's removal. A native wall asks by itself.
	readonly ask: View.Part<string, [event: string, tile: string]>
	readonly authenticate: Press
	// The tile a native wall opens, or none once it is closed.
	readonly chosen: Press
	readonly failure: Option.Option<string>
	readonly failureDismiss: Press
	readonly notice: Option.Option<string>
	readonly opened: Option.Option<string>
	readonly problem: Option.Option<{
		readonly back: boolean
		readonly signIn: boolean
		readonly signInFailed: boolean
		readonly text: string
	}>
	readonly question: Option.Option<QuestionOptions>
	// The range the page is asked for and how another is chosen, where its app has them.
	readonly range: Option.Option<{
		readonly choose: View.Part<string, [event: string, rangeOf: (payload: unknown) => Option.Option<WallRange>]>
		readonly shown: WallRange
	}>
	readonly read: PaneRead
	// What a native wall ends once its own question is answered.
	readonly remove: View.Part<string, [event: string, actionOf: (payload: unknown) => Option.Option<string>]>
	// The tiles that were quiet when somebody came to look, at the end of the wall if they no longer are.
	readonly resting: HashSet.HashSet<TileId>
	readonly retry: Press
	readonly running: boolean
	// Back closes the opened tile and `select` opens one.
	readonly selection: Omit<Selection, 'id'>
	readonly signingIn: boolean
	readonly wall: Option.Option<Wall>
}

// Where a wall stands and whether one of its tiles is opened.
type WallShape = {readonly columns: number; readonly lead: {readonly across: number; readonly down: number}}

export type Stand = {readonly health: Health; readonly opened: boolean; readonly wide: boolean}

// Of the plans there is room for, the one that leaves the last tile the fewest cells to fill beside its own.
function evenest(count: number, plans: Array.NonEmptyReadonlyArray<WallShape>) {
	return Array.min(
		plans,
		Order.mapInput(Order.Number, (plan: WallShape) => {
			const cells = Number.decrement(count) + plan.lead.across * plan.lead.down
			return Math.ceil(cells / plan.columns) * plan.columns - cells
		})
	)
}

function columnsOf(count: number, options: Stand) {
	if (count <= 1) return {columns: 1, lead: ONE}
	if (options.opened) {
		return {columns: 4, lead: {across: 2, down: Number.max(1, Math.ceil(Number.decrement(count) / 2))}}
	}
	if (options.health === 'odd') {
		return evenest(count, [
			{columns: 3, lead: {across: 2, down: 1}},
			{columns: 3, lead: {across: 2, down: 2}}
		])
	}
	// As tall as the tiles beside it, up to three.
	if (options.health === 'broken') {
		const most = Number.decrement(count)
		return evenest(count, [
			{columns: 4, lead: {across: 3, down: Number.min(most, 3)}},
			{columns: 4, lead: {across: 3, down: Number.min(most, 2)}}
		])
	}
	if (options.wide) {
		if (count <= 4) return {columns: count, lead: ONE}
		return evenest(count, [
			{columns: 4, lead: ONE},
			{columns: 5, lead: ONE},
			{columns: 3, lead: ONE}
		])
	}
	return {columns: count > 8 ? 3 : 2, lead: ONE}
}

// Trouble takes the largest piece; the last tile takes what is left, so none is empty. `wide` is an open Duo or a desktop, where an opened tile takes one half and the rest the other.
export function planOf(count: number, options: Stand) {
	return columnsOf(count, {...options, opened: options.opened && options.wide})
}

// The two plans a screen may need: folded or on a phone, and open, where a small tile opens among the large ones.
export function plansOf(wall: Wall, id: Option.Option<string>, small: readonly Tile[] = []) {
	const health = Wall.health(wall)
	const count = Wall.drawn(wall, id).length
	const joins = Array.some(small, tile => Option.contains(id, tile.id)) ? 1 : 0
	const options = {opened: Option.isSome(id)}
	return {
		narrow: planOf(count, {...options, health, wide: false}),
		wide: planOf(count + joins, {...options, health, wide: true})
	}
}

// The colour a tile's day is drawn in: its app's, else the one of the app whose screen it stands on.
export function tileColor(tile: Tile, app: string) {
	return pipe(
		TILE_COLORS,
		Record.get(tile.id),
		Option.orElse(() => Record.get(TILE_COLORS, app))
	)
}

// The colour of a share's bar where it is an app; any other takes its tile's.
export function partColor(part: TilePart) {
	return pipe(
		part.mark,
		Option.filter(TileMark.isAnyOf(['App'])),
		Option.flatMap(mark => Record.get(TILE_COLORS, mark.app))
	)
}
