import {Array, DateTime, Duration, Effect, Function, HashSet, Option, Struct, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'
import {Origins} from '@deslop/runtime/server/origins'

import {HistoryQuery, MachineHistory, MetricsRpcs} from './contract.ts'
import {RESOURCES, resourcesView} from './mcp-app.ts'
import {ResourceHistoryInput, ResourceSummary, focusedResourceHistory} from './mcp.ts'
import type {ResourceSort} from './mcp.ts'
import {Metrics} from './server.ts'
import {pointOf} from './shared.ts'

import type {TimelineMetric} from '#home/screen.ts'
import {InventoryRow, InventoryWatch} from '#inventory/contract.ts'
import type {InventoryItem} from '#inventory/contract.ts'
import {listStatus, rowOrder, workloadName, workloads} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'
import {Machine} from '#machine/server.ts'
import {readMachine} from '#workspace/screen.ts'

// The home's metric for each measure the model can rank by.
const USAGE = {cpu: 'cpu', disk: 'storage', memory: 'memory'} as const satisfies Record<ResourceSort, TimelineMetric>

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
	const shown = Struct.assign(snapshot, {items: Array.filter(snapshot.items, keep)})
	return {
		history: MachineHistory.make({
			disks: history.disks,
			error: history.error,
			points: Array.map(history.samples, pointOf),
			stale: history.stale,
			time: history.time
		}),
		inventory: InventoryWatch.make({
			...listStatus(shown),
			rows: pipe(
				workloads(shown.items),
				Array.sort(rowOrder),
				Array.map(row => InventoryRow.make(row))
			),
			scopeOrigin: services.scopeOrigin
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
			// Deploy's Apps page with only the apps the model was given, sorted by the measure it ranked, under the machine's hour when that is the window it read, as Deploy draws them.
			read_resource_history_view: Effect.fnUntraced(function* (input) {
				const named = HashSet.fromIterable(Array.map(input.result.apps, Struct.get('name')))
				// Exposures stay, since an app's row reads its site from them.
				const read = yield* pageRead(
					services,
					item => item.kind === 'exposure' || HashSet.has(named, workloadName(item))
				)
				// The home's rows, ranked by the measure the model ranked: CPU, RAM or disk.
				const home = readMachine(read, USAGE[input.result.sort])
				return yield* renderMcp(h =>
					resourcesView(h, home, {hour: Duration.equals(input.result.minutes, Duration.hours(1))})
				)
			})
		})
	})
)

export const metricsHandlers = MetricsRpcs.toLayer(
	Effect.map(Metrics, metrics =>
		MetricsRpcs.of({
			'metrics.app': metrics.watchApp,
			'metrics.starts': Function.constant(metrics.watchStarts),
			'metrics.watch': metrics.watch
		})
	)
)
