import {Array, Effect, Record, Tuple} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'

import {HistoryQuery} from './contract.ts'
import {RESOURCES} from './mcp-app.ts'
import {ResourceHistoryInput, ResourceSummary, focusedResourceHistory} from './mcp.ts'
import {Metrics} from './server.ts'
import {resourcesAnswer} from './web.ts'

import {MachineHealth} from '#health/server.ts'
import {tilesByItem} from '#health/tiles.ts'
import {itemOwner, workloadName} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'
import {Machine} from '#machine/server.ts'

const readResourceHistory = Tool.make('read_resource_history', {
	description:
		"Inspect window-weighted CPU and RAM consumers, the disk space each app owns (data directories, or a container's image, layer and volumes), machine capacity and min/mean/max/last percentages over minutes (default 60). Filter with app, rank with sort (memory, cpu or disk) and cap with limit. Set series=true for aligned 60-point history (including matched apps when app is set).",
	failure: DeployError,
	parameters: ResourceHistoryInput,
	success: ResourceSummary
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(RESOURCES))

export const metricsTools = Toolkit.make(readResourceHistory, resultView(readResourceHistory, RESOURCES))

export const metricsToolHandlers = metricsTools.toLayer(
	Effect.gen(function* () {
		const health = yield* MachineHealth
		const machine = yield* Machine
		const metrics = yield* Metrics
		return metricsTools.of({
			read_resource_history: Effect.fnUntraced(function* (input) {
				const read = yield* Effect.all(
					{history: metrics.read(HistoryQuery.make({minutes: input.minutes})), snapshot: machine.snapshot},
					{concurrency: 'unbounded'}
				)
				return focusedResourceHistory(read, input)
			}),
			// The apps the model was given, over the window it read.
			read_resource_history_view: Effect.fnUntraced(function* (input) {
				const [history, snapshot, stands] = yield* Effect.all(
					[metrics.read(HistoryQuery.make({minutes: input.result.minutes})), machine.snapshot, health.newest],
					{concurrency: 'unbounded'}
				)
				const workloads = Array.filter(snapshot.items, item => item.kind === 'service' || item.kind === 'container')
				const ids = Record.fromIterableWith(workloads, item => Tuple.make(workloadName(item), itemOwner(item)))
				const standing = tilesByItem(stands)
				const tiles = Record.getSomes(
					Record.fromIterableWith(workloads, item => Tuple.make(workloadName(item), Record.get(standing, item.id)))
				)
				return yield* renderMcp(h => resourcesAnswer(h, input.result, {history, ids, tiles}))
			})
		})
	})
)
