import {Effect, Function, Option, Schema, Stream, Struct} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {TimeFrame} from '@deslop/runtime/shared/time'

import {MetricDetail, MetricList, MetricQuery} from './contract.ts'
import {MetricReads} from './server.ts'

import {TelemetryError} from '#telemetry/contract.ts'

export const metricTools = Toolkit.make(
	Tool.make('list_metrics', {
		description:
			'List the metrics our apps export for a rolling range, grouped by app: a counter’s delta, a gauge’s latest value or a histogram’s p95, failing outcomes first. Use query_metric for details.',
		failure: TelemetryError,
		parameters: Schema.Struct({range: TimeFrame}),
		success: MetricList
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true),
	Tool.make('query_metric', {
		description: 'Read a metric summary. Set detail to true for 60 chart slots and all label values, failures first.',
		failure: TelemetryError,
		parameters: Schema.Struct({...MetricQuery.fields, detail: Schema.OptionFromOptionalKey(Schema.Boolean)}),
		success: MetricDetail.mapFields(fields => ({
			...fields,
			first: Schema.OptionFromOptionalKey(fields.first),
			labels: Schema.OptionFromOptionalKey(fields.labels),
			points: Schema.OptionFromOptionalKey(fields.points),
			slot: Schema.OptionFromOptionalKey(fields.slot)
		}))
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
					const head = yield* Stream.runHead(metrics.metric(Struct.omit(query, ['detail'])))
					if (Option.isNone(head)) {
						return yield* TelemetryError.make({
							cause: Option.none(),
							message: `No metric ${query.name} for ${query.app} in ${query.range}.`
						})
					}
					const full = Option.contains(query.detail, true)
					return {
						...head.value,
						first: Option.liftPredicate(head.value.first, () => full),
						labels: Option.liftPredicate(head.value.labels, () => full),
						points: Option.liftPredicate(head.value.points, () => full),
						slot: Option.liftPredicate(head.value.slot, () => full)
					}
				})
		})
	})
)
