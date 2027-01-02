import {
	Array,
	Cause,
	Deferred,
	Duration,
	Effect,
	Fiber,
	Layer,
	Match,
	MutableHashMap,
	Option,
	Predicate,
	Schema,
	pipe
} from 'effect'

import {RpcClient, RpcClientError, RpcSerialization} from 'effect/rpc'
import type {RpcMessage} from 'effect/rpc'
import {Socket} from 'effect/socket'

import {layerConnection} from '#client/connection.ts'
import type {Wakes} from '#client/connection.ts'
import {Reopened, layerRpcStreamClient} from '#shared/rpc.ts'

// The two frames this protocol makes itself, shaped as Effect's RPC client encodes them.
const ClientProtocolErrorFrame = Schema.TaggedStruct('ClientProtocolError', {
	error: Schema.instanceOf(RpcClientError.RpcClientError),
	requestIds: Schema.Array(Schema.Union([Schema.String, Schema.Finite]))
})
const InterruptFrame = Schema.TaggedStruct('Interrupt', {requestId: Schema.Union([Schema.String, Schema.Finite])})

// Far past the slowest answer Scope has measured, a Trips booking read at under 9 seconds; a stream's first value is its answer, so a subscription that answered once has no deadline.
const ANSWER_WITHIN = Duration.minutes(1)

type Waiting = {
	readonly clientId: number
	readonly deadline: Fiber.Fiber<void>
	readonly timedOut: Deferred.Deferred<never, RpcClientError.RpcClientError>
}

// Every request gets its first answer within the deadline or fails without assuming whether the transport sent it.
export const layerAnswerDeadline = Layer.effect(
	RpcClient.Protocol,
	Effect.gen(function* () {
		const protocol = yield* RpcClient.Protocol
		const scope = yield* Effect.scope
		const receivers = MutableHashMap.empty<number, (response: RpcMessage.FromServerEncoded) => Effect.Effect<void>>()
		const waiting = MutableHashMap.empty<number | string, Waiting>()

		function take(requestId: number | string) {
			const request = MutableHashMap.get(waiting, requestId)
			MutableHashMap.remove(waiting, requestId)
			return request
		}

		function settle(requestIds: readonly (number | string)[]) {
			return Effect.forEach(
				requestIds,
				requestId =>
					Option.match(take(requestId), {
						onNone: () => Effect.void,
						onSome: request => Fiber.interrupt(request.deadline)
					}),
				{concurrency: 1, discard: true}
			)
		}

		function requestsOf(clientId: number) {
			return pipe(
				MutableHashMap.keys(waiting),
				Array.fromIterable,
				Array.filter(requestId =>
					pipe(
						waiting,
						MutableHashMap.get(requestId),
						Option.exists(request => request.clientId === clientId)
					)
				)
			)
		}

		return RpcClient.Protocol.of({
			...protocol,
			run: Effect.fnUntraced(function* (clientId, receive) {
				MutableHashMap.set(receivers, clientId, receive)
				return yield* Effect.ensuring(
					// A chunk or exit answers its request; a protocol error or defect ends the requests it names, or all of them.
					protocol.run(clientId, response =>
						pipe(
							response,
							Match.valueTags({
								Chunk: chunk => settle([chunk.requestId]),
								ClientProtocolError: failure => settle(failure.requestIds ?? requestsOf(clientId)),
								Defect: () => settle(requestsOf(clientId)),
								Exit: exit => settle([exit.requestId]),
								Pong: () => Effect.void,
								Request: () => Effect.void
							}),
							Effect.andThen(receive(response))
						)
					),
					Effect.sync(() => MutableHashMap.remove(receivers, clientId))
				)
			}),
			send(clientId, message, transferables) {
				return Match.valueTags(message, {
					Ack: () => protocol.send(clientId, message, transferables),
					Eof: () => protocol.send(clientId, message, transferables),
					Interrupt: interrupt => Effect.andThen(settle([interrupt.requestId]), protocol.send(clientId, message)),
					Ping: () => protocol.send(clientId, message, transferables),
					Request: Effect.fnUntraced(function* (request) {
						const timedOut = yield* Deferred.make<never, RpcClientError.RpcClientError>()
						const deadline = yield* Effect.gen(function* () {
							const expired = Option.getOrUndefined(take(request.id))
							if (Predicate.isUndefined(expired)) return
							// A send can reach the wire before its effect finishes.
							const error = RpcClientError.RpcClientError.make({
								// A code of its own, by which Scope tells a server that hangs from a connection that dropped.
								reason: Socket.SocketCloseError.make({
									closeReason: `No answer within ${Duration.format(ANSWER_WITHIN)}`,
									code: 4408
								})
							})
							yield* Deferred.fail(expired.timedOut, error)
							const receive = Option.getOrUndefined(MutableHashMap.get(receivers, clientId))
							if (Predicate.isNotUndefined(receive)) {
								yield* receive(ClientProtocolErrorFrame.make({error, requestIds: [request.id]}))
							}
							yield* Effect.ignore(protocol.send(clientId, InterruptFrame.make({requestId: request.id})), {
								log: 'Warn',
								message: 'The server was not told to stop an unanswered request'
							})
						}).pipe(Effect.delay(ANSWER_WITHIN), Effect.forkIn(scope))
						const tracked: Waiting = {clientId, deadline, timedOut}
						MutableHashMap.set(waiting, request.id, tracked)
						yield* protocol.send(clientId, request, transferables).pipe(
							Effect.raceFirst(Deferred.await(tracked.timedOut)),
							Effect.onError(() => settle([request.id]))
						)
					})
				})
			}
		})
	})
)

// The one RPC transport of the web and iOS clients: binary frames over a socket that reopens after a drop; iOS supplies its guarded session handshake. A socket that cannot open fails every waiting request and read, so a cold start without a network says so instead of waiting for one.
export function layerSocketProtocol(socket: Layer.Layer<Socket.Socket>, wakes: Wakes) {
	return Layer.mergeAll(layerAnswerDeadline, layerRpcStreamClient, Layer.effect(Reopened, Reopened)).pipe(
		Layer.provide(layerConnection(wakes)),
		Layer.provide(socket),
		Layer.provideMerge(RpcSerialization.layerSchemaBinary())
	)
}

// A write the transport failed: one the socket never sent changed nothing, while a dropped or unanswered one may have taken effect, so each says which.
export class WriteError extends Schema.TaggedError<WriteError, {readonly brand: unique symbol}>()('WriteError', {
	cause: Schema.Defect(),
	message: Schema.String
}) {}

// A write never sent, since the server is out of reach.
export function unsent(cause: unknown) {
	return WriteError.make({cause, message: 'The server could not be reached, so nothing was changed.'})
}

// Retiring the RPC runtime can interrupt a sent call without a protocol error.
function uncertain(cause: unknown) {
	return WriteError.make({
		cause,
		message: 'The server did not answer. Check if the change was made before trying again.'
	})
}

export function writeOutcome<A, E, R>(write: Effect.Effect<A, E, R>) {
	return write.pipe(
		Effect.catchIf(
			(error): error is Extract<E, RpcClientError.RpcClientError> => Schema.is(RpcClientError.RpcClientError)(error),
			error => (Schema.is(Socket.SocketOpenError)(error.reason) ? unsent(error) : uncertain(error))
		),
		Effect.catchCauseIf(Cause.hasInterruptsOnly, cause => Effect.fail(uncertain(cause)))
	)
}
