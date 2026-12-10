import {Context, Effect, Layer, Option, Schema} from 'effect'

import {RpcMiddleware, RpcSchema} from 'effect/rpc'
import type {Rpc} from 'effect/rpc'

import {withOutcome} from '#shared/spans.ts'

// One tag marks every subscription's spans on both ends, so Scope never reads a stream as a failed call.
export class RpcStream extends RpcMiddleware.Service<RpcStream>()('@deslop/runtime/shared/rpc/RpcStream') {}

// How every unary call ended, on the span RpcServer opens around it: `ok`, or the failure's tag.
export class RpcOutcome extends RpcMiddleware.Service<RpcOutcome>()('@deslop/runtime/shared/rpc/RpcOutcome') {}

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
