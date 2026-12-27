import {
	Array,
	Context,
	Deferred,
	Duration,
	Effect,
	HashMap,
	Latch,
	Layer,
	Number,
	Option,
	Predicate,
	Random,
	Schedule,
	Schema,
	pipe
} from 'effect'
import type {Scope} from 'effect'

import {RpcClient, RpcClientError} from 'effect/rpc'
import {Socket} from 'effect/socket'

import {Reopened} from '#shared/rpc.ts'

// Calls back until its scope closes when a connection may have died unheard: the app or page is back in front, or the network is another one. It calls in the event itself, before whatever else the return has the app ask for.
export type Wakes = (wake: () => void) => Effect.Effect<void, never, Scope.Scope>

// How long a request waits out a connection in doubt before the server counts as out of reach.
const HOLD = Duration.seconds(2)

const silent = Socket.SocketReadError.make({cause: 'Connection replaced on wake'})

// No connection opened, so a write that meets it changed nothing.
const unopened = Socket.SocketOpenError.make({cause: 'Waiting to connect again', kind: 'Unknown'})

// `Opening` only until the first attempt ends.
const Line = Schema.Literals(['Down', 'Open', 'Opening'])

// The RPC client's socket, which reopens after a drop. A wake replaces the socket immediately. What is asked meanwhile is held, so nothing goes out on a dead connection.
export function layerConnection(wakes: Wakes) {
	return Layer.effectContext(
		Effect.gen(function* () {
			const socket = yield* Socket.Socket
			const settled = Latch.makeUnsafe(false)
			const state = {
				// Ends the connection, or the attempt under way.
				dead: Deferred.makeUnsafe<never, Socket.SocketError>(),
				// Whether the next attempt goes at once, as the first one and those after a wake do.
				eager: true,
				line: Line.make('Opening'),
				opened: Deferred.makeUnsafe<void>(),
				// The client of each request sent and not answered yet, by the request's id.
				sent: HashMap.empty<number | string, number>(),
				tries: 0,
				woken: Deferred.makeUnsafe<void>()
			}

			// Every client drops at once when a server restarts, so each comes back at a moment of its own.
			const turn = Effect.flatMap(Random.nextBetween(0.5, 1), spread =>
				Effect.sleep(spread * Number.min(500 * 1.5 ** state.tries, 5000))
			)

			const guarded = Socket.make({
				reader: Effect.gen(function* () {
					// An attempt failed, so whoever waits for one is told.
					if (state.tries > 0) settled.openUnsafe()
					if (!state.eager) yield* Effect.raceFirst(turn, Deferred.await(state.woken))
					state.eager = false
					state.tries += 1
					state.dead = Deferred.makeUnsafe()
					const dead = Deferred.await(state.dead)
					const reader = yield* Effect.raceFirst(socket.reader, dead)
					return {...reader, pull: Effect.raceFirst(reader.pull, dead)}
				}),
				writer: socket.writer
			})

			// Nothing connects any more, so whoever waits is told.
			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					state.line = 'Down'
					settled.openUnsafe()
				})
			)

			const protocol = yield* RpcClient.makeProtocolSocket({
				// Effect's default ping timeout equals the 5-second ping interval, so any pong delay would close the socket; a pong gets 15 seconds.
				pingTimeout: '15 seconds',
				// The reader waits its turn itself: Effect's own wait can't be cut short, and never starts over once connected.
				retryPolicy: Schedule.forever
			}).pipe(
				Effect.provideService(Socket.Socket, guarded),
				Effect.provideService(RpcClient.ConnectionHooks, {
					onConnect: Effect.sync(() => {
						state.line = 'Open'
						state.tries = 0
						settled.openUnsafe()
						Deferred.doneUnsafe(state.opened, Effect.void)
						state.opened = Deferred.makeUnsafe()
					}),
					// Also when an attempt failed.
					onDisconnect: Effect.sync(() => {
						if (state.line === 'Open') settled.closeUnsafe()
						state.line = 'Down'
					})
				})
			)

			yield* wakes(() => {
				// Stop sends in the event itself. Fail only requests on the retired socket, never replay them.
				settled.closeUnsafe()
				state.eager = true
				state.tries = 0
				const reason = state.line === 'Open' ? silent : unopened
				Deferred.doneUnsafe(state.dead, Effect.fail(Socket.SocketError.make({reason})))
				Deferred.doneUnsafe(state.woken, Effect.void)
				state.woken = Deferred.makeUnsafe()
			})

			return Context.add(
				Context.make(RpcClient.Protocol, {
					...protocol,
					run(clientId, receive) {
						return protocol.run(clientId, response => {
							if (Predicate.isTagged(response, 'Exit')) state.sent = HashMap.remove(state.sent, response.requestId)
							if (!Predicate.isTagged(response, 'ClientProtocolError')) return receive(response)
							// A drop ends what was sent on it, not what is held for the next connection.
							const requestIds = pipe(
								state.sent,
								HashMap.filter(client => client === clientId),
								HashMap.keys,
								Array.fromIterable
							)
							state.sent = HashMap.removeMany(state.sent, requestIds)
							return receive({...response, requestIds})
						})
					},
					send(clientId, message, transferables) {
						if (Predicate.isTagged(message, 'Interrupt')) state.sent = HashMap.remove(state.sent, message.requestId)
						if (!Predicate.isTagged(message, 'Request')) return protocol.send(clientId, message, transferables)
						return Effect.gen(function* () {
							// The first connection may take its time.
							const waited = yield* state.line === 'Opening'
								? Effect.asSome(settled.await)
								: Effect.timeoutOption(settled.await, HOLD)
							if (Option.isNone(waited) || state.line === 'Down') {
								return yield* RpcClientError.RpcClientError.make({reason: unopened})
							}
							state.sent = HashMap.set(state.sent, message.id, clientId)
							yield* protocol.send(clientId, message, transferables)
						})
					}
				}),
				Reopened,
				Effect.suspend(() => Deferred.await(state.opened))
			)
		})
	)
}
