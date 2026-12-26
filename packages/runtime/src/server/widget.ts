import {Array, Effect, Function, HashSet, Number, Option, Record, Schema, String, Struct, pipe} from 'effect'

import {HttpServerResponse} from 'effect/http'

import {appMarks, brandMarks} from '@deslop/components/marks'
import {HOURS, Health, Hour, TILE_COLORS, Tile, TileMark, Wall} from '@deslop/components/wall'

import {route} from './auth.ts'
import {layerHttp} from './http.ts'

import type {CurrentUser} from '#shared/auth.ts'

// Everyday hours reach two fifths of the way up, and 2.6 times the usual reaches the top, as on a wall.
const MOST = 2.6

// What an app's widget shows in every size, on the Home Screen and the Lock Screen: its scene, what VoiceOver says of it, and where in the app a tap leads.
export function widgetOf<Scene extends Schema.Top>(scene: Scene) {
	return Schema.Struct({link: Schema.String, scene, spoken: Schema.String})
}

// Each a light, a bar or a call, from 0 to 1.
const Beats = Schema.Array(Schema.Struct({health: Health, much: Schema.Finite}))

// A number under the app's icon, which comes alive with the beats, and in the larger sizes the tiles behind it.
export const FigureWidget = widgetOf(
	Schema.Struct({
		beats: Beats,
		figure: Schema.String,
		health: Health,
		tiles: Schema.Array(
			Schema.Struct({
				beats: Beats,
				health: Health,
				link: Schema.String,
				name: Schema.String,
				// Its icon or logo, in base64 as Swift reads data: it comes in the same answer.
				picture: Schema.OptionFromOptionalKey(Schema.String),
				symbol: Schema.OptionFromOptionalKey(Schema.String),
				// The app's own colour, which its hours are drawn in.
				tint: Schema.OptionFromOptionalKey(Schema.Struct({dark: Schema.String, light: Schema.String})),
				value: Schema.String
			})
		),
		words: Schema.String
	})
)

// Pictures side by side, more of them in a larger size. One without a path shows its name.
export const PicturesWidget = widgetOf(
	Schema.Struct({
		// What stands on the Lock Screen, where no picture does: the round one has room for the brief alone.
		glance: Schema.Struct({
			brief: Schema.String,
			detail: Schema.OptionFromOptionalKey(Schema.String),
			title: Schema.String
		}),
		pictures: Schema.Array(
			Schema.Struct({link: Schema.String, name: Schema.String, path: Schema.OptionFromOptionalKey(Schema.String)})
		)
	})
)

// How many pictures the largest size draws.
export const PICTURES = 12

function worstOf(all: readonly Health[]) {
	const held = HashSet.fromIterable(all)
	return pipe(
		['broken', 'odd'] as const,
		Array.findFirst(health => HashSet.has(held, health)),
		Option.getOrElse(Function.constant('fine' as const))
	)
}

// The day of a wall, hour by hour: how busy its tiles were on average, and the worst health among them.
export function dayBeats(tiles: readonly Tile[]) {
	return Array.makeBy(HOURS, at => {
		const hours = Array.getSomes(Array.map(tiles, tile => Array.get(tile.hours, at)))
		return {
			health: worstOf(Array.map(hours, Struct.get('health'))),
			much: pipe(
				Array.map(hours, hour => Number.min(1, hour.much / MOST)),
				Number.sumAll,
				Number.divide(hours.length),
				Option.getOrElse(Function.constant(0)),
				Number.round(2)
			)
		}
	})
}

function pictured(source: Option.Option<string>) {
	return {picture: Option.map(source, String.replace(/^data:image\/png;base64,/u, '')), symbol: Option.none<string>()}
}

// A wall in one number: the tile that needs a look, else what the app counts on an ordinary day. The larger sizes draw the tiles too, what needs a look first.
export function figureWidget(
	tiles: readonly Tile[],
	calm: {readonly figure: string; readonly words: string},
	beats: (typeof FigureWidget.Type)['scene']['beats'] = dayBeats(tiles)
): typeof FigureWidget.Type {
	const health = worstOf(Array.map(tiles, Struct.get('health')))
	const shown = Array.map(Wall.ranked(Wall.make({tiles})), tile => ({
		...TileMark.match(Tile.face(tile), {
			App: mark => pictured(Record.get<string, string>(appMarks, mark.app)),
			Brand: mark => pictured(Option.some(brandMarks[mark.brand])),
			Logo: mark => pictured(Option.some(mark.source)),
			Symbol: mark => ({picture: Option.none<string>(), symbol: Option.some<string>(mark.symbol)})
		}),
		// As on the wall: a dot for the usual and less.
		beats: Array.map(tile.hours, hour => ({health: hour.health, much: Number.round(Hour.reach(hour), 2)})),
		health: tile.health,
		link: Tile.address(tile.id),
		name: tile.name,
		tint: Record.get(TILE_COLORS, tile.id),
		value: pipe(
			tile.brief,
			Option.filter(() => tile.health === 'fine'),
			Option.getOrElse(() => String.trim(`${tile.figure} ${tile.words}`))
		)
	}))
	return pipe(
		tiles,
		Array.findFirst(tile => health !== 'fine' && tile.health === health),
		Option.match({
			onNone: () => ({
				link: '/',
				scene: {...calm, beats, health, tiles: shown},
				spoken: `${calm.figure} ${calm.words}`
			}),
			onSome: tile => ({
				link: Tile.address(tile.id),
				// How far from its usual says enough large. Any other number needs its words.
				scene: {
					beats,
					health,
					tiles: shown,
					...(String.endsWith(tile.figure, '×')
						? {figure: tile.figure, words: tile.name}
						: {figure: tile.name, words: `${tile.figure} ${tile.words}`})
				},
				spoken: Tile.spoken(tile)
			})
		})
	)
}

// Serves the app's Home Screen widget to whoever Gateway lets in. On a failure the phone keeps showing what it last knew.
export function layerWidget<A, I, E, E2, R>(
	codec: Schema.Codec<A, I>,
	read: Effect.Effect<Effect.Effect<A, E, CurrentUser>, E2, R>
) {
	return layerHttp(
		Effect.map(read, answer => [
			route.member(
				'GET',
				'/api/widget',
				answer.pipe(
					Effect.flatMap(found =>
						HttpServerResponse.schemaJson(codec)(found, {headers: {'cache-control': 'no-store'}})
					),
					Effect.tapCause(cause => Effect.logWarning('The widget could not be read', cause)),
					Effect.orElseSucceed(Function.constant(HttpServerResponse.empty({status: 503})))
				)
			)
		])
	)
}
