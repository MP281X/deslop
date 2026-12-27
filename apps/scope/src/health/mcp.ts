import {Array, Context, Effect, Function, HashSet, Option, Schema, Struct, pipe} from 'effect'

import {Tool} from 'effect/ai'

import {Tile, TileId, Wall} from '@deslop/components/wall'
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

const newest = Health.use(health => health.newest)
const Snapshot = Context.Reference('@deslop/scope/health/mcp/Snapshot', {defaultValue: () => newest})

export const healthTools = viewed(checkApps, {
	title: 'Apps',
	withCall: Effect.provideServiceEffect(Snapshot, Effect.cached(newest))
})

export const healthToolHandlers = healthTools.toLayer(
	Effect.gen(function* () {
		const read = Effect.provideService(Effect.flatten(Snapshot), Health, yield* Health)
		return healthTools.of({
			check_apps: input =>
				Effect.map(read, found => ({
					apps: pipe(
						found.apps,
						Array.sortWith(Struct.get('tile'), Tile.byNeed),
						Array.filter(each =>
							Option.match(input.app, {onNone: Function.constTrue, onSome: app => app === each.app})
						),
						Array.map(each =>
							AppAnswer.make({
								...Struct.pick(each.tile, ['cause', 'facts', 'figure', 'health', 'words']),
								...Struct.pick(each, ['app', 'lastEvent', 'release', 'trace'])
							})
						)
					)
				})),
			// The card draws its apps from the wall, for the squares the answer leaves out.
			check_apps_view: input =>
				Effect.flatMap(read, snapshot => {
					const told = HashSet.fromIterable(Array.map(input.result.apps, found => TileId.make(found.app)))
					const tiles = Array.filter(snapshot.wall.tiles, tile => HashSet.has(told, tile.id))
					return renderMcp(h => appsView(h, Wall.make({squares: snapshot.wall.squares, tiles})))
				})
		})
	})
)
