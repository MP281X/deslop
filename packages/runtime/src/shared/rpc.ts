import {Context, Duration, Effect, Exit, Layer, Metric, Option, Schema} from 'effect'

import {RpcMiddleware, RpcSchema} from 'effect/rpc'
import type {Rpc} from 'effect/rpc'

import {labelled, outcomeOf, rpcDuration, rpcRequests, rpcStreamsActive} from '#shared/metrics.ts'
import {withOutcome} from '#shared/spans.ts'

// One tag marks every subscription's spans on both ends, so Scope never reads a stream as a failed call.
export class RpcStream extends RpcMiddleware.Service<RpcStream>()('@deslop/runtime/shared/rpc/RpcStream') {}

// How every unary call ended, on the span RpcServer opens around it: `ok`, or the failure's tag.
export class RpcOutcome extends RpcMiddleware.Service<RpcOutcome>()('@deslop/runtime/shared/rpc/RpcOutcome') {}

// Every call counts against its method, and its outcome names the failure; a subscription counts while it is open.
export class RpcMetrics extends RpcMiddleware.Service<RpcMetrics>()('@deslop/runtime/shared/rpc/RpcMetrics') {}

function durationOf(duration: Duration.Duration) {
	return Duration.toMillis(duration)
}

export const layerRpcMetrics = Layer.succeed(
	RpcMetrics,
	RpcMetrics.of((effect, options) => {
		if (RpcSchema.isStreamSchema(options.rpc.successSchema)) {
			const requests = labelled(rpcRequests, {method: options.rpc._tag, outcome: 'ok'})
			const active = labelled(rpcStreamsActive, {method: options.rpc._tag})
			// The request's scope outlives a subscription's stream, so the gauge falls when it closes.
			return Effect.andThen(
				Effect.acquireRelease(Effect.andThen(Metric.update(requests, 1), Metric.update(active, 1)), () =>
					Metric.update(active, -1)
				),
				effect
			)
		}
		return Effect.flatMap(Effect.timed(Effect.exit(effect)), timed => {
			const [duration, exit] = timed
			return Metric.update(labelled(rpcRequests, {method: options.rpc._tag, outcome: outcomeOf(exit)}), 1).pipe(
				Effect.andThen(Metric.update(labelled(rpcDuration, {method: options.rpc._tag}), durationOf(duration))),
				Effect.andThen(Exit.isSuccess(exit) ? Effect.succeed(exit.value) : Effect.failCause(exit.cause))
			)
		})
	})
)

// Set only while consuming a read. The tag is from the contract, never from its payload.
export const ReadMethod = Context.Reference<Option.Option<(tag: string) => void>>(
	'@deslop/runtime/shared/rpc/ReadMethod',
	{defaultValue: Option.none}
)

export const layerRpcStream = Layer.succeed(
	RpcStream,
	RpcStream.of((effect, options) => {
		if (!RpcSchema.isStreamSchema(options.rpc.successSchema)) return effect
		return Effect.andThen(Effect.annotateCurrentSpan('rpc.stream', true), effect)
	})
)

export const layerRpcOutcome = Layer.succeed(
	RpcOutcome,
	RpcOutcome.of((effect, options) =>
		RpcSchema.isStreamSchema(options.rpc.successSchema) ? effect : withOutcome(effect)
	)
)

export const layerRpcStreamClient = RpcMiddleware.layerClient(RpcStream, options =>
	Effect.gen(function* () {
		Option.map(yield* ReadMethod, note => note(options.rpc._tag))
		if (RpcSchema.isStreamSchema(options.rpc.successSchema)) {
			yield* Effect.annotateCurrentSpan('rpc.stream', true)
		}
		return yield* options.next(options.request)
	})
)

// A caller is named by Auth alone, never by a field it fills in.
export type CallerField = typeof CallerField.Type
const CallerField = Schema.Literals([
	'actingFor',
	'address',
	'authorization',
	'cookie',
	'origin',
	'owner',
	'ownerId',
	'session',
	'user',
	'userId'
])
// A field whose type is a bare string or number.
export type Bare<V, K> = string extends V ? K : number extends V ? K : never
// The fields of a payload record named as an id without a brand.
export type LooseId<P> = P extends object
	? {[K in keyof P]: K extends 'id' ? Bare<P[K], K> : K extends `${string}Id` ? Bare<P[K], K> : never}[keyof P]
	: never
// The RPCs whose payload names its caller or an id without a brand; `layerRpc` refuses a group holding one.
export type Unsafe<R> =
	R extends Rpc.Rpc<infer Tag, infer Payload, infer _Success, infer _Error, infer _Middleware, infer _Requires>
		? [Extract<keyof Payload['Type'], CallerField> | LooseId<Payload['Type']>] extends [never]
			? never
			: Tag
		: never
