import {Context, Duration, Effect, Layer, Metric, Option, Schema} from 'effect'

import {RpcMiddleware, RpcSchema} from 'effect/rpc'
import type {Rpc} from 'effect/rpc'

import {counted, rpcDuration, rpcRequests, rpcStreamsActive} from '#shared/metrics.ts'
import {withOutcome} from '#shared/spans.ts'

// One tag marks every subscription's spans on both ends, so Scope never reads a stream as a failed call.
export class RpcStream extends RpcMiddleware.Service<RpcStream>()('@deslop/runtime/shared/rpc/RpcStream') {}

// Every call counts against its method, and its outcome names the failure, on the span RpcServer opens around it too; a subscription counts while it is open.
export class RpcMetrics extends RpcMiddleware.Service<RpcMetrics>()('@deslop/runtime/shared/rpc/RpcMetrics') {}

export const layerRpcMetrics = Layer.succeed(
	RpcMetrics,
	RpcMetrics.of((effect, options) => {
		if (RpcSchema.isStreamSchema(options.rpc.successSchema)) {
			const active = Metric.withAttributes(rpcStreamsActive, {method: options.rpc._tag})
			// The request's scope outlives a subscription's stream, so the gauge falls when it closes.
			return Effect.andThen(
				Effect.acquireRelease(
					Effect.andThen(
						Metric.update(Metric.withAttributes(rpcRequests, {method: options.rpc._tag, outcome: 'ok'}), 1),
						Metric.update(active, 1)
					),
					() => Metric.update(active, -1)
				),
				effect
			)
		}
		return Effect.trackDuration(
			counted(rpcRequests, outcome => ({method: options.rpc._tag, outcome}), withOutcome(effect)),
			Metric.withAttributes(rpcDuration, {method: options.rpc._tag}),
			Duration.toMillis
		)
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
