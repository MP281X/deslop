import {assert, it} from '@effect/vitest'

import {Context, Data, Deferred, Effect, Fiber, Layer, Predicate, Queue, Schema, pipe} from 'effect'

// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- The transport and its failures are supplied by the in-memory stand-in.
import {RpcClient, RpcClientError} from 'effect/rpc'
import type {RpcMessage} from 'effect/rpc'
import {Socket} from 'effect/socket'
import {TestClock} from 'effect/testing'

import {layerAnswerDeadline} from './protocol.ts'

const Frames = Data.taggedEnum<RpcMessage.FromClientEncoded | RpcMessage.FromServerEncoded>()
const Exits = Data.taggedEnum<RpcMessage.ExitEncoded<unknown, unknown>>()

const open = Effect.fnUntraced(function* (
	transmit: Effect.Effect<void, RpcClientError.RpcClientError> = Effect.void,
	complete: Effect.Effect<void> = Effect.void
) {
	const replies = yield* Queue.unbounded<RpcMessage.FromServerEncoded>()
	const sent = yield* Queue.unbounded<RpcMessage.FromClientEncoded>()
	const receiver = yield* Deferred.make<(frame: RpcMessage.FromServerEncoded) => Effect.Effect<void>>()
	const transport = Layer.mock(RpcClient.Protocol, {
		codecFor: () => assert.fail('The deadline layer does not encode frames'),
		run: (_clientId, receive) => Effect.andThen(Deferred.succeed(receiver, receive), Effect.never),
		send: Effect.fnUntraced(function* (_clientId: number, frame: RpcMessage.FromClientEncoded) {
			const isRequest = Predicate.isTagged(frame, 'Request')
			if (isRequest) yield* transmit
			yield* Queue.offer(sent, frame)
			if (isRequest) yield* complete
		}),
		supportsAck: false,
		supportsTransferables: false
	})
	const protocol = Context.get(yield* Layer.build(Layer.provide(layerAnswerDeadline, transport)), RpcClient.Protocol)
	yield* Effect.forkChild(
		protocol.run(0, frame => Effect.asVoid(Queue.offer(replies, frame))),
		{startImmediately: true}
	)
	return {
		replies,
		reply: yield* Deferred.await(receiver),
		send: (frame: RpcMessage.FromClientEncoded) => protocol.send(0, frame),
		sent
	}
})

function request(id: number) {
	return Frames.Request({headers: [], id, payload: undefined, tag: 'items.save'})
}

it.effect(
	'a stalled write expires as uncertain and cannot send when the transport opens later',
	Effect.fnUntraced(function* () {
		const opening = yield* Deferred.make<void>()
		const protocol = yield* open(Deferred.await(opening))
		const writing = yield* pipe(protocol.send(request(1)), Effect.flip, Effect.forkChild({startImmediately: true}))

		yield* TestClock.adjust('1 minute')
		yield* Deferred.succeed(opening, undefined)
		yield* TestClock.adjust('1 second')
		assert.isTrue(Schema.is(Socket.SocketReadError)((yield* Fiber.join(writing)).reason))
		assert.deepStrictEqual(yield* Queue.clear(protocol.sent), [Frames.Interrupt({requestId: 1})])
	})
)

it.effect(
	'a write that reached the wire before its send completed expires as uncertain and is interrupted',
	Effect.fnUntraced(function* () {
		const protocol = yield* open(Effect.void, Effect.never)
		const frame = request(1)
		const writing = yield* pipe(protocol.send(frame), Effect.flip, Effect.forkChild({startImmediately: true}))
		assert.deepStrictEqual(yield* Queue.take(protocol.sent), frame)

		yield* TestClock.adjust('1 minute')
		assert.isTrue(Schema.is(Socket.SocketReadError)((yield* Fiber.join(writing)).reason))
		assert.deepStrictEqual(yield* Queue.clear(protocol.sent), [Frames.Interrupt({requestId: 1})])
	})
)

it.effect(
	'a confirmed socket open failure ends the deadline without an interrupt',
	Effect.fnUntraced(function* () {
		const failure = RpcClientError.RpcClientError.make({
			reason: Socket.SocketOpenError.make({cause: 'The socket did not open', kind: 'Timeout'})
		})
		const protocol = yield* open(Effect.fail(failure))
		assert.strictEqual(yield* Effect.flip(protocol.send(request(1))), failure)

		yield* TestClock.adjust('1 minute')
		assert.deepStrictEqual(yield* Queue.clear(protocol.replies), [])
		assert.deepStrictEqual(yield* Queue.clear(protocol.sent), [])
	})
)

it.effect(
	'a sent write expires as uncertain and sends exactly one interrupt for that write',
	Effect.fnUntraced(function* () {
		const protocol = yield* open()
		const frame = request(1)
		yield* protocol.send(frame)

		yield* TestClock.adjust('59 seconds')
		assert.deepStrictEqual(yield* Queue.clear(protocol.replies), [])
		yield* TestClock.adjust('1 second')

		const expired = yield* Queue.take(protocol.replies)
		if (!Predicate.isTagged(expired, 'ClientProtocolError')) {
			return assert.fail('Expected a first-answer deadline failure')
		}
		assert.deepStrictEqual(expired.requestIds, [1])
		assert.isTrue(Schema.is(Socket.SocketReadError)(expired.error.reason))
		assert.deepStrictEqual(yield* Queue.clear(protocol.sent), [frame, Frames.Interrupt({requestId: 1})])
	})
)

it.effect(
	'a stream chunk, a completed call and a cancellation each clear their own deadline',
	Effect.fnUntraced(function* () {
		const protocol = yield* open()
		const chunk = Frames.Chunk({requestId: 1, values: ['first']})
		const exit = Frames.Exit({exit: Exits.Success({value: 'done'}), requestId: 2})
		const cancel = Frames.Interrupt({requestId: 3})
		const frames = [request(1), request(2), request(3)]
		yield* Effect.forEach(frames, protocol.send, {concurrency: 1, discard: true})
		yield* TestClock.adjust('59 seconds')
		yield* protocol.reply(chunk)
		yield* protocol.reply(exit)
		yield* protocol.send(cancel)

		yield* TestClock.adjust('2 seconds')
		assert.deepStrictEqual(yield* Queue.clear(protocol.replies), [chunk, exit])
		assert.deepStrictEqual(yield* Queue.clear(protocol.sent), [...frames, cancel])
	})
)
