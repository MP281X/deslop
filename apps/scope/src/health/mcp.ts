import {Array, Effect, HashSet, Option, Schema, Struct, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {Tile} from '@deslop/components/wall'
import {appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'
import {TelemetryError} from '@deslop/runtime/shared/activity'

import {AppChoice} from './contract.ts'
import {APPS} from './mcp-app.ts'
import {Health} from './server.ts'
import {appsView} from './web.ts'

import {ReleaseVersion, TraceId} from '#telemetry/contract.ts'

// One app as the model reads it.
class AppAnswer extends Schema.Class<AppAnswer, {readonly brand: unique symbol}>('scope/AppAnswer')({
	...Struct.pick(Tile.fields, ['cause', 'facts', 'figure', 'health', 'words']),
	app: AppChoice,
	release: Schema.OptionFromOptionalKey(ReleaseVersion),
	trace: Schema.OptionFromOptionalKey(TraceId)
}) {}

const checkApps = Tool.make('check_apps', {
	description:
		'Whether each app is fine, odd or broken right now, as Scope’s own screen shows it: broken while a route keeps failing, odd while an app runs slower than its own usual. A broken app names its failing route, error, release and newest failing trace for show_trace; list_operations has every route.',
	failure: TelemetryError,
	parameters: Schema.Struct({app: Schema.OptionFromOptionalKey(AppChoice)}),
	success: Schema.Struct({apps: Schema.Array(AppAnswer)})
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(APPS))

export const healthTools = Toolkit.make(checkApps, resultView(checkApps, APPS))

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
								app: found.app,
								release: Option.flatMap(found.incident, Struct.get('release')),
								trace: Option.flatMap(found.incident, Struct.get('trace'))
							})
						)
					),
					Effect.map(apps => ({apps}))
				),
			// The card reads its apps again, for the hours the answer leaves out.
			check_apps_view: input =>
				Effect.flatMap(pick(Array.map(input.result.apps, Struct.get('app'))), apps =>
					renderMcp(h => appsView(h, Array.map(apps, Struct.get('tile'))))
				)
		})
	})
)
