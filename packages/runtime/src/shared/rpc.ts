import {Context, Effect, Layer, Option, Schema} from 'effect'
import type {Tracer} from 'effect'

import {RpcMiddleware, RpcSchema} from 'effect/rpc'
import type {Rpc} from 'effect/rpc'

import {withOutcome} from '#shared/spans.ts'

// One tag marks every subscription's spans on both ends, so Scope never reads a stream as a failed call; any other call's span says how it ended.
export class RpcStream extends RpcMiddleware.Service<RpcStream>()('@deslop/runtime/shared/rpc/RpcStream') {}

// Resolves the next time the client's connection opens, given by the connection itself.
export const Reopened = Context.Reference<Effect.Effect<void>>('@deslop/runtime/shared/rpc/Reopened', {
	defaultValue: () => Effect.never
})

// A call a read makes: its method from the contract, never from its payload, its span, and when its connection next opens.
export type ReadCall = {
	readonly method: string
	readonly reopened: Effect.Effect<void>
	readonly span: Option.Option<Tracer.Span>
}

// Set only while consuming a read, which hears of each call it makes.
export const NoteCall = Context.Reference<Option.Option<(call: ReadCall) => void>>(
	'@deslop/runtime/shared/rpc/NoteCall',
	{defaultValue: Option.none}
)

export const layerRpcStream = Layer.succeed(
	RpcStream,
	RpcStream.of((effect, options) => {
		// Identify work inside even a still-open server call, whose own span may end days later.
		const work = Effect.annotateSpans(effect, 'server.rpc', true)
		if (!RpcSchema.isStreamSchema(options.rpc.successSchema)) return withOutcome(work)
		return Effect.andThen(Effect.annotateCurrentSpan('rpc.stream', true), work)
	})
)

export const layerRpcStreamClient = RpcMiddleware.layerClient(RpcStream, options =>
	Effect.gen(function* () {
		const span = yield* Effect.option(Effect.currentSpan)
		const reopened = yield* Reopened
		Option.map(yield* NoteCall, note => note({method: options.rpc._tag, reopened, span}))
		if (RpcSchema.isStreamSchema(options.rpc.successSchema)) {
			yield* Effect.annotateCurrentSpan('rpc.stream', true)
		}
		return yield* options.next(options.request)
	})
)

// A caller is named by Gateway alone, never by a field it fills in.
export type CallerField = typeof CallerField.Type
export const CallerField = Schema.Literals([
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
