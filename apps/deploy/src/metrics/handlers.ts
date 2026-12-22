import {Array, DateTime, Duration, Effect, Function, HashSet, Option, Struct, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'
import {AsyncResult} from 'effect/reactivity'

import {Range} from '@deslop/components/range'
import {appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'
import {Origins} from '@deslop/runtime/server/origins'
import {TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import {HistoryQuery, MachineHistory, MetricsRpcs} from './contract.ts'
import {RESOURCES} from './mcp-app.ts'
import {ResourceHistoryInput, ResourceSummary, focusedResourceHistory} from './mcp.ts'
import {Metrics} from './server.ts'
import {pointOf} from './shared.ts'
import {resourcesAnswer} from './web.ts'

import {InventoryWatch, MACHINE} from '#inventory/contract.ts'
import type {InventoryItem, ItemId} from '#inventory/contract.ts'
import {listRow, listStatus, rowOrder, workloadName, workloads} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'
import {boardOfHistory, machineDetail} from '#machine/screen.ts'
import {Machine} from '#machine/server.ts'
import {overviewOf} from '#overview/screen.ts'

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

// The machine's items, the hour's restarts and a span's history, read once for an MCP view: `keep` picks the items it shows, `shown` the one it is about.
export const pageRead = Effect.fn('Metrics.pageRead')(function* (
	services: Effect.Success<typeof viewServices>,
	options: {
		readonly keep: (item: InventoryItem) => boolean
		readonly range: Range
		readonly shown: (items: readonly InventoryItem[]) => Option.Option<ItemId>
	}
) {
	const [history, snapshot, starts] = yield* Effect.all(
		[
			services.metrics.read(HistoryQuery.make({minutes: TIME_FRAME_DURATIONS[options.range]})),
			services.machine.snapshot,
			services.metrics.starts
		],
		{concurrency: 'unbounded'}
	)
	const items = Array.filter(snapshot.items, options.keep)
	const inventory = InventoryWatch.make({
		...listStatus(snapshot),
		rows: pipe(workloads(items), Array.sort(rowOrder), Array.map(listRow)),
		scopeOrigin: services.scopeOrigin
	})
	const read = MachineHistory.make({
		disks: history.disks,
		error: history.error,
		points: Array.map(history.samples, pointOf),
		stale: history.stale,
		time: history.time
	})
	return overviewOf(
		AsyncResult.success(inventory),
		{
			board: boardOfHistory(read, options.range),
			failures: Option.none(),
			history: 'read',
			machine: machineDetail(inventory, Option.some(read)),
			now: yield* DateTime.now,
			scopeOrigin: services.scopeOrigin,
			starts: AsyncResult.success(starts)
		},
		Option.getOrElse(options.shown(items), () => MACHINE)
	)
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
			// The apps the model was given, over the window it read where Deploy draws that window.
			read_resource_history_view: Effect.fnUntraced(function* (input) {
				const named = HashSet.fromIterable(Array.map(input.result.apps, Struct.get('name')))
				const range = Array.findFirst(Range.literals, span =>
					Duration.equals(TIME_FRAME_DURATIONS[span], input.result.minutes)
				)
				const overview = yield* pageRead(services, {
					keep: item => item.kind !== 'exposure' && HashSet.has(named, workloadName(item)),
					range: Option.getOrElse(range, Function.constant('1h' as const)),
					shown: items =>
						pipe(
							Array.head(items),
							Option.filter(() => Option.isSome(input.result.app) && items.length === 1),
							Option.map(Struct.get('id'))
						)
				})
				return yield* renderMcp(h =>
					resourcesAnswer(h, overview, {
						apps: input.result.apps,
						charted: Option.isSome(range),
						focused: Option.isSome(input.result.app),
						sort: input.result.sort,
						whole: {
							cpu: {mean: input.result.cpuPct.mean, peak: input.result.cpuPct.max},
							// Disk space is what it holds now.
							disk: {mean: input.result.diskPct.last, peak: Option.none()},
							memory: {mean: input.result.memoryPct.mean, peak: input.result.memoryPct.max}
						}[input.result.sort]
					})
				)
			})
		})
	})
)

export const metricsHandlers = MetricsRpcs.toLayer(
	Effect.map(Metrics, metrics =>
		MetricsRpcs.of({'metrics.starts': Function.constant(metrics.watchStarts), 'metrics.watch': metrics.watch})
	)
)
