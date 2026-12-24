import {Array, Equal, Hash, MutableRef, Option, Predicate, Record, Schema, String, Struct, Tuple, pipe} from 'effect'

import {packageView} from './swift-ui.ts'

import {asciiJson} from '#src/shared/format.ts'
import {appIcons} from '#src/shared/icons.ts'
import {brandMarks} from '#src/shared/marks.ts'
import type {Press, SFSymbol, ToolbarOptions} from '#src/shared/model.ts'
import {Hour, Tile, TileMark, TileRemoval} from '#src/shared/wall.ts'

const icons: Record.ReadonlyRecord<string, string> = appIcons

// The names of the pictures drawn lately, so one shared by thousands of rows is read once.
const PICTURE_NAMES = MutableRef.make<Readonly<Record<string, string>>>({})
// Lists hold a few logos each; past this many the names are worked out again, so pictures long gone are not kept.
const PICTURES_NAMED = 128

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
		// Its picture, and whether its pixels show, as an app's own do; or its symbol.
		icon: Option.match(tile.mark, {
			onNone: () =>
				pipe(icons, Record.get(tile.id), Option.match({onNone: () => ({}), onSome: source => ({pixel: true, source})})),
			onSome: TileMark.match({
				Brand: mark => ({pixel: false, source: brandMarks[mark.brand]}),
				Logo: mark => ({pixel: false, source: mark.source}),
				Symbol: Struct.pick(['symbol'])
			})
		}),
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

// A logo stands whole over the title, a picture fills the tile.
export type ItemMarkKind = typeof ItemMarkKind.Type
export const ItemMarkKind = Schema.Literals(['logo', 'picture'])

// What stands for an item on its tile.
export type ItemMarkOptions = {
	readonly kind: ItemMarkKind
	// Where it is: a file on the device, an address or inline data.
	readonly source?: string | undefined
	// The symbol that stands in while there is no picture.
	readonly symbol?: SFSymbol | undefined
	// The app’s own name for a picture: without a `source` the list asks for it through `wants` once it rests on screen, and one that fails is told by it.
	readonly wants?: string | undefined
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
	readonly dimmed?: boolean | undefined
	// Its `value` stands in the app's tint.
	readonly fresh?: boolean | undefined
	readonly id: string
	// What VoiceOver reads instead of its title.
	readonly label?: string | undefined
	readonly mark?: ItemMarkOptions | undefined
	// A write on it is in flight: it waits, dimmed.
	readonly pending?: boolean | undefined
	// How far it was read, from 0 to 1.
	readonly progress?: number | undefined
	// Before its `value`.
	readonly symbol?: SFSymbol | undefined
	readonly title: string
	// Its trouble in the place of its picture, made with `tileData`.
	readonly trouble?: TileData | undefined
	// A few letters small on its corner.
	readonly value?: string | undefined
}

// How many tiles stand to a line.
export type TileShapeOptions = {
	// The first stands two columns wide beside three lines of the others, such as the chapter being read.
	readonly leads: boolean
	readonly narrow: number
	// Width over height.
	readonly shape: number
	readonly wide: number
}

const tileListView = packageView<{
	readonly accent: string
	readonly pictures: string
	readonly shape: string
	readonly tiles: string
	readonly title: string
}>('TileListView', ['act', 'lost', 'open', 'wants'])

export const PlainData = Schema.fromJsonString(Schema.Unknown)

// Plain data for a Swift view, which reads one item only when it draws it.
export function encodeJson(value: object) {
	// oxlint-disable-next-line effecttsgo/schema-sync -- made here from values already decoded, for a view drawn at once
	return Schema.encodeSync(PlainData)(value)
}

// A tile's line, and the inline picture it draws, under its name.
type SentTile = {readonly line: string; readonly picture: Option.Option<readonly [name: string, source: string]>}

const sentTiles = new WeakMap<TileOptions, SentTile>()

// Inline data, such as a bundled logo, crosses once under a name, however many rows draw it. The name is worked out once too: reading a whole picture for each of thousands of rows is most of a second on a phone.
function pictureName(source: string) {
	const names = MutableRef.get(PICTURE_NAMES)
	const known = names[source]
	if (Predicate.isNotUndefined(known)) return known
	const name = `#${Hash.string(source)}.${source.length}`
	MutableRef.set(PICTURE_NAMES, {...(Record.size(names) < PICTURES_NAMED ? names : {}), [source]: name})
	return name
}

function sentTile(item: TileOptions) {
	const known = sentTiles.get(item)
	if (Predicate.isNotUndefined(known)) return known
	const picture = pipe(
		Option.fromUndefinedOr(item.mark?.source),
		Option.filter(String.startsWith('data:')),
		Option.map(source => Tuple.make(pictureName(source), source))
	)
	const drawn = Option.match(picture, {
		onNone: () => item,
		onSome: named => ({...item, mark: {...item.mark, source: named[0]}})
	})
	const sent = {line: `${item.id}\t${asciiJson(encodeJson(drawn))}`, picture} satisfies SentTile
	sentTiles.set(item, sent)
	return sent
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

// A grid of pictures fed with data: Swift draws only the tiles on screen and redraws only those whose data changed, so thousands open at once. A tile opens through `open`, made with `chooseRow`, and its acts reach `choose` by their id.
export function tileList<M>(options: {
	// The app's muted tint, such as `APP_TINTS.stash.dark`.
	readonly accent: string
	readonly choose?: ToolbarOptions['choose'] | undefined
	readonly key: string
	// Hears a picture that would not load, made with `lostPicture`.
	readonly lost: Press
	readonly open: Press
	readonly shape: TileShapeOptions
	readonly tiles: readonly TileOptions[]
	// Over the tiles, such as why they may be out of date.
	readonly title?: string | undefined
	// Hears the names of the pictures on screen the app has not fetched, made with `wantPictures`.
	readonly wants?: Press | undefined
}) {
	// Every tile as one text, a line each, and the pictures they share: thousands reach Swift as one value, and the same text again changes nothing. A tile already sent as the same object is not written again, which `tilesOf` keeps true. Pictures are told apart by their short names, never by comparing the pictures of every tile.
	const sent = Array.map(options.tiles, sentTile)
	const opens = options.open(
		tileListView<M>()
			.key(options.key)
			.prop('accent', options.accent)
			.prop('tiles', pipe(sent, Array.map(Struct.get('line')), Array.join('\n')))
			.prop(
				'pictures',
				pipe(
					sent,
					Array.map(Struct.get('picture')),
					Array.getSomes,
					Record.fromEntries,
					Record.toEntries,
					Array.map(Array.join('\t')),
					Array.join('\n')
				)
			)
			.prop('shape', encodeJson(options.shape))
			.prop('title', options.title ?? ''),
		'open'
	)
	const lost = options.lost(opens, 'lost')
	const wants = Predicate.isUndefined(options.wants) ? lost : options.wants(lost, 'wants')
	return Predicate.isUndefined(options.choose) ? wants : options.choose(wants, 'act', chosenAct)
}
