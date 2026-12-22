import {Array, Effect, Equal, Function, HashSet, Option, Record, Schema, Stream, Struct, Tuple, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'
import {Origins} from '@deslop/runtime/server/origins'

import {AppList, InventoryCursor, InventoryQuery, InventoryRpcs, ManagedApp} from './contract.ts'
import {APPS, appsView} from './mcp-app.ts'
import {inventoryPage} from './page.ts'
import {watchFailures} from './scope.ts'
import {packInventory} from './shared.ts'

import {DeployError} from '#machine/contract.ts'
import {Machine} from '#machine/server.ts'
import type {AppStorage} from '#metrics/contract.ts'
import {pageRead, viewServices} from '#metrics/handlers.ts'
import {historyFrames} from '#metrics/shared.ts'
import {readPage} from '#workspace/screen.ts'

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
		'Inspect the apps, jobs and owned HTTPS exposures on the machine Deploy runs on, each app with the disk space it owns (diskMib, read at least ten minutes apart and costly directories less often); app focuses on matching names and includes process trees with CPU and RAM totals for each subtree. Continue with nextCursor; processOffset pages a focused app’s tree, retaining ancestors of selected nodes.',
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
		const services = yield* viewServices
		return inventoryTools.of({
			// One page of the list: the apps, jobs and exposures after the cursor, focused on the matching app when one is named.
			list_apps: Effect.fnUntraced(function* (input) {
				const [snapshot, storage] = yield* Effect.all([services.machine.snapshot, services.metrics.appStorage], {
					concurrency: 'unbounded'
				})
				return inventoryPage(snapshot, input, {
					includeProcesses: false,
					storage: pipe(
						storage,
						Option.getOrElse(Array.empty<AppStorage>),
						Record.fromIterableWith(app => Tuple.make(app.id, app.used))
					)
				})
			}),
			// The pages' own rows for what the model received: the machine's items it names and its last hour, read as the web reads them.
			list_apps_view: Effect.fnUntraced(function* (input) {
				const named = HashSet.fromIterable([
					...Array.map(input.result.apps, Struct.get('id')),
					...pipe(input.result.jobs, Option.getOrElse(Array.empty), Array.map(Struct.get('id'))),
					...pipe(input.result.exposures, Option.getOrElse(Array.empty), Array.map(Struct.get('id')))
				])
				// Exposures stay, since an app's row reads its site from them.
				const read = yield* pageRead(services, item => item.kind === 'exposure' || HashSet.has(named, item.id))
				const pages = {
					apps: readPage(read, 'apps'),
					exposures: pipe(
						input.result.exposures,
						Option.filter(Array.isReadonlyArrayNonEmpty),
						Option.map(() => readPage(read, 'exposures'))
					),
					jobs: pipe(
						input.result.jobs,
						Option.filter(Array.isReadonlyArrayNonEmpty),
						Option.map(() => readPage(read, 'jobs'))
					)
				}
				return yield* renderMcp(h => appsView(h, pages))
			})
		})
	})
)

export const inventoryHandlers = InventoryRpcs.toLayer(
	Effect.gen(function* () {
		const machine = yield* Machine
		const scopeOrigin = Option.map((yield* Origins).domain, domain => domain.traces.origin)
		const watch = Stream.map(
			historyFrames(
				Stream.map(machine.watch, list => ({rows: list.rows, status: {...list.status, scopeOrigin}})),
				// Every scan is sent, if only its time: a list that stops hearing from the machine says how old it is.
				{sameStatus: Equal.equals}
			),
			packInventory
		)
		return InventoryRpcs.of({
			'inventory.failures': range => watchFailures(scopeOrigin, range),
			'inventory.watch': Function.constant(watch)
		})
	})
)
