import {Array, DateTime, Effect, Function, HashMap, Option, Predicate, Result, String, Struct} from 'effect'

import {Tool} from 'effect/ai'

import {renderMcp, viewed} from '@deslop/runtime/server/mcp-app'

import {AppList, InventoryQuery} from './contract.ts'
import type {AppStarts, ItemId} from './contract.ts'
import {inventoryPage} from './page.ts'
import {Inventory} from './server.ts'
import {wordsOf} from './shared.ts'

import {MachineHealth} from '#health/server.ts'
import type {Trouble} from '#health/trouble.ts'
import {appsView} from '#health/web.ts'
import {DeployError} from '#machine/contract.ts'

const listApps = Tool.make('list_apps', {
	description:
		'List apps, start times, jobs and owned HTTPS exposures. Pass app for matching names and the installed version and folder time (not necessarily the running build). With app or failing, stops cover only the last hour, newest 20 per Deslop app.',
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
		return inventoryTools.of({
			list_apps: Effect.fnUntraced(function* (input) {
				const now = yield* DateTime.now
				// How an app ended this hour, for one asked about or for those in trouble.
				const onlyFailing = Option.contains(input.failing, true)
				const asks = Option.isSome(input.app) || onlyFailing
				const [snapshot, ports, starts] = yield* Effect.all(
					[
						inventory.snapshot,
						Effect.result(inventory.ports),
						asks ? Effect.result(inventory.starts(now)) : Effect.succeed(Result.succeed<AppStarts>([]))
					],
					{concurrency: 'unbounded'}
				)
				const troubles = yield* asks && Result.isSuccess(starts)
					? health.check(snapshot.items, starts.success, now)
					: Effect.succeed(HashMap.empty<ItemId, Trouble>())
				const query = String.toLowerCase(Option.getOrElse(input.app, Function.constant('')))
				const items = Array.filter(snapshot.items, item => Array.some(wordsOf(item), String.includes(query)))
				const releases = yield* String.isEmpty(query)
					? Effect.succeed({})
					: health.releases(Array.getSomes(Array.map(items, Struct.get('app'))))
				return inventoryPage({...snapshot, items}, {onlyFailing, ports, query, releases, starts, troubles})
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
