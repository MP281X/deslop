import {Array, Effect, Function, Option, Ref, Schema, Struct, pipe} from 'effect'

import {Tool} from 'effect/ai'

import {Tile, Wall} from '@deslop/components/wall'
import {Picture} from '@deslop/runtime/server/mcp'
import {renderMcp, viewed} from '@deslop/runtime/server/mcp-app'

import {AppChoice} from './contract.ts'
import {Health} from './server.ts'
import {appsView} from './web.ts'

import {AppFilter, ReleaseVersion, TelemetryError, TraceId} from '#telemetry/contract.ts'

// One app as the model reads it.
class AppAnswer extends Schema.Class<AppAnswer, {readonly brand: unique symbol}>('scope/AppAnswer')({
	...Struct.pick(Tile.fields, ['cause', 'facts', 'figure', 'health', 'words']),
	app: AppChoice,
	lastEvent: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromString),
	release: Schema.OptionFromOptionalKey(ReleaseVersion),
	trace: Schema.OptionFromOptionalKey(TraceId)
}) {}

const checkApps = Tool.make('check_apps', {
	description:
		'Whether each app is fine, odd or broken right now, as Scope’s own screen shows it: broken while a route keeps failing and, once quiet, until a newer release ran the same step without failing (where successes are dropped, newer ones ran a day without failing it) or a week passed, odd while an app runs slower than its own usual. What needs a look comes first. A broken app names its failing route, error, release and newest failing trace for show_trace; list_operations has every route. lastEvent is its newest kept step or log line, from its server, web page or phone app, absent when nothing is kept. A quiet app sends little, so an old one alone is no fault.',
	failure: TelemetryError,
	parameters: Schema.Struct({
		app: Schema.OptionFromOptionalKey(
			AppFilter.pipe(
				Schema.decodeTo(AppChoice),
				Schema.annotateEncoded({
					description: `App name, case insensitive: ${Array.join(AppChoice.literals, ', ')}. Omit for all.`
				})
			)
		)
	}),
	success: Schema.Struct({apps: Schema.Array(AppAnswer)})
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

export const healthTools = viewed(checkApps, {title: 'Apps'})

export const healthToolHandlers = healthTools.toLayer(
	Effect.gen(function* () {
		const health = yield* Health
		return healthTools.of({
			check_apps: Effect.fnUntraced(function* (input) {
				const found = yield* health.newest
				const shown = pipe(
					found.apps,
					Array.filter(each => Option.match(input.app, {onNone: Function.constTrue, onSome: app => app === each.app})),
					Array.sortWith(Struct.get('tile'), Tile.byNeed)
				)
				const wall = Wall.make({squares: found.squares, tiles: Array.map(shown, Struct.get('tile'))})
				yield* Ref.set(
					yield* Picture,
					renderMcp(h => appsView(h, wall))
				)
				return {
					apps: Array.map(shown, each =>
						AppAnswer.make({
							...Struct.pick(each.tile, ['cause', 'facts', 'figure', 'health', 'words']),
							...Struct.pick(each, ['app', 'lastEvent', 'release', 'trace'])
						})
					)
				}
			}),
			check_apps_view: () => Effect.flatten(Effect.flatMap(Picture, Ref.get))
		})
	})
)
