import {Array, DateTime, Effect, Option, Predicate, Record, Result, Schema, String, Struct, Tuple, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'

import {AppList, InventoryCursor, InventoryQuery, ManagedApp} from './contract.ts'
import {APPS} from './mcp-app.ts'
import {inventoryPage} from './page.ts'
import {Inventory} from './server.ts'

import {MachineHealth} from '#health/server.ts'
import {appsView} from '#health/web.ts'
import {DeployError} from '#machine/contract.ts'
import {Machine} from '#machine/server.ts'
import type {AppStarts, AppStorage} from '#metrics/contract.ts'
import {Metrics} from '#metrics/server.ts'

export type PageLimit = typeof PageLimit.Type
export const PageLimit = pipe(
	Schema.Int.check(Schema.isBetween({maximum: 100, minimum: 1})),
	Schema.withDecodingDefaultTypeKey(Effect.succeed(30))
)

// A page of list_apps: where the last one ended, how many rows, and which part of a focused app's process tree.
class PageInput extends InventoryQuery.extend<PageInput>('deploy/PageInput')({
	cursor: Schema.OptionFromOptionalKey(InventoryCursor),
	limit: PageLimit,
	processLimit: PageLimit,
	processOffset: pipe(Schema.Natural, Schema.withDecodingDefaultTypeKey(Effect.succeed(0)))
}) {}

const listApps = Tool.make('list_apps', {
	description:
		'Inspect the apps, jobs and owned HTTPS exposures on the machine Deploy runs on, each app with the disk space it owns (diskMib, read at least ten minutes apart and costly directories less often); app focuses on matching names, says why and when each of their runs of the last hour ended, and includes process trees with CPU and RAM totals for each subtree. Continue with nextCursor; processOffset pages a focused app’s tree, retaining ancestors of selected nodes.',
	failure: DeployError,
	parameters: PageInput,
	success: AppList.mapFields(fields => ({
		...fields,
		apps: Schema.Array(
			Schema.Struct({
				...ManagedApp.fields,
				nextProcessOffset: Schema.OptionFromOptionalKey(Schema.Natural),
				processesOmitted: Schema.OptionFromOptionalKey(Schema.Natural)
			})
		),
		nextCursor: Schema.OptionFromOptionalKey(InventoryCursor)
	}))
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(APPS))

export const inventoryTools = Toolkit.make(listApps, resultView(listApps, APPS))

export const inventoryToolHandlers = inventoryTools.toLayer(
	Effect.gen(function* () {
		const health = yield* MachineHealth
		const inventory = yield* Inventory
		const machine = yield* Machine
		const metrics = yield* Metrics
		return inventoryTools.of({
			// One page of the list: the apps, jobs and exposures after the cursor, focused on the matching app when one is named.
			list_apps: Effect.fnUntraced(function* (input) {
				const [snapshot, storage, starts] = yield* Effect.all(
					[
						machine.snapshot,
						metrics.appStorage,
						Option.match(input.app, {
							onNone: () => Effect.succeed(Result.succeed<AppStarts>([])),
							onSome: () => Effect.result(Effect.flatMap(DateTime.now, inventory.starts))
						})
					],
					{concurrency: 'unbounded'}
				)
				return inventoryPage(snapshot, input, {
					starts,
					storage: pipe(
						storage,
						Option.getOrElse(Array.empty<AppStorage>),
						Record.fromIterableWith(app => Tuple.make(app.id, app.used))
					)
				})
			}),
			// The screen's own tiles of what the model received.
			list_apps_view: Effect.fnUntraced(function* (input) {
				const only = input.result.apps.length === 1 ? input.result.apps[0]?.name : undefined
				// An app alone comes with its own jobs and address, which its tile stands for.
				const others = Array.filter(
					[
						...Option.getOrElse(input.result.jobs, Array.empty),
						...Option.getOrElse(input.result.exposures, Array.empty)
					],
					row => Predicate.isUndefined(only) || !String.startsWith(row.name, only)
				)
				const ids = Array.map([...input.result.apps, ...others], Struct.get('id'))
				const found = Array.filter(yield* health.newest, stand =>
					Array.isArrayNonEmpty(Array.intersection(stand.items, ids))
				)
				return yield* renderMcp(h => appsView(h, Array.map(found, Struct.get('tile')), {alone: ids.length === 1}))
			})
		})
	})
)
