import {Cause, Exit, Function, Metric, Option, Predicate} from 'effect'

// Every instrument the runtime and the apps record is named once here, so Scope shows one metric per name.
// Durations are milliseconds, from a millisecond to half a minute.
const DURATION_BOUNDARIES = [1, 2.5, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000, 30_000]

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

// A labelled series of an instrument; label sets stay closed, so the registry holds one series per combination.
export function labelled<Input, State>(
	metric: Metric.Metric<Input, State>,
	attributes: Readonly<Record<string, string>>
): Metric.Metric<Input, State> {
	return Metric.withAttributes(metric, attributes)
}

// What an RPC or a call ended as: ok, the failure's own tag, or defect for a crash.
export function outcomeOf(exit: Exit.Exit<unknown, unknown>) {
	if (Exit.isSuccess(exit)) return 'ok'
	const failure = Cause.findErrorOption(exit.cause)
	return Option.match(failure, {
		onNone: Function.constant('defect'),
		onSome: error => (Predicate.hasProperty(error, '_tag') && Predicate.isString(error._tag) ? error._tag : 'failed')
	})
}
