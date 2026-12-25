import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	Data,
	Duration,
	Effect,
	Exit,
	Fiber,
	Function,
	Layer,
	MutableRef,
	Option,
	Predicate,
	Queue,
	Schema,
	Scope,
	String
} from 'effect'

import {RpcClient, RpcSerialization} from 'effect/rpc'
import type {RpcMessage} from 'effect/rpc'
import {Socket} from 'effect/socket'
import {TestClock} from 'effect/testing'

import {layerConnection} from '#client/connection.ts'
import {Reopened} from '#shared/rpc.ts'

const ask = Data.taggedEnum<RpcMessage.FromClientEncoded>().Request({
	headers: [],
	id: 1,
	payload: undefined,
	tag: 'items.save'
})
const refused = Socket.SocketError.make({reason: Socket.SocketOpenError.make({cause: 'refused', kind: 'Unknown'})})
const pong = Data.taggedEnum<RpcMessage.FromServerEncoded>().Pong()
const closed = Socket.SocketError.make({reason: Socket.SocketCloseError.make({code: 1006})})

// How long a connection takes to open.
const CONNECTS_IN = Duration.millis(50)

// A server that answers pings while `alive`, and a client connected to it. Every attempt to connect is counted.
const opening = Effect.gen(function* () {
	const server = {alive: true, asked: Array.empty<string>(), attempts: 0, up: true}
	const wire = MutableRef.make(yield* Queue.unbounded<Uint8Array | string, Socket.SocketError>())
	const wake = MutableRef.make(Function.constVoid)
	const parser = Context.get(
		yield* Layer.build(RpcSerialization.layerJson),
		RpcSerialization.RpcSerialization
	).makeUnsafe()
	const socket = Socket.make({
		reader: Effect.gen(function* () {
			server.attempts += 1
			if (!server.up) return yield* refused
			yield* Effect.sleep(CONNECTS_IN)
			const incoming = yield* Queue.unbounded<Uint8Array | string, Socket.SocketError>()
			MutableRef.set(wire, incoming)
			return {pull: Queue.takeAll(incoming), upgrade: () => Effect.die('Not used')}
		}),
		writer: Effect.succeed({
			write: Effect.fnUntraced(function* (frame) {
				if (!server.alive) return
				if (!Predicate.isString(frame)) return assert.fail('The test speaks JSON')
				if (Option.isSome(String.match(frame, /Ping/u))) {
					yield* Queue.offer(MutableRef.get(wire), parser.encode(pong) ?? '')
				} else {
					server.asked = Array.append(server.asked, frame)
				}
			}),
			writeAll: () => Effect.die('Not used')
		})
	})
	const context = yield* Layer.build(
		layerConnection(listener => {
			MutableRef.set(wake, listener)
			return Function.constVoid
		}).pipe(Layer.provide(Layer.succeed(Socket.Socket, socket)), Layer.provide(RpcSerialization.layerJson))
	)
	return {
		drop: Effect.suspend(() => Queue.fail(MutableRef.get(wire), closed)),
		protocol: Context.get(context, RpcClient.Protocol),
		reopened: Context.get(context, Reopened),
		send: Context.get(context, RpcClient.Protocol).send(0, ask),
		server,
		wake: Effect.sync(() => MutableRef.get(wake)())
	}
})

const open = Effect.tap(opening, () => TestClock.adjust(CONNECTS_IN))

it.effect(
	'a wake while the first connection opens starts it anew, and what is asked meanwhile goes out once',
	Effect.fnUntraced(function* () {
		const line = yield* opening
		const asked = yield* Effect.forkChild(line.send, {startImmediately: true})
		yield* TestClock.adjust('10 millis')
		yield* line.wake
		yield* TestClock.adjust(CONNECTS_IN)
		yield* Fiber.join(asked)
		assert.strictEqual(line.server.attempts, 2)
		assert.lengthOf(line.server.asked, 1)
	})
)

it.effect(
	'a wake keeps a connection that answers, and what is asked meanwhile goes out on it',
	Effect.fnUntraced(function* () {
		const line = yield* open
		yield* line.wake
		yield* line.send
		assert.lengthOf(line.server.asked, 1)
		yield* TestClock.adjust('10 seconds')
		assert.strictEqual(line.server.attempts, 1)
	})
)

it.effect(
	'a wake replaces a connection that stays silent within half a second, and what is asked meanwhile waits for the new one',
	Effect.fnUntraced(function* () {
		const line = yield* open
		line.server.alive = false
		yield* line.wake
		const asked = yield* Effect.forkChild(line.send, {startImmediately: true})
		yield* TestClock.adjust('400 millis')
		line.server.alive = true
		assert.strictEqual(line.server.attempts, 1)
		assert.lengthOf(line.server.asked, 0)
		yield* TestClock.adjust('100 millis')
		assert.strictEqual(line.server.attempts, 2)
		yield* TestClock.adjust(CONNECTS_IN)
		yield* Fiber.join(asked)
		assert.lengthOf(line.server.asked, 1)
	})
)

it.effect(
	'a second wake gives a silent connection no more time',
	Effect.fnUntraced(function* () {
		const line = yield* open
		line.server.alive = false
		yield* line.wake
		yield* TestClock.adjust('400 millis')
		yield* line.wake
		yield* TestClock.adjust('100 millis')
		assert.strictEqual(line.server.attempts, 2)
	})
)

it.effect(
	'what waits for the first connection fails unsent when the client ends',
	Effect.fnUntraced(function* () {
		const scope = yield* Scope.make()
		const asked = yield* opening.pipe(
			Scope.provide(scope),
			Effect.flatMap(line => Effect.forkChild(Effect.exit(line.send), {startImmediately: true}))
		)
		yield* Scope.close(scope, Exit.void)
		const failure = Option.getOrThrow(Exit.findErrorOption(yield* Fiber.join(asked)))
		assert.isTrue(Schema.is(Socket.SocketOpenError)(failure.reason))
	})
)

it.effect(
	'a replaced connection ends what was sent on it, never what waits for the next',
	Effect.fnUntraced(function* () {
		const line = yield* open
		const ended = MutableRef.make(Array.empty<unknown>())
		yield* Effect.forkChild(
			line.protocol.run(0, response =>
				Effect.sync(() => {
					if (Predicate.isTagged(response, 'ClientProtocolError')) {
						MutableRef.update(ended, Array.append(response.requestIds))
					}
				})
			),
			{startImmediately: true}
		)
		yield* line.send
		line.server.alive = false
		yield* line.wake
		const waits = yield* Effect.forkChild(line.protocol.send(0, {...ask, id: 2}), {startImmediately: true})
		yield* TestClock.adjust('500 millis')
		line.server.alive = true
		yield* TestClock.adjust(CONNECTS_IN)
		yield* Fiber.join(waits)
		assert.deepStrictEqual(MutableRef.get(ended), [[1]])
		assert.lengthOf(line.server.asked, 2)
	})
)

it.effect(
	'a drop comes back at a moment of its own, and one that lasts says so before anything is sent',
	Effect.fnUntraced(function* () {
		const line = yield* open
		const reopened = yield* Effect.forkChild(line.reopened, {startImmediately: true})
		line.server.up = false
		yield* line.drop
		const asked = yield* Effect.forkChild(Effect.exit(line.send), {startImmediately: true})
		yield* TestClock.adjust('200 millis')
		assert.strictEqual(line.server.attempts, 1)
		assert.isUndefined(asked.pollUnsafe())
		yield* TestClock.adjust('550 millis')
		assert.isAbove(line.server.attempts, 1)
		const failure = Option.getOrThrow(Exit.findErrorOption(yield* Fiber.join(asked)))
		assert.isTrue(Schema.is(Socket.SocketOpenError)(failure.reason))
		assert.lengthOf(line.server.asked, 0)

		// Minutes later it still tries every few seconds, and a wake connects at once.
		yield* TestClock.adjust('5 minutes')
		line.server.up = true
		assert.isUndefined(reopened.pollUnsafe())
		yield* line.wake
		yield* TestClock.adjust(CONNECTS_IN)
		yield* Fiber.join(reopened)
		yield* line.send
		assert.lengthOf(line.server.asked, 1)
	})
)
