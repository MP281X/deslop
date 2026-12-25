import {Array, Effect, Function, HashSet, Number, Option, Schema, Struct, pipe} from 'effect'

import {HttpServerResponse} from 'effect/http'

import {HOURS, Health, Tile} from '@deslop/components/wall'

import {route} from './auth.ts'
import {layerHttp} from './http.ts'

import type {CurrentUser} from '#shared/auth.ts'

// Everyday hours reach two fifths of the way up, and 2.6 times the usual reaches the top, as on a wall.
const MOST = 2.6

// What an app's Home Screen widget shows: its scene, what VoiceOver says of it, and where in the app a tap leads.
export function widgetOf<Scene extends Schema.Top>(scene: Scene) {
	return Schema.Struct({link: Schema.String, scene, spoken: Schema.String})
}

// A number under the app's icon, which comes alive with the beats: each a light, a bar or a call, from 0 to 1.
export const FigureWidget = widgetOf(
	Schema.Struct({
		beats: Schema.Array(Schema.Struct({health: Health, much: Schema.Finite})),
		figure: Schema.String,
		health: Health,
		words: Schema.String
	})
)

// Pictures side by side. A marked one is new or needs a look; one without a path shows its name.
export const PicturesWidget = widgetOf(
	Schema.Struct({
		pictures: Schema.Array(
			Schema.Struct({marked: Schema.Boolean, name: Schema.String, path: Schema.OptionFromOptionalKey(Schema.String)})
		)
	})
)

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

// A wall in one number: the tile that needs a look, else what the app counts on an ordinary day.
export function figureWidget(
	tiles: readonly Tile[],
	calm: {readonly figure: string; readonly words: string},
	beats: (typeof FigureWidget.Type)['scene']['beats'] = dayBeats(tiles)
): typeof FigureWidget.Type {
	const health = worstOf(Array.map(tiles, Struct.get('health')))
	return pipe(
		tiles,
		Array.findFirst(tile => health !== 'fine' && tile.health === health),
		Option.match({
			onNone: () => ({link: '/', scene: {...calm, beats, health}, spoken: `${calm.figure} ${calm.words}`}),
			onSome: tile => ({
				link: Tile.address(tile.id),
				// What is broken goes by its name, as its number alone says little.
				scene: {
					beats,
					health,
					...(health === 'broken'
						? {figure: tile.name, words: `${tile.figure} ${tile.words}`}
						: {figure: tile.figure, words: tile.name})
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
