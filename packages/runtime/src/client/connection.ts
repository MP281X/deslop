import {
	Array,
	Context,
	Deferred,
	Duration,
	Effect,
	FiberSet,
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

import {RpcClient, RpcClientError, RpcMessage, RpcSerialization} from 'effect/rpc'
import {Socket} from 'effect/socket'

import {Reopened} from '#shared/rpc.ts'

// Calls back when a connection may have died unheard: the app or page is back in front, or the network is another one. Answers how to stop listening.
export type Wakes = (wake: () => void) => () => void

// How long a connection has to answer after a wake: half a second, several round trips on mobile data, and short enough that its replacement still answers within the second. Counted in steps, as an app that wakes is busy, and an answer that waits for it is none too late.
const PROOF = Effect.repeat(Effect.sleep('100 millis'), {times: 4})

// How long a request waits out a connection in doubt before the server counts as out of reach.
const HOLD = Duration.seconds(2)

const silent = Socket.SocketReadError.make({cause: 'No answer after a wake'})

// No connection opened, so a write that meets it changed nothing.
const unopened = Socket.SocketOpenError.make({cause: 'Waiting to connect again', kind: 'Unknown'})

// `Opening` only until the first attempt ends.
const Line = Schema.Literals(['Down', 'Open', 'Opening'])

// Listens for wakes until the scope closes.
export function onWake(wakes: Wakes, wake: () => void) {
	return Effect.acquireRelease(
		Effect.sync(() => wakes(wake)),
		stop => Effect.sync(stop)
	)
}

// The RPC client's socket, which reopens after a drop. A wake has the open connection prove that it lives, or replaces it; one that is down connects at once instead of waiting its turn. What is asked meanwhile is held, so nothing goes out on a dead connection.
export function layerConnection(wakes: Wakes) {
	return Layer.effectContext(
		Effect.gen(function* () {
			const socket = yield* Socket.Socket
			const serialization = yield* RpcSerialization.RpcSerialization
			const settled = Latch.makeUnsafe(false)
			const run = yield* FiberSet.makeRuntime()
			const state = {
				// Pongs heard on this connection and pings sent, which the server answers in turn.
				answered: 0,
				asked: 0,
				// Ends the connection, or the attempt under way.
				dead: Deferred.makeUnsafe<never, Socket.SocketError>(),
				// Whether the next attempt goes at once, as the first one and those after a wake do.
				eager: true,
				line: Line.make('Opening'),
				opened: Deferred.makeUnsafe<void>(),
				// The ping whose answer settles a wake.
				proof: 0,
				// The client of each request sent and not answered yet, by the request's id.
				sent: HashMap.empty<number | string, number>(),
				tries: 0,
				woken: Deferred.makeUnsafe<void>()
			}

			function settle() {
				state.eager = false
				settled.openUnsafe()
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

			const counted = RpcSerialization.RpcSerialization.of({
				...serialization,
				// Called anew for each connection.
				makeUnsafe(options) {
					const parser = serialization.makeUnsafe(options)
					state.answered = 0
					state.asked = 0
					return {
						decode(bytes) {
							const frames = parser.decode(bytes)
							state.answered += Array.countBy(frames, Predicate.isTagged('Pong'))
							if (state.line === 'Open' && state.answered >= state.proof) settle()
							return frames
						},
						encode(frame) {
							if (Predicate.isTagged(frame, 'Ping')) state.asked += 1
							return parser.encode(frame)
						}
					}
				}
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
				Effect.provideService(RpcSerialization.RpcSerialization, counted),
				Effect.provideService(RpcClient.ConnectionHooks, {
					onConnect: Effect.sync(() => {
						state.line = 'Open'
						state.proof = 0
						state.tries = 0
						settle()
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

			const ask = Effect.ignore(protocol.send(0, RpcMessage.constPing), {
				log: 'Warn',
				message: 'The connection could not be asked whether it lives'
			})
			yield* onWake(wakes, () => {
				const open = state.line === 'Open'
				const proving = open && state.eager
				settled.closeUnsafe()
				state.eager = true
				state.tries = 0
				state.proof = Number.increment(state.asked)
				// Taken first: the attempt a wake starts is not the one it replaces.
				const reason = open ? silent : unopened
				const replace = Deferred.fail(state.dead, Socket.SocketError.make({reason}))
				Deferred.doneUnsafe(state.woken, Effect.void)
				state.woken = Deferred.makeUnsafe()
				if (open) run(ask)
				// A second wake, as when the network comes back just after the app, asks again but gives no more time.
				if (!proving) run(open ? Effect.raceFirst(settled.await, Effect.andThen(PROOF, replace)) : replace)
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
