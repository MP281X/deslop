import {Effect, Function, Option, Schema, Stream, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {appView} from '@deslop/runtime/server/mcp-app'
import {Origins} from '@deslop/runtime/server/origins'
import {CurrentAdmin} from '@deslop/runtime/shared/auth'

import {AppList, InventoryCursor, InventoryQuery, InventoryRpcs, ManagedApp} from './contract.ts'
import {HEALTH} from './mcp-app.ts'
import {inventoryPage} from './page.ts'
import {Inventory} from './server.ts'

import {DeployError} from '#machine/contract.ts'
import {Machine} from '#machine/server.ts'

type PageLimit = typeof PageLimit.Type
const PageLimit = pipe(
	Schema.Int.check(Schema.isBetween({maximum: 100, minimum: 1})),
	Schema.withDecodingDefaultTypeKey(Effect.succeed(30))
)

export const inventoryTools = Toolkit.make(
	Tool.make('list_apps', {
		description:
			'Inspect the apps, jobs and owned HTTPS exposures on the machine Deploy runs on; app focuses on matching names and includes process trees. Continue with nextCursor; processOffset pages a focused app’s tree, retaining ancestors of selected nodes.',
		failure: DeployError,
		parameters: Schema.Struct({
			...InventoryQuery.fields,
			cursor: Schema.OptionFromOptionalKey(InventoryCursor),
			limit: PageLimit,
			processLimit: PageLimit,
			processOffset: pipe(Schema.Natural, Schema.withDecodingDefaultTypeKey(Effect.succeed(0)))
		}),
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
		.annotate(Tool.Meta, appView(HEALTH))
)

export const inventoryToolHandlers = inventoryTools.toLayer(
	Effect.gen(function* () {
		const machine = yield* Machine
		return inventoryTools.of({
			// One page of the list: the apps, jobs and exposures after the cursor, focused on the matching app when one is named.
			list_apps: Effect.fnUntraced(function* (input) {
				return inventoryPage(yield* machine.snapshot, input)
			})
		})
	})
)

export const inventoryHandlers = InventoryRpcs.toLayer(
	Effect.gen(function* () {
		const inventory = yield* Inventory
		const machine = yield* Machine
		const scopeOrigin = Option.map((yield* Origins).domain, domain => domain.traces.origin)
		const watch = Stream.map(machine.watch, snapshot => ({...snapshot, scopeOrigin}))
		return InventoryRpcs.of({
			'inventory.logs': input => Stream.unwrap(Effect.map(CurrentAdmin, admin => inventory.logs(input, admin))),
			'inventory.restart': input => Effect.flatMap(CurrentAdmin, admin => inventory.restart(input, admin)),
			'inventory.watch': Function.constant(watch)
		})
	})
)
