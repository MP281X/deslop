import {Cause, Duration, Effect, Exit, Function, Metric, Option, Predicate} from 'effect'

// Durations are milliseconds.
export const DURATION_BOUNDARIES = [1, 2.5, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000, 30_000]

export const rpcRequests = Metric.counter('rpc.requests', {description: 'RPC calls by method and outcome'})
export const rpcDuration = Metric.histogram('rpc.duration', {
	boundaries: DURATION_BOUNDARIES,
	description: 'RPC call duration in milliseconds'
})
export const rpcStreamsActive = Metric.gauge('rpc.streams.active', {description: 'RPC subscriptions open now'})
export const sqlDuration = Metric.histogram('sql.duration', {
	boundaries: DURATION_BOUNDARIES,
	description: 'SQL statement duration in milliseconds'
})

// What an RPC or a call ended as: ok, the failure's own tag, or defect for a crash.
export function outcomeOf(exit: Exit.Exit<unknown, unknown>) {
	if (Exit.isSuccess(exit)) return 'ok'
	return Option.match(Cause.findErrorOption(exit.cause), {
		onNone: Function.constant('defect'),
		onSome: error => (Predicate.hasProperty(error, '_tag') && Predicate.isString(error._tag) ? error._tag : 'failed')
	})
}

// Runs work, counts its exit under a counter's fixed labels, and passes the exit through unchanged.
export function counted<A, E, R>(
	metric: Metric.Metric<number, unknown>,
	attributes: (outcome: string) => Record<string, string>,
	effect: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> {
	return Effect.flatMap(Effect.exit(effect), exit =>
		Effect.andThen(
			Metric.update(Metric.withAttributes(metric, attributes(outcomeOf(exit))), 1),
			Exit.isSuccess(exit) ? Effect.succeed(exit.value) : Effect.failCause(exit.cause)
		)
	)
}

// Runs work, records how long it took in milliseconds under a histogram's fixed labels, and passes the exit through unchanged.
export function timed<A, E, R>(
	metric: Metric.Metric<number, unknown>,
	attributes: Record<string, string>,
	effect: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> {
	return Effect.flatMap(Effect.timed(Effect.exit(effect)), result =>
		Effect.andThen(
			Metric.update(Metric.withAttributes(metric, attributes), Duration.toMillis(result[0])),
			Exit.isSuccess(result[1]) ? Effect.succeed(result[1].value) : Effect.failCause(result[1].cause)
		)
	)
}
