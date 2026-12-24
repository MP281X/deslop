import {Array, Effect, HashSet, Option, Order, Schema, Struct, pipe} from 'effect'

import {Tool} from 'effect/ai'

import {Tile} from '@deslop/components/wall'
import {renderMcp, viewed} from '@deslop/runtime/server/mcp-app'
import {TelemetryError} from '@deslop/runtime/shared/activity'

import {AppChoice} from './contract.ts'
import {Health} from './server.ts'
import {appsView} from './web.ts'

import {ReleaseVersion, TraceId} from '#telemetry/contract.ts'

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
		'Whether each app is fine, odd or broken right now, as Scope’s own screen shows it: broken while a route keeps failing, odd while an app runs slower than its own usual. A broken app names its failing route, error, release and newest failing trace for show_trace; list_operations has every route. lastEvent is its newest kept step or log line, from its server, web page or phone app, absent when nothing is kept. A quiet app sends little, so an old one alone is no fault.',
	failure: TelemetryError,
	parameters: Schema.Struct({app: Schema.OptionFromOptionalKey(AppChoice)}),
	success: Schema.Struct({apps: Schema.Array(AppAnswer)})
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

export const healthTools = viewed(checkApps, {title: 'Apps'})

export const healthToolHandlers = healthTools.toLayer(
	Effect.gen(function* () {
		const health = yield* Health
		function pick(names: readonly AppChoice[]) {
			const named = HashSet.fromIterable(names)
			return Effect.map(
				health.newest,
				Array.filter(found => HashSet.has(named, found.app))
			)
		}
		return healthTools.of({
			check_apps: input =>
				pipe(
					input.app,
					Option.match({onNone: () => AppChoice.literals, onSome: Array.of}),
					pick,
					Effect.map(
						Array.map(found =>
							AppAnswer.make({
								...Struct.pick(found.tile, ['cause', 'facts', 'figure', 'health', 'words']),
								...Struct.pick(found, ['app', 'lastEvent', 'release', 'trace'])
							})
						)
					),
					Effect.map(apps => ({apps}))
				),
			// The card reads its apps again, for the hours the answer leaves out, the busiest first.
			check_apps_view: input =>
				Effect.flatMap(pick(Array.map(input.result.apps, Struct.get('app'))), apps =>
					renderMcp(h =>
						appsView(
							h,
							pipe(apps, Array.sortWith(Struct.get('runs'), Order.flip(Order.Number)), Array.map(Struct.get('tile')))
						)
					)
				)
		})
	})
)
