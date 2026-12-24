import {Array, Equal, Hash, MutableRef, Option, Predicate, Record, Schema, String, Struct, pipe} from 'effect'

import type {ItemMarkOptions} from './mark.ts'
import type {Leaf} from './pane.ts'
import {packageView} from './swift-ui.ts'
import type {Theme} from './theme.ts'

import {asciiJson} from '#src/shared/format.ts'
import type {Press, SFSymbol, ToolbarOptions} from '#src/shared/model.ts'
import type {State} from '#src/shared/tokens.ts'
import {iphonePalettes} from '#src/shared/tokens.ts'
import {Hour, Tile, TileRemoval} from '#src/shared/wall.ts'

// The names of the pictures drawn lately, so one shared by thousands of rows is read once.
const PICTURE_NAMES = MutableRef.make<Readonly<Record<string, string>>>({})
// Lists hold a few logos each; past this many the names are worked out again, so pictures long gone are not kept.
const PICTURES_NAMED = 128

// Where a row offers an act: behind a long press alone, also under a swipe, the first one taken by a full swipe, or as a round button standing in the row.
export type ActPlace = typeof ActPlace.Type
export const ActPlace = Schema.Literals(['button', 'menu', 'swipe'])

// Where a section stands: only where the page has one column, or only where something stands beside it.
export type SectionShown = typeof SectionShown.Type
export const SectionShown = Schema.Literals(['narrow', 'wide'])

// The last 24 hours of a tile or of one of its numbers.
function dayOf(hours: Tile['hours']) {
	return Array.map(hours, hour => ({
		health: hour.health,
		label: Option.getOrUndefined(hour.label),
		none: hour.much === 0,
		reach: Hour.reach(hour)
	}))
}

// A wall's tile as its Swift view reads it.
export function tileData(tile: Tile) {
	return {
		...Struct.pick(tile, ['dimmed', 'facts', 'figure', 'health', 'id', 'name', 'words']),
		action: Option.getOrUndefined(tile.action),
		cause: Option.getOrUndefined(tile.cause),
		held: [],
		hours: dayOf(tile.hours),
		icon: {...Option.getOrUndefined(Tile.picture(tile)), symbol: Option.getOrUndefined(Tile.symbol(tile))},
		measures: Array.map(tile.measures, measure => ({
			...Struct.pick(measure, ['figure', 'words']),
			hours: dayOf(measure.hours)
		})),
		removal: Option.getOrUndefined(
			Option.map(tile.removal, removal => ({...TileRemoval.act(removal), id: removal.id, question: removal.question}))
		),
		spoken: Tile.spoken(tile),
		url: Option.getOrUndefined(tile.url)
	}
}

export type TileData = ReturnType<typeof tileData>

// Something a row can do, heard by the list's `choose` with this id.
export type RowActOptions = {
	readonly destructive?: boolean | undefined
	readonly disabled?: boolean | undefined
	readonly id: string
	readonly label: string
	// Whether this is the answer a pair of round buttons leads with, such as Allow beside Deny; left out, a button stands alone and says its word.
	readonly leads?: boolean | undefined
	// Behind a long press by default.
	readonly place?: ActPlace | undefined
	// What VoiceOver reads of a button, such as `Allow nora`; its label by default.
	readonly spoken?: string | undefined
	readonly symbol: SFSymbol
}

// Each a fraction of the chart's height, as the row's JSON holds them; one not read leaves the line open.
export type RowPointsEncoded = readonly (number | undefined)[]

// The row's history: a line at the row's end, or bars across it under its words.
export type RowChartOptions = {
	readonly bars?: boolean | undefined
	readonly points: RowPointsEncoded
	readonly tone?: State | undefined
	// The points in the tone, by their index; all of them by default.
	readonly toned?: readonly number[] | undefined
}

// Where the row's part lies within the whole, from 0 to 1, such as a span within its run.
export type RowSpanOptions = {readonly from: number; readonly to: number; readonly tone?: State | undefined}

// One row as plain data. Only the title is needed; a part left out takes no room.
export type RowOptions = {
	readonly acts?: readonly RowActOptions[] | undefined
	readonly chart?: RowChartOptions | undefined
	readonly dimmed?: boolean | undefined
	readonly end?: ItemMarkOptions | undefined
	// A dot in the app's tint before the title. Given at all, even as false, the row keeps the dot's room, so a list's titles start on one edge. On a tile, its `value` stands in that tint.
	readonly fresh?: boolean | undefined
	readonly id: string
	// What VoiceOver reads instead of the row's words.
	readonly label?: string | undefined
	// Opens something outside the app.
	readonly leaves?: boolean | undefined
	// Under the title: a state in its tone, then a quiet `rest`.
	readonly line?: string | undefined
	readonly lineMark?: ItemMarkOptions | undefined
	readonly lineTone?: State | undefined
	// How many lines the title may take; one by default.
	readonly lines?: number | undefined
	readonly mark?: ItemMarkOptions | undefined
	// A write on the row is in flight: it waits, dimmed.
	readonly pending?: boolean | undefined
	// How far a tile was read, from 0 to 1.
	readonly progress?: number | undefined
	readonly rest?: string | undefined
	readonly span?: RowSpanOptions | undefined
	// Opens nothing.
	readonly still?: boolean | undefined
	readonly strong?: boolean | undefined
	readonly title: string
	// A tile whose trouble stands in the place of its picture, made with `tileData`.
	readonly trouble?: TileData | undefined
	readonly value?: string | undefined
	readonly valueTone?: State | undefined
}

// Each row as a picture over its whole tile, this many to a line, with its `value` small on it after its `lineMark`'s symbol; one without a picture says its title under its mark.
export type RowTilesOptions = {
	// The first stands two columns wide beside three lines of the others, such as the chapter being read.
	readonly leads?: boolean | undefined
	readonly narrow: number
	// Width over height.
	readonly shape: number
	readonly wide: number
}

// Rows or a grid of them, after the app's own drawing where it has one, such as a chart.
export type RowSectionOptions<M> = {
	// The drawing stands on the page itself, without a card, in the title's place.
	readonly bare?: boolean | undefined
	readonly content?: Leaf<M> | undefined
	readonly id: string
	// At the title's end, such as a count.
	readonly note?: string | undefined
	readonly rows?: readonly RowOptions[] | undefined
	// Everywhere by default.
	readonly shown?: SectionShown | undefined
	readonly tiles?: RowTilesOptions | undefined
	readonly title?: string | undefined
}

// The one thing a page says first, large, and the line under it.
export type RowLeadOptions = {
	readonly line?: string | undefined
	readonly lineTone?: State | undefined
	readonly title: string
	readonly tone?: State | undefined
}

type RowListEncoded = {
	readonly accent: string
	readonly error: string
	readonly healthy: string
	readonly lead: string
	readonly more: boolean
	readonly pictures: string
	readonly place: string
	readonly refreshes: boolean
	readonly rows: string
	readonly sections: string
	readonly selected: string
	readonly warning: string
}

const rowListView = packageView<RowListEncoded>('RowListView', {
	topAct: (node, payload: unknown, host) => host.fire(node, 'act', payload),
	topLost: (node, payload: unknown, host) => host.fire(node, 'lost', payload),
	topMore: (node, payload: unknown, host) => host.fire(node, 'more', payload),
	topOpen: (node, payload: unknown, host) => host.fire(node, 'open', payload),
	topRefresh: (node, payload: unknown, host) => host.fire(node, 'refresh', payload),
	topWants: (node, payload: unknown, host) => host.fire(node, 'wants', payload)
})

// The state inks a Swift view draws tones in.
export function inksOf(theme: Theme, accent: string) {
	return {accent, ...Struct.pick(iphonePalettes[theme.scheme], ['error', 'healthy', 'warning'])}
}

export type PlainData = typeof PlainData.Type
export const PlainData = Schema.fromJsonString(Schema.Unknown)

// Plain data for a Swift view, which reads one item only when it draws it.
export function encodeJson(value: object) {
	// oxlint-disable-next-line effecttsgo/schema-sync -- made here from values already decoded, for a view drawn at once
	return Schema.encodeSync(PlainData)(value)
}

export type MarkedOptions = {
	readonly end?: ItemMarkOptions | undefined
	readonly id: string
	readonly lineMark?: ItemMarkOptions | undefined
	readonly mark?: ItemMarkOptions | undefined
}

// A row's line, and the inline pictures it draws, each under its name.
type SentItem = {readonly line: string; readonly pictures: Readonly<Record<string, string>>}

const sentItems = new WeakMap<MarkedOptions, SentItem>()

// Inline data, such as a bundled logo, crosses once under a name, however many rows draw it. The name is worked out once too: reading a whole picture for each of thousands of rows is most of a second on a phone.
function pictureName(source: string) {
	const names = MutableRef.get(PICTURE_NAMES)
	const known = names[source]
	if (Predicate.isNotUndefined(known)) return known
	const name = `#${Hash.string(source)}.${source.length}`
	MutableRef.set(PICTURE_NAMES, {...(Record.size(names) < PICTURES_NAMED ? names : {}), [source]: name})
	return name
}

function sentItem(item: MarkedOptions) {
	const known = sentItems.get(item)
	if (Predicate.isNotUndefined(known)) return known
	const marks = pipe(
		{end: item.end, lineMark: item.lineMark, mark: item.mark},
		Record.filter(Predicate.isNotUndefined),
		Record.filter(mark => String.startsWith(mark.source ?? '', 'data:'))
	)
	const sent = {
		line: `${item.id}\t${asciiJson(
			encodeJson({...item, ...Record.map(marks, mark => ({...mark, source: pictureName(mark.source ?? '')}))})
		)}`,
		pictures: Record.mapEntries(marks, mark => [pictureName(mark.source ?? ''), mark.source ?? ''])
	} satisfies SentItem
	sentItems.set(item, sent)
	return sent
}

// Every item as one text, a line each, and the pictures they share: thousands reach Swift as one value, and the same text again changes nothing. An item already sent as the same object is not written again, which `rowsOf` keeps true of a list's rows. Pictures are told apart by their short names, never by comparing the pictures of every row.
export function encodeItems(items: readonly MarkedOptions[]) {
	const sent = Array.map(items, sentItem)
	return {
		items: pipe(sent, Array.map(Struct.get('line')), Array.join('\n')),
		pictures: pipe(
			sent,
			Array.flatMap(item => Record.toEntries(item.pictures)),
			Record.fromEntries,
			Record.toEntries,
			Array.map(Array.join('\t')),
			Array.join('\n')
		)
	}
}

// The act chosen, as a native view reports it.
export function chosenAct(payload: unknown) {
	return Option.map(Schema.decodeUnknownOption(Schema.Struct({act: Schema.NonEmptyString}))(payload), Struct.get('act'))
}

// A row's drawing kept with its item, so a change to one item of thousands draws one row. `draw` may read only the item and the `look` beside it, such as whether a write on it waits.
export function rowsOf<Item extends object, Look>(draw: (item: Item, look: Look) => RowOptions) {
	const kept = new WeakMap<Item, {readonly look: Look; readonly row: RowOptions}>()
	return (item: Item, look: Look) => {
		const known = kept.get(item)
		if (Predicate.isNotUndefined(known) && Equal.equals(known.look, look)) return known.row
		const row = draw(item, look)
		kept.set(item, {look, row})
		return row
	}
}

// A list fed with data: Swift draws only the rows on screen and redraws only those whose data changed, so thousands open at once. The app's own drawings, such as a chart, stand between its rows as sections. A row opens through `open`, made with `chooseRow`, and its acts reach `choose` by their id, as a toolbar's do.
export function rowList<M>(options: {
	// The app's muted tint, such as `APP_TINTS.stash.dark`.
	readonly accent: string
	readonly choose?: ToolbarOptions['choose'] | undefined
	readonly key: string
	readonly lead?: RowLeadOptions | undefined
	// Hears a picture that would not load, made with `lostPicture`.
	readonly lost?: Press | undefined
	// Asked for as the last row nears, while more follow it.
	readonly more?: Press | undefined
	readonly open: Press
	// What the list shows, such as one app's runs: another place starts at its own top.
	readonly place?: string | undefined
	// A pull asks again; without it the list does not pull.
	readonly refresh?: Press | undefined
	readonly sections: readonly RowSectionOptions<M>[]
	readonly selected?: string | undefined
	readonly theme: Theme
	// Hears the names of the pictures on screen the app has not fetched, made with `wantPictures`.
	readonly wants?: Press | undefined
}) {
	const inks = inksOf(options.theme, options.accent)
	// One with nothing to show takes no room, title and all.
	const sections = Array.filter(
		options.sections,
		section => Predicate.isNotUndefined(section.content) || Array.isReadonlyArrayNonEmpty(section.rows ?? [])
	)
	const feed = encodeItems(Array.flatMap(sections, section => section.rows ?? []))

	const view = rowListView<M>()
		.key(options.key)
		.prop('accent', inks.accent)
		.prop('error', inks.error)
		.prop('healthy', inks.healthy)
		.prop('warning', inks.warning)
		.prop('rows', feed.items)
		.prop('pictures', feed.pictures)
		.prop(
			'sections',
			encodeJson(
				Array.map(sections, section => ({
					...Struct.pick(section, ['bare', 'id', 'note', 'shown', 'tiles', 'title']),
					count: section.rows?.length ?? 0,
					drawn: Predicate.isNotUndefined(section.content)
				}))
			)
		)
		.prop('lead', Predicate.isUndefined(options.lead) ? '' : encodeJson(options.lead))
		.prop('selected', options.selected ?? '')
		.prop('place', options.place ?? '')
		.prop('refreshes', Predicate.isNotUndefined(options.refresh))
		.prop('more', Predicate.isNotUndefined(options.more))
		.children(...pipe(options.sections, Array.map(Struct.get('content')), Array.filter(Predicate.isNotUndefined)))
	const opens = options.open(view, 'open')
	const wants = Predicate.isUndefined(options.wants) ? opens : options.wants(opens, 'wants')
	const lost = Predicate.isUndefined(options.lost) ? wants : options.lost(wants, 'lost')
	const refreshes = Predicate.isUndefined(options.refresh) ? lost : options.refresh(lost, 'refresh')
	const more = Predicate.isUndefined(options.more) ? refreshes : options.more(refreshes, 'more')
	return Predicate.isUndefined(options.choose) ? more : options.choose(more, 'act', chosenAct)
}
