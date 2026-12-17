import {Effect, Function, Option, Schema, Stream, Struct, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {McpFragment, appOnly, appView, renderMcp} from '@deslop/runtime/server/mcp-app'
import {Origins} from '@deslop/runtime/server/origins'

import {AppList, InventoryCursor, InventoryQuery, InventoryRpcs, InventoryWatch, ManagedApp} from './contract.ts'
import {APPS, appsView} from './mcp-app.ts'
import {inventoryPage} from './page.ts'

import {DeployError} from '#machine/contract.ts'
import {Machine} from '#machine/server.ts'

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
			'Inspect the apps, jobs and owned HTTPS exposures on the machine Deploy runs on; app focuses on matching names and includes process trees with CPU and RAM totals for each subtree. Continue with nextCursor; processOffset pages a focused app’s tree, retaining ancestors of selected nodes.',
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
		.annotate(Tool.Meta, appView(APPS)),
	Tool.make('apps_view', {
		description: 'The page of list_apps for the same arguments, drawn for the apps view.',
		failure: DeployError,
		parameters: PageInput,
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(APPS))
)

export const inventoryToolHandlers = inventoryTools.toLayer(
	Effect.gen(function* () {
		const machine = yield* Machine
		return inventoryTools.of({
			apps_view: Effect.fnUntraced(function* (input) {
				const page = inventoryPage(yield* machine.snapshot, input, {includeProcesses: false})
				return yield* renderMcp(h => appsView(h, page))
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
		const machine = yield* Machine
		const scopeOrigin = Option.map((yield* Origins).domain, domain => domain.traces.origin)
		const watch = Stream.map(machine.watch, snapshot => InventoryWatch.make(Struct.assign(snapshot, {scopeOrigin})))
		return InventoryRpcs.of({'inventory.watch': Function.constant(watch)})
	})
)
