import {Effect, Option, Schema, Stream, Struct} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'
import {TelemetryError} from '@deslop/runtime/shared/activity'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {MetricDetail, MetricList, MetricQuery} from './contract.ts'
import {MetricReads} from './server.ts'
import {metricView} from './web.ts'

import {METRIC} from '#traces/mcp-app.ts'

const queryMetric = Tool.make('query_metric', {
	description:
		'Read a metric summary. Set detail to true for the chart (up to 61 slots, none shorter than five minutes) and all label values, failures first.',
	failure: TelemetryError,
	parameters: Schema.Struct({...MetricQuery.fields, detail: Schema.OptionFromOptionalKey(Schema.Boolean)}),
	success: MetricDetail.mapFields(fields => ({
		...fields,
		first: Schema.OptionFromOptionalKey(fields.first),
		labels: Schema.OptionFromOptionalKey(fields.labels),
		points: Schema.OptionFromOptionalKey(fields.points),
		// The range read as well, which the view charts.
		range: TimeFrame,
		slot: Schema.OptionFromOptionalKey(fields.slot)
	}))
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(METRIC))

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
	queryMetric,
	resultView(queryMetric, METRIC)
)

export const metricToolHandlers = metricTools.toLayer(
	Effect.gen(function* () {
		const metrics = yield* MetricReads
		// A metric's summary with its chart and labels, whether or not the model asked for detail.
		const detailOf = Effect.fnUntraced(function* (query: MetricQuery) {
			const head = yield* Stream.runHead(metrics.metric(query))
			if (Option.isNone(head)) {
				return yield* TelemetryError.make({message: `No metric ${query.name} for ${query.app} in ${query.range}.`})
			}
			return head.value
		})
		return metricTools.of({
			list_metrics: input =>
				Effect.map(
					Stream.runHead(metrics.metrics(input.range)),
					Option.getOrElse(() => MetricList.make({metrics: []}))
				),
			query_metric: Effect.fnUntraced(function* (query) {
				const detail = yield* detailOf(MetricQuery.make(Struct.pick(query, ['app', 'name', 'range'])))
				const full = Option.contains(query.detail, true)
				return {
					...Struct.omit(detail, ['first', 'labels', 'points', 'slot']),
					first: Option.liftPredicate(detail.first, () => full),
					labels: Option.liftPredicate(detail.labels, () => full),
					points: Option.liftPredicate(detail.points, () => full),
					range: query.range,
					slot: Option.liftPredicate(detail.slot, () => full)
				}
			}),
			query_metric_view: input =>
				Effect.flatMap(
					detailOf(MetricQuery.make({app: input.result.app, name: input.result.name, range: input.result.range})),
					detail => renderMcp(h => metricView(h, detail, input.result.range))
				)
		})
	})
)
