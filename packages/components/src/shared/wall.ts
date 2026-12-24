import {Array, Effect, Function, Number, Option, Schema, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import type {AccountSignOut, Press, Selection} from './model.ts'
import type {PaneRead} from './panes.ts'
import type {Scheme} from './tokens.ts'

// What an ordinary tile takes of a wall.
const ONE = {across: 1, down: 1} as const

// How something stands: as usual, unlike its usual, or not working.
export type Health = typeof Health.Type
export const Health = Schema.Literals(['broken', 'fine', 'odd'])

// How many hours a tile's shape draws, the newest last.
export const HOURS = 24

// One hour against the usual hour: 1 is the usual, 2 twice it, and 0 nothing at all.
export class Hour extends Schema.Class<Hour, {readonly brand: unique symbol}>('components/Hour')({
	health: Health,
	much: Schema.Finite
}) {
	// How far its bar reaches from a dot, at 0, to the whole height, at 1 and two and a half times the usual.
	static reach(hour: Hour) {
		return Number.clamp(Number.decrement(hour.much) / 1.6, {maximum: 1, minimum: 0})
	}
}

export type TileId = typeof TileId.Type
export const TileId = Schema.String.pipe(Schema.brand('TileId'))

export type TileActionId = typeof TileActionId.Type
export const TileActionId = Schema.String.pipe(Schema.brand('TileActionId'))

// What a tile offers once opened, the one filled button under it. One already done only says so.
export class TileAction extends Schema.Class<TileAction, {readonly brand: unique symbol}>('components/TileAction')({
	done: Schema.Boolean,
	id: TileActionId,
	label: Schema.String
}) {}

// One thing a screen watches. Its mark alone names it on the wall; its name is what VoiceOver reads and the opened tile's title.
export class Tile extends Schema.Class<Tile, {readonly brand: unique symbol}>('components/Tile')({
	action: Schema.OptionFromOptionalKey(TileAction).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// Why it is odd or broken, in one line of its own words.
	cause: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// What else the opened tile says, each a word and its value.
	facts: Schema.Array(Schema.Struct({label: Schema.String, value: Schema.String})),
	// The one number that stands large, such as 42 or 2.4×, and two or three words for it.
	figure: Schema.String,
	health: Health,
	hours: Schema.Array(Hour),
	// Its address and its mark: an app of the catalog, such as `stash`.
	id: TileId,
	name: Schema.String,
	words: Schema.String
}) {
	// What VoiceOver reads of a tile on the wall.
	static spoken(tile: Tile) {
		return tile.health === 'fine' ? `${tile.name}, fine` : `${tile.name}, ${tile.figure} ${tile.words}`
	}
}

// A whole screen, described once: the web, the iPhone and the card in T3 each draw this.
export class Wall extends Schema.Class<Wall, {readonly brand: unique symbol}>('components/Wall')({
	tiles: Schema.Array(Tile)
}) {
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

	// The tiles as they are drawn: what needs a look leads, and the rest keep their places.
	static drawn(wall: Wall) {
		return Option.match(Wall.lead(wall), {
			onNone: () => wall.tiles,
			onSome: lead => [lead, ...Array.filter(wall.tiles, tile => tile !== lead)]
		})
	}

	// The copy a device keeps for the next launch: no failure's own words, and nothing to press.
	static kept(wall: Wall) {
		return Wall.make({
			tiles: Array.map(wall.tiles, tile => Tile.make({...Struct.omit(tile, ['action', 'cause', 'facts']), facts: []}))
		})
	}
}

// What `wallApp` in the runtime gives each surface to draw: the wall as it reads now, the tile opened, and its presses.
export type WallScreenOptions = {
	readonly accountSignOut: AccountSignOut
	// The opened tile's one action, by the name `actionOf` reads from the event.
	readonly act: View.Part<string, [event: string, actionOf: (payload: unknown) => Option.Option<string>]>
	readonly appName: string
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
	readonly read: PaneRead
	readonly retry: Press
	readonly running: boolean
	// Back closes the opened tile and `select` opens one.
	readonly selection: Omit<Selection, 'id'>
	readonly signingIn: boolean
	readonly wall: Option.Option<Wall>
}

// Where a wall stands and whether one of its tiles is opened.
export type Stand = {readonly health: Health; readonly opened: boolean; readonly wide: boolean}

// Where the tiles lie: how many columns, the piece the first tile takes, and how many columns the last one runs over so no corner stays empty.
export type Plan = {
	readonly columns: number
	readonly last: number
	readonly lead: {readonly across: number; readonly down: number}
}

function columnsOf(count: number, options: Stand) {
	if (options.opened) {
		return {columns: 5, lead: {across: 3, down: Number.max(1, Math.ceil(Number.decrement(count) / 2))}}
	}
	if (options.health === 'odd') return {columns: 3, lead: {across: 2, down: 1}}
	if (options.health === 'broken') return {columns: 4, lead: {across: 3, down: 3}}
	if (options.wide) return {columns: 4, lead: ONE}
	return {columns: count > 8 ? 3 : 2, lead: ONE}
}

// Trouble takes the largest piece and the last tile what is left. `wide` is an open Duo or a desktop, where an opened tile stands beside the rest.
export function planOf(count: number, options: Stand): Plan {
	const plan = columnsOf(count, {...options, opened: options.opened && options.wide})
	const cells = Number.decrement(count) + plan.lead.across * plan.lead.down
	return {...plan, last: 1 + (Math.ceil(cells / plan.columns) * plan.columns - cells)}
}

// The two plans a screen may need: folded or on a phone, and open.
export function plansOf(wall: Wall, options: {readonly opened: boolean}) {
	const health = Wall.health(wall)
	return {
		narrow: planOf(wall.tiles.length, {...options, health, wide: false}),
		wide: planOf(wall.tiles.length, {...options, health, wide: true})
	}
}

// Each app's own colour, which its last 24 hours are drawn in, beside its mark.
export const TILE_COLORS = {
	deploy: {dark: '#c9905f', light: '#9c6238'},
	gateway: {dark: '#ee8aa2', light: '#d5688a'},
	opm: {dark: '#e9b99c', light: '#c98a66'},
	portfolio: {dark: '#d8d8dc', light: '#4a4a4f'},
	'purcit-in-ostarie': {dark: '#ffaf7d', light: '#e58a5c'},
	scope: {dark: '#9be4df', light: '#3aa8a2'},
	stash: {dark: '#e8c06e', light: '#d29a35'},
	trips: {dark: '#ff9a5c', light: '#ef7d31'}
} as const satisfies Record<string, Record<Scheme, string>>
