import {Array, Effect, Function, Ref, Option, Predicate, String, Struct} from 'effect'

import {Tool} from 'effect/ai'

import {Picture} from '@deslop/runtime/server/mcp'
import {renderMcp, viewed} from '@deslop/runtime/server/mcp-app'

import {AppList, InventoryQuery} from './contract.ts'
import {inventoryPage} from './page.ts'
import {Inventory} from './server.ts'

import {MachineHealth} from '#health/server.ts'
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
				const onlyFailing = Option.contains(input.failing, true)
				const query = String.toLowerCase(Option.getOrElse(input.app, Function.constant('')))
				const [found, ports] = yield* Effect.all([health.newest, Effect.result(inventory.ports)], {
					concurrency: 'unbounded'
				})
				const result = inventoryPage(found.snapshot, {
					...found,
					onlyFailing,
					ports,
					query,
					starts: onlyFailing || Option.isSome(input.app) ? found.starts : []
				})
				const only = result.apps.length === 1 ? result.apps[0]?.name : undefined
				// An app alone comes with its own jobs and address, which its tile stands for.
				const others = Array.filter(
					[...Option.getOrElse(result.jobs, Array.empty), ...Option.getOrElse(result.exposures, Array.empty)],
					row => Predicate.isUndefined(only) || !String.startsWith(row.name, only)
				)
				const ids = Array.map([...result.apps, ...others], Struct.get('id'))
				const shown = Array.filter(found.stands, stand => Array.isArrayNonEmpty(Array.intersection(stand.items, ids)))
				yield* Ref.set(
					yield* Picture,
					renderMcp(h => appsView(h, Array.map(shown, Struct.get('tile')), {alone: ids.length === 1}))
				)
				return result
			}),
			list_apps_view: () => Effect.flatten(Effect.flatMap(Picture, Ref.get))
		})
	})
)
