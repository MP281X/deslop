import {DateTime, Effect, Function, Option, Schema, Stream, Struct, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {McpFragment, appOnly, appView, renderMcp} from '@deslop/runtime/server/mcp-app'
import {Origins} from '@deslop/runtime/server/origins'
import {CurrentAdmin} from '@deslop/runtime/shared/auth'
import {TIME_FRAME_DURATIONS, TimeFrame} from '@deslop/runtime/shared/time'

import {DEFAULT_RANGE} from '#reads'

import {AppList, InventoryCursor, InventoryQuery, InventoryRpcs, InventoryWatch, ManagedApp} from './contract.ts'
import {HEALTH, healthView} from './mcp-app.ts'
import {inventoryPage} from './page.ts'
import {Inventory} from './server.ts'

import {DeployError} from '#machine/contract.ts'
import {Machine} from '#machine/server.ts'
import {HistoryQuery} from '#metrics/contract.ts'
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

export const inventoryTools = Toolkit.make(
	Tool.make('list_apps', {
		description:
			'Inspect the apps, jobs and owned HTTPS exposures on the machine Deploy runs on; app focuses on matching names and includes process trees. Continue with nextCursor; processOffset pages a focused app’s tree, retaining ancestors of selected nodes.',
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
		.annotate(Tool.Meta, appView(HEALTH)),
	Tool.make('deploy_health', {
		description: 'The inventory page with machine history, containers and scheduled jobs.',
		failure: DeployError,
		parameters: Schema.Struct({
			...PageInput.fields,
			range: pipe(TimeFrame, Schema.withDecodingDefaultTypeKey(Effect.succeed(DEFAULT_RANGE)))
		}),
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(HEALTH))
)

export const inventoryToolHandlers = inventoryTools.toLayer(
	Effect.gen(function* () {
		const machine = yield* Machine
		const metrics = yield* Metrics
		return inventoryTools.of({
			deploy_health: Effect.fnUntraced(function* (input) {
				const read = yield* Effect.all(
					{
						history: Effect.result(metrics.read(HistoryQuery.make({minutes: TIME_FRAME_DURATIONS[input.range]}))),
						snapshot: machine.snapshot
					},
					{concurrency: 'unbounded'}
				)
				const page = inventoryPage(read.snapshot, input, {includeProcesses: true})
				const now = yield* DateTime.now
				return yield* renderMcp(h => healthView(h, read.snapshot, page, read.history, input, now))
			}),
			// One page of the list: the apps, jobs and exposures after the cursor, focused on the matching app when one is named.
			list_apps: Effect.fnUntraced(function* (input) {
				return inventoryPage(yield* machine.snapshot, input, {includeProcesses: false})
			})
		})
	})
)

export const inventoryHandlers = InventoryRpcs.toLayer(
	Effect.gen(function* () {
		const inventory = yield* Inventory
		const machine = yield* Machine
		const scopeOrigin = Option.map((yield* Origins).domain, domain => domain.traces.origin)
		const watch = Stream.map(machine.watch, snapshot => InventoryWatch.make(Struct.assign(snapshot, {scopeOrigin})))
		return InventoryRpcs.of({
			'inventory.logs': input => Stream.unwrap(Effect.map(CurrentAdmin, admin => inventory.logs(input, admin))),
			'inventory.restart': input => Effect.flatMap(CurrentAdmin, admin => inventory.restart(input, admin)),
			'inventory.watch': Function.constant(watch)
		})
	})
)
