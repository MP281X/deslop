import {Effect, Function, Option, Schema, Stream} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {TimeFrame} from '@deslop/runtime/shared/time'

import {MetricDetail, MetricList, MetricQuery} from './contract.ts'
import {MetricReads} from './server.ts'

import {TelemetryError} from '#telemetry/contract.ts'

export const metricTools = Toolkit.make(
	Tool.make('list_metrics', {
		description:
			'List the metrics our apps export for a rolling range, grouped by app: a counter’s delta, a gauge’s latest value or a histogram’s p95, failing outcomes first. Call query_metric(app, name, range) for its chart, facts and breakdown by label.',
		failure: TelemetryError,
		parameters: Schema.Struct({range: TimeFrame}),
		success: MetricList
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true),
	Tool.make('query_metric', {
		description:
			'Read one metric over a range: its points in 60 slots, its total, latest, min, max and p50/p95 (a histogram’s merged buckets), and its breakdown by label value. Calls, latency and SQL are rpc.requests, rpc.duration and sql.duration.',
		failure: TelemetryError,
		parameters: MetricQuery,
		success: MetricDetail
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
)

export const metricToolHandlers = metricTools.toLayer(
	Effect.gen(function* () {
		const metrics = yield* MetricReads
		return metricTools.of({
			list_metrics: input =>
				Effect.map(Stream.runHead(metrics.metrics(input.range)), Option.getOrElse(Function.constant({metrics: []}))),
			query_metric: query =>
				Effect.gen(function* () {
					const head = yield* Stream.runHead(metrics.metric(query))
					if (Option.isNone(head)) {
						return yield* TelemetryError.make({
							cause: Option.none(),
							message: `No metric ${query.name} for ${query.app} in ${query.range}.`
						})
					}
					return head.value
				})
		})
	})
)
