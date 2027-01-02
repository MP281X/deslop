import {assert, it} from '@effect/vitest'

import {Array, Effect, Fiber, Layer, Logger, MutableRef, Option, Predicate, PubSub, Queue, Stream} from 'effect'

import {TestClock} from 'effect/testing'

import {followGateway, hearing, whileAdmitted} from './changes.ts'

import {Account, AuthError, Caller, ENDED, UserId} from '#shared/auth.ts'

function user(id: number) {
	return Caller.make({
		account: Option.some(Account.make({id: UserId.make(`github:${id}`), name: 'someone', signOut: true})),
		guest: Option.none(),
		kind: 'user',
		owner: false
	})
}
const lena = user(7)
const omar = user(8)
const signIn = Effect.fail(AuthError.make({message: 'Sign in first', reason: 'SignIn'}))
const outage = Effect.fail(AuthError.make({message: 'Gateway is down', reason: 'Unavailable'}))

const openings = Effect.gen(function* () {
	const ended = yield* PubSub.sliding<void>(1)
	return {
		end: PubSub.publish(ended, undefined),
		// Something that stays open for as long as `answer` lets it.
		open: (answer: MutableRef.MutableRef<Effect.Effect<Caller, AuthError>>) => {
			const ask = Effect.suspend(() => MutableRef.get(answer))
			return Effect.forkChild(
				Effect.flip(whileAdmitted(hearing(ended), {again: ask, first: ask}, () => Effect.never)),
				{startImmediately: true}
			)
		}
	}
})

function isOpen(page: Fiber.Fiber<unknown, unknown>) {
	return Predicate.isUndefined(page.pollUnsafe())
}

it.effect(
	'a session that ends closes at once what it has open, and nothing of anyone still let in',
	Effect.fnUntraced(function* () {
		const app = yield* openings
		const answer = MutableRef.make<Effect.Effect<Caller, AuthError>>(Effect.succeed(lena))
		const own = yield* app.open(answer)
		const others = yield* Effect.all(
			[
				app.open(MutableRef.make<Effect.Effect<Caller, AuthError>>(Effect.succeed(lena))),
				app.open(MutableRef.make<Effect.Effect<Caller, AuthError>>(Effect.succeed(omar)))
			],
			{concurrency: 1}
		)
		assert.isTrue(isOpen(own))
		MutableRef.set(answer, signIn)
		yield* app.end
		assert.strictEqual((yield* Fiber.join(own)).reason, 'SignIn')
		// Another session ending later is heard as well.
		yield* app.end
		yield* TestClock.adjust('1 milli')
		assert.isTrue(Array.every(others, isOpen))
	})
)

it.effect(
	'a yes on its way while the session ends is asked again at once',
	Effect.fnUntraced(function* () {
		const app = yield* openings
		const held = yield* Queue.unbounded<Effect.Effect<Caller, AuthError>>()
		const page = yield* app.open(MutableRef.make<Effect.Effect<Caller, AuthError>>(Effect.flatten(Queue.take(held))))
		yield* app.end
		yield* Queue.offerAll(held, [Effect.succeed(lena), signIn])
		assert.strictEqual((yield* Fiber.join(page)).reason, 'SignIn')
	})
)

it.effect(
	'without an answer after a session ended everything closes within seconds, and somebody else is never kept',
	Effect.fnUntraced(function* () {
		const app = yield* openings
		const answer = MutableRef.make<Effect.Effect<Caller, AuthError>>(Effect.succeed(lena))
		const page = yield* app.open(answer)
		// Also when the question of every five minutes is still without an answer.
		MutableRef.set(answer, outage)
		yield* TestClock.adjust('6 minutes')
		yield* app.end
		yield* TestClock.adjust('19 seconds')
		assert.isTrue(isOpen(page))
		yield* TestClock.adjust('1 second')
		assert.isTrue(Option.isSome((yield* Fiber.join(page)).readmit))

		MutableRef.set(answer, Effect.succeed(lena))
		const next = yield* app.open(answer)
		MutableRef.set(answer, Effect.succeed(omar))
		yield* app.end
		assert.isTrue(Option.isSome((yield* Fiber.join(next)).readmit))
	})
)

it.effect(
	'a lost connection opens again a second later however often one was lost, and one that only opens is tried ever less',
	Effect.fnUntraced(function* () {
		const told = MutableRef.make(0)
		const lasting = MutableRef.make(true)
		const opened = MutableRef.make(0)
		const first = Stream.succeed(ENDED)
		const connection = Stream.suspend(() => {
			MutableRef.increment(opened)
			if (!MutableRef.get(lasting)) return first
			return Stream.concat(first, Stream.fromEffect(Effect.delay(Effect.succeed(''), '20 seconds')))
		})
		const tell = Effect.sync(() => MutableRef.increment(told))
		yield* Effect.forkChild(followGateway(tell, connection), {startImmediately: true})
		// Each lasts twenty seconds, and the next one opens a second after.
		yield* TestClock.adjust('209 seconds')
		assert.strictEqual(MutableRef.get(opened), 10)
		MutableRef.set(lasting, false)
		yield* TestClock.adjust('1 minute')
		assert.isBelow(MutableRef.get(opened), 18)
		// A session may have ended before each opening, so each counts as one; a sign of life does not.
		assert.strictEqual(MutableRef.get(told), MutableRef.get(opened))
	})
)

it.effect(
	'a restart of Gateway goes unsaid, and one that stays away or a connection gone dead is warned of',
	Effect.fnUntraced(function* () {
		const warnings = Effect.fnUntraced(function* (connection: Stream.Stream<string>) {
			const warned = MutableRef.make(0)
			const counting = yield* Layer.build(Logger.layer([Logger.make(() => MutableRef.increment(warned))]))
			yield* followGateway(Effect.void, connection).pipe(
				Effect.provideContext(counting),
				Effect.forkChild({startImmediately: true})
			)
			return warned
		})
		const away = yield* warnings(Stream.empty)
		const dead = yield* warnings(Stream.never)
		yield* TestClock.adjust('6 seconds')
		assert.strictEqual(MutableRef.get(away), 0)
		yield* TestClock.adjust('4 seconds')
		assert.strictEqual(MutableRef.get(away), 1)
		assert.strictEqual(MutableRef.get(dead), 0)
		yield* TestClock.adjust('40 seconds')
		assert.strictEqual(MutableRef.get(dead), 1)
	})
)
