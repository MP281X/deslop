import {Array, DateTime, Duration, Effect, Function, Option} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'
import {Origins} from '@deslop/runtime/server/origins'

import {HistoryQuery, MachineHistory, MetricsRpcs} from './contract.ts'
import {RESOURCES, resourcesView} from './mcp-app.ts'
import {ResourceHistoryInput, ResourceSummary, focusedResourceHistory} from './mcp.ts'
import {Metrics} from './server.ts'

import {Sort} from '#home/screen.ts'
import {InventoryWatch} from '#inventory/contract.ts'
import type {InventoryItem} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'
import {Machine} from '#machine/server.ts'
import {readScreen} from '#workspace/screen.ts'

const readResourceHistory = Tool.make('read_resource_history', {
	description:
		'Inspect window-weighted CPU and RAM consumers, machine capacity and min/mean/max/last percentages over minutes (default 60). Filter with app, rank with sort (memory or cpu) and cap with limit. Set series=true for aligned 60-point history (including matched apps when app is set).',
	failure: DeployError,
	parameters: ResourceHistoryInput,
	success: ResourceSummary
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(RESOURCES))

export const metricsTools = Toolkit.make(readResourceHistory, resultView(readResourceHistory, RESOURCES))

// What a tool's view reads besides its result: the machine, its history, and where Scope answers for a row's traces.
export const viewServices = Effect.gen(function* () {
	const machine = yield* Machine
	const metrics = yield* Metrics
	const scopeOrigin = Option.map((yield* Origins).domain, domain => domain.traces.origin)
	return {machine, metrics, scopeOrigin}
})

// The machine's items and its last hour, read once as the web's pages read them, for an MCP view that draws those pages; `keep` picks the items it shows.
export const pageRead = Effect.fn('Metrics.pageRead')(function* (
	services: {
		readonly machine: typeof Machine.Service
		readonly metrics: typeof Metrics.Service
		readonly scopeOrigin: InventoryWatch['scopeOrigin']
	},
	keep: (item: InventoryItem) => boolean
) {
	const [history, snapshot] = yield* Effect.all(
		[services.metrics.read(HistoryQuery.make({minutes: Duration.hours(1)})), services.machine.snapshot],
		{concurrency: 'unbounded'}
	)
	return {
		history: MachineHistory.make({
			disks: history.disks,
			error: history.error,
			latestCpu: history.latestCpu,
			load: history.load,
			samples: history.samples,
			stale: history.stale,
			time: history.time
		}),
		inventory: InventoryWatch.make({
			items: Array.filter(snapshot.items, keep),
			scopeOrigin: services.scopeOrigin,
			sources: snapshot.sources,
			time: snapshot.time
		}),
		now: yield* DateTime.now
	}
})

export const metricsToolHandlers = metricsTools.toLayer(
	Effect.gen(function* () {
		const services = yield* viewServices
		const summary = Effect.fnUntraced(function* (input: ResourceHistoryInput) {
			const read = yield* Effect.all(
				{
					history: services.metrics.read(HistoryQuery.make({minutes: input.minutes})),
					snapshot: services.machine.snapshot
				},
				{concurrency: 'unbounded'}
			)
			return focusedResourceHistory(read, input)
		})
		return metricsTools.of({
			read_resource_history: summary,
			// The machine's own last hour and its Apps page, searched for the app the model focused on and sorted by the measure it ranked, as Deploy draws them.
			read_resource_history_view: Effect.fnUntraced(function* (input) {
				const read = yield* pageRead(services, Function.constTrue)
				const apps = readScreen(read, {
					page: 'apps',
					query: Option.getOrElse(input.result.app, Function.constant('')),
					sort: Option.some(Sort.make({ascending: false, metric: input.result.sort}))
				})
				return yield* renderMcp(h => resourcesView(h, apps))
			})
		})
	})
)

export const metricsHandlers = MetricsRpcs.toLayer(
	Effect.map(Metrics, metrics =>
		MetricsRpcs.of({
			'metrics.app': metrics.watchApp,
			'metrics.processDays': metrics.watchProcessDays,
			'metrics.starts': Function.constant(metrics.watchStarts),
			'metrics.watch': metrics.watch
		})
	)
)
