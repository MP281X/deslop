import {Effect, Function} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {appView} from '@deslop/runtime/server/mcp-app'

import {HistoryQuery, MetricsRpcs} from './contract.ts'
import {RESOURCES} from './mcp-app.ts'
import {ResourceHistoryInput, ResourceSummary, focusedResourceHistory} from './mcp.ts'
import {Metrics} from './server.ts'

import {DeployError} from '#machine/contract.ts'
import {Machine} from '#machine/server.ts'

export const metricsTools = Toolkit.make(
	Tool.make('read_resource_history', {
		description:
			'Inspect window-weighted CPU and RAM consumers, machine capacity and min/mean/max/last percentages over minutes (default 60). Filter with app, rank with sort (memory or cpu) and cap with limit. Set series=true for aligned 60-point history (including matched apps when app is set).',
		failure: DeployError,
		parameters: ResourceHistoryInput,
		success: ResourceSummary
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appView(RESOURCES))
)

export const metricsToolHandlers = metricsTools.toLayer(
	Effect.gen(function* () {
		const machine = yield* Machine
		const metrics = yield* Metrics
		return metricsTools.of({
			read_resource_history: Effect.fnUntraced(function* (input) {
				const read = yield* Effect.all(
					{history: metrics.read(HistoryQuery.make({minutes: input.minutes})), snapshot: machine.snapshot},
					{concurrency: 'unbounded'}
				)
				return focusedResourceHistory(read, input)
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
