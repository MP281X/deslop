import {Array, DateTime, Effect, Option, Predicate, Result, String, Struct} from 'effect'

import {Tool} from 'effect/ai'

import {renderMcp, viewed} from '@deslop/runtime/server/mcp-app'

import {AppList, InventoryQuery} from './contract.ts'
import {inventoryPage} from './page.ts'
import {Inventory} from './server.ts'

import {MachineHealth} from '#health/server.ts'
import {appsView} from '#health/web.ts'
import {DeployError} from '#machine/contract.ts'
import {Machine} from '#machine/server.ts'
import type {AppStarts} from '#metrics/contract.ts'

const listApps = Tool.make('list_apps', {
	description:
		'Inspect the apps, jobs and owned HTTPS exposures on the machine Deploy runs on; app focuses on matching names, says why and when the runs of a Deslop app ended in the last hour, the newest 20 of each.',
	failure: DeployError,
	parameters: InventoryQuery,
	success: AppList
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

export const inventoryTools = viewed(listApps, {title: 'Deploy apps'})

export const inventoryToolHandlers = inventoryTools.toLayer(
	Effect.gen(function* () {
		const health = yield* MachineHealth
		const inventory = yield* Inventory
		const machine = yield* Machine
		return inventoryTools.of({
			list_apps: Effect.fnUntraced(function* (input) {
				const [snapshot, ports, starts] = yield* Effect.all(
					[
						machine.snapshot,
						Effect.result(inventory.ports),
						Option.match(input.app, {
							onNone: () => Effect.succeed(Result.succeed<AppStarts>([])),
							onSome: () => Effect.result(Effect.flatMap(DateTime.now, inventory.starts))
						})
					],
					{concurrency: 'unbounded'}
				)
				return inventoryPage(snapshot, input, {ports, starts})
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
