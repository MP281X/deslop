import {assert, it} from '@effect/vitest'

import {Array, Context, Deferred, Duration, Effect, Fiber, Layer, Number, Option, Ref} from 'effect'
import type {Scope} from 'effect'

import {McpClientError, McpSchema} from 'effect/ai'
import {Headers} from 'effect/http'
import {TestClock} from 'effect/testing'

import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {Upstreams} from './server.ts'
import type {Upstream} from './server.ts'

import {FailureReason, UpstreamError, UpstreamExchangeError} from '#connections/contract.ts'
import type {ClientError} from '#connections/failure.ts'

class Handshake extends Context.Service<Handshake, {connect: Effect.Effect<string, never, Scope.Scope>}>()(
	'@deslop/gateway/upstreams/server.test/Handshake'
) {}

const makeBorrower = Effect.fnUntraced(function* (layer: Layer.Layer<Handshake>) {
	const handshake = Context.get(yield* Layer.build(layer), Handshake)
	const pool = yield* Upstreams.makePool(() => handshake.connect)
	return () => Effect.scoped(Effect.map(pool.acquire('https://upstream.example.test/mcp'), result => result.session))
})

it.effect(
	'eight borrowers share a stalled handshake and can retry before slow cleanup',
	Effect.fnUntraced(function* () {
		const started = yield* Deferred.make<void>()
		const closed = yield* Deferred.make<void>()
		const attempts = yield* Ref.make(0)
		const connect = Effect.gen(function* () {
			if ((yield* Ref.updateAndGet(attempts, Number.increment)) > 1) return 'ready'
			yield* Effect.acquireRelease(Deferred.succeed(started, undefined), () =>
				Effect.andThen(Effect.sleep('4 seconds'), Deferred.succeed(closed, undefined))
			)
			return yield* Effect.never
		})
		const acquire = yield* makeBorrower(Layer.mock(Handshake, {connect}))
		const attempt = yield* Effect.forkChild(Effect.timed(Effect.flip(acquire())))
		yield* Deferred.await(started)
		const waiting = yield* Effect.forkChild(
			Effect.all(
				Array.makeBy(7, () => acquire().pipe(Effect.flip, Effect.timed)),
				{concurrency: 7}
			)
		)
		yield* TestClock.adjust('9 seconds')
		assert.isFalse(yield* Deferred.isDone(closed))
		yield* TestClock.adjust('1 second')
		const [elapsed, failure] = yield* Fiber.join(attempt)
		for (const result of yield* Fiber.join(waiting)) {
			assert.strictEqual(result[1]._tag, 'TimeoutError')
			assert.strictEqual(Duration.toMillis(result[0]), 10_000)
		}
		assert.strictEqual(yield* Ref.get(attempts), 1)
		const session = yield* acquire()
		assert.strictEqual(failure._tag, 'TimeoutError')
		assert.strictEqual(Duration.toMillis(elapsed), 10_000)
		assert.strictEqual(session, 'ready')
		yield* TestClock.adjust('4 seconds')
		assert.isTrue(yield* Deferred.isDone(closed))
		assert.strictEqual(yield* Ref.get(attempts), 2)
	}, Effect.scoped)
)

it.effect(
	'a late rejection from a retired session cannot discard its replacement',
	Effect.fnUntraced(function* () {
		const attempts = yield* Ref.make(0)
		const pool = yield* Upstreams.makePool(() => Ref.updateAndGet(attempts, Number.increment))
		const first = yield* pool.acquire('peer')
		yield* pool.forget('peer')
		const fresh = yield* pool.acquire('peer')
		yield* first.discard
		assert.strictEqual(first.session, 1)
		assert.strictEqual(fresh.session, 2)
		assert.strictEqual((yield* pool.acquire('peer')).session, 2)
	}, Effect.scoped)
)

it.effect(
	'cancellation closes the abandoned setup before a new borrower completes a slow handshake',
	Effect.fnUntraced(function* () {
		const started = yield* Deferred.make<void>()
		const closed = yield* Deferred.make<void>()
		const next = yield* Deferred.make<void>()
		const connect = Effect.gen(function* () {
			if (
				yield* Effect.acquireRelease(Deferred.succeed(started, undefined), isFirst => {
					if (isFirst) return Deferred.succeed(closed, undefined)
					return Effect.void
				})
			) {
				return yield* Effect.never
			}
			assert.isTrue(yield* Deferred.isDone(closed))
			yield* Deferred.succeed(next, undefined)
			yield* Effect.sleep('9 seconds')
			return 'ready'
		})
		const acquire = yield* makeBorrower(Layer.mock(Handshake, {connect}))
		const abandoned = yield* Effect.forkChild(acquire())
		yield* Deferred.await(started)
		yield* Fiber.interrupt(abandoned)
		assert.isTrue(yield* Deferred.isDone(closed))
		const waiting = yield* Effect.forkChild(acquire())
		yield* Deferred.await(next)
		yield* TestClock.adjust('9 seconds')
		assert.strictEqual(yield* Fiber.join(waiting), 'ready')
	}, Effect.scoped)
)

const tool = McpSchema.Tool.make({inputSchema: {type: 'object'}, name: 'write'})
const answer = McpSchema.CallToolResult.make({content: [{text: 'done', type: 'text'}]})
function authorize(url: string) {
	return Effect.succeed({headers: Headers.empty, url})
}

function httpError(status: number) {
	return McpClientError.McpClientError.make({reason: McpClientError.HttpError.make({status})})
}

const refused = httpError(401)
const expired = McpClientError.McpClientError.make({reason: McpClientError.ClosedError.make({sessionExpired: true})})
const unavailable = UpstreamError.make({
	cause: AuthError.make({cause: Option.none(), message: 'down', reason: AuthReason.cases.Unavailable.make({})})
})
const unavailableReason = FailureReason.cases.Unavailable.make({})

function standIn(attempt: Effect.Effect<McpSchema.CallToolResult, ClientError>) {
	return {
		callTool: () => attempt,
		expired: (error: unknown) => error === expired,
		instructions: Option.none(),
		listTools: () => Effect.succeed([tool]),
		readResource: () => Effect.die('no page is read'),
		serverInfo: Option.none()
	} satisfies Upstream
}

it.effect(
	'renews only a refused bearer, at most once, and does not replay a possibly committed action',
	Effect.fnUntraced(function* () {
		const calls = yield* Ref.make(0)
		const renewals = yield* Ref.make(0)
		const renew = Option.some(Ref.update(renewals, Number.increment))
		const run = Effect.fnUntraced(function* (failure: McpClientError.McpClientError | UpstreamError) {
			const action = Effect.gen(function* () {
				yield* Ref.update(calls, Number.increment)
				return yield* failure
			})

			return yield* Effect.flip(
				(yield* Upstreams.makeSessions(() => Effect.succeed(standIn(action)))).use(
					authorize('peer'),
					client => client.callTool(tool, {}),
					renew
				)
			)
		})
		assert.deepStrictEqual(
			yield* run(refused),
			UpstreamExchangeError.make({
				expired: false,
				reason: FailureReason.cases.HttpStatus.make({code: 401}),
				unauthorized: true,
				uncertain: false
			})
		)
		assert.strictEqual(yield* Ref.get(renewals), 1)
		assert.strictEqual(yield* Ref.get(calls), 2)
		assert.deepStrictEqual(
			yield* run(unavailable),
			UpstreamExchangeError.make({expired: false, reason: unavailableReason, unauthorized: false, uncertain: true})
		)
		assert.strictEqual(yield* Ref.get(renewals), 1)
		assert.strictEqual(yield* Ref.get(calls), 3)
	}, Effect.scoped)
)

it.effect(
	'reopens a confirmed expired session without renewing and leaves an unrelated peer available',
	Effect.fnUntraced(function* () {
		const sessions = yield* Ref.make(0)
		const calls = yield* Ref.make(0)
		const peers = yield* Upstreams.makeSessions(
			Effect.fnUntraced(function* (url: string) {
				if (url === 'down') return yield* unavailable
				const count = yield* Ref.updateAndGet(sessions, Number.increment)
				return standIn(
					Effect.gen(function* () {
						yield* Ref.update(calls, Number.increment)
						if (count === 1) return yield* expired
						return answer
					})
				)
			})
		)
		assert.deepStrictEqual(
			yield* Effect.flip(peers.use(authorize('down'), client => client.listTools(), Option.none())),
			UpstreamExchangeError.make({expired: false, reason: unavailableReason, unauthorized: false, uncertain: false})
		)
		assert.deepStrictEqual(yield* peers.use(authorize('ready'), client => client.listTools(), Option.none()), [tool])
		assert.deepStrictEqual(
			yield* peers.use(authorize('ready'), client => client.callTool(tool, {}), Option.none()),
			answer
		)
		assert.strictEqual(yield* Ref.get(sessions), 2)
		assert.strictEqual(yield* Ref.get(calls), 2)
	}, Effect.scoped)
)

it.effect(
	'never repeats an action that reached its deadline',
	Effect.fnUntraced(function* () {
		const calls = yield* Ref.make(0)
		const started = yield* Deferred.make<void>()

		const action = yield* Effect.forkChild(
			Effect.flip(
				(yield* Upstreams.makeSessions(() =>
					Effect.succeed(
						standIn(
							Ref.update(calls, Number.increment).pipe(
								Effect.andThen(Deferred.succeed(started, undefined)),
								Effect.andThen(Effect.never)
							)
						)
					)
				)).use(authorize('slow'), client => client.callTool(tool, {}), Option.none())
			)
		)
		yield* Deferred.await(started)
		yield* TestClock.adjust('5 minutes')
		assert.deepStrictEqual(
			yield* Fiber.join(action),
			UpstreamExchangeError.make({
				expired: false,
				reason: FailureReason.cases.Timeout.make({}),
				unauthorized: false,
				uncertain: true
			})
		)
		assert.strictEqual(yield* Ref.get(calls), 1)
	}, Effect.scoped)
)

it.effect(
	'uses the offered revision for a newer peer and negotiates only after a revision refusal',
	Effect.fnUntraced(function* () {
		const revisions = yield* Ref.make<readonly string[]>([])
		function negotiate(status: Option.Option<number>) {
			return Upstreams.negotiate(
				protocol =>
					Effect.gen(function* () {
						yield* Ref.update(revisions, Array.append(protocol.protocolVersion))
						if (Option.isNone(status)) return yield* Effect.succeed(protocol.protocolVersion)
						return yield* httpError(status.value)
					}),
				Effect.gen(function* () {
					yield* Ref.update(revisions, Array.append('legacy'))
					return 'legacy'
				})
			)
		}
		const latest = '2026-07-28'
		assert.strictEqual(yield* negotiate(Option.none()), latest)
		assert.deepStrictEqual(yield* Ref.get(revisions), [latest])
		yield* Ref.set(revisions, [])
		assert.strictEqual(yield* negotiate(Option.some(400)), 'legacy')
		assert.deepStrictEqual(yield* Ref.get(revisions), [latest, '2025-11-25', 'legacy'])
		yield* Ref.set(revisions, [])
		assert.deepStrictEqual(yield* Effect.flip(negotiate(Option.some(401))), httpError(401))
		assert.deepStrictEqual(yield* Ref.get(revisions), [latest])
	})
)
