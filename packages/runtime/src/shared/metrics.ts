import {Cause, Duration, Effect, Exit, Function, Metric, Option, Predicate} from 'effect'

// Durations are milliseconds; `time_unit` makes Effect's OTLP exporter emit UCUM unit `ms`.
export const DURATION_BOUNDARIES = [1, 2.5, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000, 30_000]
export const MILLISECONDS = {time_unit: 'milliseconds'} as const
// How often an app reports its metrics, so a chart's bar shorter than this would mostly stand empty.
export const METRICS_INTERVAL = Duration.minutes(5)

export const httpRequests = Metric.counter('http.requests', {description: 'HTTP requests by route and status class'})
export const httpDuration = Metric.histogram('http.duration', {
	attributes: MILLISECONDS,
	boundaries: DURATION_BOUNDARIES,
	description: 'HTTP request duration in milliseconds'
})
export const rpcRequests = Metric.counter('rpc.requests', {description: 'RPC calls by method and outcome'})
export const rpcDuration = Metric.histogram('rpc.duration', {
	attributes: MILLISECONDS,
	boundaries: DURATION_BOUNDARIES,
	description: 'RPC call duration in milliseconds'
})
export const rpcStreamsActive = Metric.gauge('rpc.streams.active', {description: 'RPC subscriptions open now'})
export const sqlDuration = Metric.histogram('sql.duration', {
	attributes: MILLISECONDS,
	boundaries: DURATION_BOUNDARIES,
	description: 'SQL statement duration in milliseconds'
})

// What an RPC or a call ended as: ok, the failure's own tag, interrupted, or defect for a crash.
export function outcomeOf(exit: Exit.Exit<unknown, unknown>) {
	if (Exit.isSuccess(exit)) return 'ok'
	if (Cause.hasInterruptsOnly(exit.cause)) return 'interrupted'
	return Option.match(Cause.findErrorOption(exit.cause), {
		onNone: Function.constant('defect'),
		onSome: error => (Predicate.hasProperty(error, '_tag') && Predicate.isString(error._tag) ? error._tag : 'failed')
	})
}

// Runs work, counts its exit under a counter's fixed labels, and passes the exit through unchanged; an interrupted call counts too.
export function counted<A, E, R>(
	metric: Metric.Metric<number, unknown>,
	attributes: (outcome: string) => Record<string, string>,
	effect: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> {
	return Effect.onExit(effect, exit => Metric.update(Metric.withAttributes(metric, attributes(outcomeOf(exit))), 1))
}
