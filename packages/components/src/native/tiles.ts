import {Array, Equal, Function, Option, Predicate, Record, Schema, String, Struct, pipe} from 'effect'

import {packageView} from './swift-ui.ts'

import {appIcons} from '#src/shared/icons.ts'
import {brandMarks} from '#src/shared/marks.ts'
import {MASONRY_GAP, masonry} from '#src/shared/masonry.ts'
import type {Press, SFSymbol, ToolbarOptions} from '#src/shared/model.ts'
import {panelPage} from '#src/shared/panels.ts'
import {Hour, Tile, TileLabel, TileMark, TileRemoval} from '#src/shared/wall.ts'

const icons: Record.ReadonlyRecord<string, string> = appIcons

// The last 24 hours of a tile or of one of its numbers, or its last 30 days when `days` is true.
function dayOf(hours: Tile['hours'], options: {readonly days: boolean}) {
	const now = Hour.end(hours)
	return Array.map(hours, hour => ({
		health: hour.health,
		label: Option.getOrUndefined(hour.label),
		none: hour.much === 0,
		reach: Hour.reach(hour),
		short: Option.getOrUndefined(Option.map(hour.value, value => Hour.short(value))),
		time: Option.getOrUndefined(Option.flatMap(now, end => Hour.when(hour, {days: options.days, now: end}))),
		value: Option.getOrUndefined(hour.value)
	}))
}

// A mark as a picture, and whether its pixels show, as an app's own do; or its symbol.
export const iconOf = TileMark.match({
	App: mark =>
		pipe(icons, Record.get(mark.app), Option.match({onNone: () => ({}), onSome: source => ({pixel: true, source})})),
	Brand: mark => ({pixel: false, source: brandMarks[mark.brand]}),
	Logo: mark => ({pixel: false, source: mark.source}),
	Person: mark => ({initial: String.toUpperCase(String.takeLeft(mark.name, 1)), person: mark.source}),
	Symbol: Struct.pick(['symbol'])
})

// Each row keeps its scroll target through a fold. Charts and shares refer to the
// same readings the closed tile draws, never another copy of them.
function cardRow<Content>(id: string, content: Content) {
	return {content, id}
}

function openedCard(tile: Tile) {
	const link = Option.map(tile.url, url => ({label: 'Open', symbol: 'arrow.up.right', url}))
	const alone = !tile.takes && Option.isNone(link) && Array.isReadonlyArrayEmpty(tile.acts)
	const day =
		Array.isReadonlyArrayNonEmpty(tile.hours) && !Array.some(tile.measures, measure => Tile.counts(tile, measure))
	const peak = Option.getOrUndefined(Hour.peakText(tile.hours, {days: false, prefix: 'Peak '}))
	return [
		cardRow('name', {name: {}}),
		cardRow('figure', {figure: {}}),
		...Option.toArray(
			Option.map(tile.cause, text => cardRow('cause', {cause: {text: String.isEmpty(text) ? ' ' : text}}))
		),
		...(Array.isReadonlyArrayNonEmpty(tile.facts) ? [cardRow('facts', {facts: {items: tile.facts}})] : []),
		...(day ? [cardRow('day', {day: {height: 48, peak, title: 'Last 24 hours'}})] : []),
		...Array.flatMap(tile.measures, (item, measure) => {
			const header = cardRow(item.words, {
				measure: {name: item.words, symbol: Option.getOrUndefined(item.symbol), value: item.figure}
			})
			if (Array.isReadonlyArrayEmpty(item.hours)) return [header]
			const high = Hour.peakText(item.hours, {days: Option.isSome(item.from), prefix: 'Peak ', shown: item.figure})
			return [
				header,
				cardRow(`${item.words} day`, {day: {height: 36, measure, peak: Option.getOrUndefined(high), title: item.words}})
			]
		}),
		...Array.map(tile.parts, (part, index) => {
			const distance = part.apart ? 24 : 14
			return cardRow(`part ${index}`, {share: {gap: index === 0 ? undefined : distance, index}})
		}),
		...(alone && Option.isNone(tile.removal)
			? []
			: [cardRow('acts', {actions: {alone, link: Option.getOrUndefined(link), paste: tile.takes}})])
	]
}

// A wall's tile as its Swift view reads it.
export function tileData(tile: Tile) {
	return {
		...Struct.pick(tile, ['acts', 'dimmed', 'figure', 'health', 'id', 'name', 'shared', 'words']),
		badge: Option.getOrUndefined(tile.badge),
		card: openedCard(tile),
		hours: dayOf(tile.hours, {days: false}),
		icon: iconOf(Tile.face(tile)),
		labels: Array.map(tile.labels, label => ({
			...Struct.pick(label, ['look', 'name']),
			id: Option.getOrUndefined(label.id),
			spoken: TileLabel.spoken(label, tile)
		})),
		measures: Array.map(tile.measures, measure => dayOf(measure.hours, {days: Option.isSome(measure.from)})),
		page: false,
		past: Option.isSome(tile.past),
		removal: Option.getOrUndefined(
			Option.map(tile.removal, removal => ({...TileRemoval.act(removal), id: removal.id, question: removal.question}))
		),
		row: false,
		small: false,
		spoken: Tile.spoken(tile)
	}
}

// A logo stands whole over the title, a picture fills the tile.
export type ItemMarkKind = typeof ItemMarkKind.Type
export const ItemMarkKind = Schema.Literals(['logo', 'picture'])

// What stands for an item on its tile.
export type ItemMarkOptions = {
	readonly kind: ItemMarkKind
	// Where it is: an address, or a path the page around the list fetches.
	readonly source?: string | undefined
	// The symbol that stands in while there is no picture.
	readonly symbol?: SFSymbol | undefined
	// Its picture is on its way and not to be asked for now, as it just failed.
	readonly waits?: boolean | undefined
}

// Something a picture tile can do behind a long press, heard by the list's `choose` with this id.
export type TileActOptions = {
	readonly destructive?: boolean | undefined
	readonly disabled?: boolean | undefined
	readonly id: string
	readonly label: string
	readonly symbol: SFSymbol
}

// One tile as plain data: its picture over the whole of it, or its title under its mark. Only the id and the title are needed; a part left out takes no room.
export type TileOptions = {
	readonly acts?: readonly TileActOptions[] | undefined
	readonly copyLink?: string | undefined
	// Its `value` stands in the app's tint.
	readonly fresh?: boolean | undefined
	readonly id: string
	// What VoiceOver reads instead of its title.
	readonly label?: string | undefined
	readonly mark?: ItemMarkOptions | undefined
	// A write on it is in flight: it waits, dimmed.
	readonly pending?: boolean | undefined
	// How much of it was read, from 0 to 1: that share of it goes dark, from the right.
	readonly progress?: number | undefined
	// Before its `value`.
	readonly symbol?: SFSymbol | undefined
	readonly title: string
	// Its `value` stands on red, such as how long a save is stuck.
	readonly tone?: 'error' | undefined
	// A few letters small on its corner.
	readonly value?: string | undefined
}

// Where the tiles stand, drawn for each width a phone has: Swift takes the one that fits its own.
export type TileShapeOptions = {
	// A manga page of slanted panels, from `pagesOf`.
	readonly pages?: ReturnType<typeof pagesOf> | undefined
	// Each picture in its own shape, from `wallsOf`.
	readonly walls?: ReturnType<typeof wallsOf> | undefined
}

// Folded a page is one phone wide, open two.
export function pagesOf(count: number) {
	return Array.map([1, 2], slabs => panelPage(count, slabs))
}

// In as many columns as the Duo may fit: folded, open upright and open lying.
export function wallsOf(shapes: readonly Option.Option<number>[]) {
	return Array.map([3, 4, 5, 6], columns => {
		const wall = {columns, gap: MASONRY_GAP.round}
		return {...wall, boxes: masonry(shapes, wall)}
	})
}

// What a wall or a page holds until it is known; `pictures` where that is a picture each.
export function tileBones(count: number, options: {readonly pictures?: boolean} = {}) {
	return Array.makeBy(count, index => ({
		id: `${index}`,
		label: index === 0 ? 'Loading' : undefined,
		mark: options.pictures === true ? {kind: 'picture' as const, source: '', waits: true} : undefined,
		pending: true,
		title: ''
	}))
}

const tileListView = packageView<{readonly accent: string; readonly shape: string; readonly tiles: string}>(
	'TileListView',
	['act', 'lost', 'open']
)

export const PlainData = Schema.fromJsonString(Schema.Unknown)

// Plain data for a Swift view.
export function encodeJson(value: object) {
	// oxlint-disable-next-line effecttsgo/schema-sync -- made here from values already decoded, for a view drawn at once
	return Schema.encodeSync(PlainData)(value)
}

// The act chosen, as a native view reports it.
export function chosenAct(payload: unknown) {
	return Option.map(Schema.decodeUnknownOption(Schema.Struct({act: Schema.NonEmptyString}))(payload), Struct.get('act'))
}

// A tile's drawing kept with its item, so a change to one item of thousands draws one tile. `draw` may read only the item and the `look` beside it, such as whether a write on it waits.
export function tilesOf<Item extends object, Look>(draw: (item: Item, look: Look) => TileOptions) {
	const kept = new WeakMap<Item, {readonly look: Look; readonly tile: TileOptions}>()
	return (item: Item, look: Look) => {
		const known = kept.get(item)
		if (Predicate.isNotUndefined(known) && Equal.equals(known.look, look)) return known.tile
		const tile = draw(item, look)
		kept.set(item, {look, tile})
		return tile
	}
}

// Kept with its value, so a screen drawn again for another reason hands on the same text.
const encoded = Function.memoize(encodeJson)

// A grid of pictures fed with data: Swift draws only the tiles on screen and redraws only those whose data changed, so thousands open at once. A tile opens through `open`, made with `chooseRow`, and its acts reach `choose` by their id.
export function tileList<M>(options: {
	// The app's own colour, such as `APP_TINTS.stash.dark`.
	readonly accent: string
	readonly choose?: ToolbarOptions['choose'] | undefined
	readonly key: string
	// Hears a picture that would not load, made with `lostPicture`.
	readonly lost?: Press | undefined
	readonly open: Press
	readonly shape: TileShapeOptions
	readonly tiles: readonly TileOptions[]
}) {
	const opens = options.open(
		tileListView<M>()
			.key(options.key)
			.prop('accent', options.accent)
			.prop('tiles', encoded(options.tiles))
			.prop('shape', encoded(options.shape)),
		'open'
	)
	const lost = Predicate.isUndefined(options.lost) ? opens : options.lost(opens, 'lost')
	return Predicate.isUndefined(options.choose) ? lost : options.choose(lost, 'act', chosenAct)
}
