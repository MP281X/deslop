import {assert, it} from '@effect/vitest'

import {Array, Effect, Fiber, MutableRef, Option, Predicate, Queue, Stream} from 'effect'

import {Digest} from 'effect/crypto'
import {Base64Url, Hex} from 'effect/encoding'
import {Headers} from 'effect/http'
import {TestClock} from 'effect/testing'

import {hearChanges, makeChanges, whileAdmitted} from './changes.ts'

import {
	AccessChange,
	AuthError,
	AuthReason,
	PersonPrint,
	SESSION_COOKIE,
	SessionId,
	User,
	UserId
} from '#shared/auth.ts'

const lena = User.make({admin: false, id: UserId.make('github:7'), name: 'lena'})
const omar = User.make({admin: false, id: UserId.make('github:8'), name: 'omar'})
const signIn = Effect.fail(AuthError.make({message: 'Sign in first', reason: AuthReason.cases.SignIn.make({})}))
const outage = Effect.fail(AuthError.make({message: 'Gateway is down', reason: AuthReason.cases.Unavailable.make({})}))

// Names each session and person by itself, so a test reads who a change is about.
const digest = Digest.Digest.of({
	digest: Effect.fnUntraced(function* (_algorithm, bytes) {
		return yield* Effect.succeed(bytes)
	}),
	digestHex: Effect.fnUntraced(function* (_algorithm, bytes) {
		return yield* Effect.succeed(Hex.encode(bytes))
	})
})
function personChange(id: string) {
	return AccessChange.make({person: Option.some(PersonPrint.make(Base64Url.encode(id))), sessions: []})
}

function openings() {
	const changes = makeChanges(digest)
	const answer = MutableRef.make<Effect.Effect<User, AuthError>>(Effect.succeed(lena))
	const asked = MutableRef.make(0)
	const shown = MutableRef.make(Array.empty<string>())
	const ask = Effect.suspend(() => {
		MutableRef.increment(asked)
		return MutableRef.get(answer)
	})
	return {
		answer,
		asked,
		changes,
		// Something that stays open for the browser holding `secret`, showing who it was opened for.
		open: (secret: string) =>
			Effect.forkChild(
				Effect.flip(
					whileAdmitted(
						changes,
						Headers.fromInput({cookie: `${SESSION_COOKIE}=${secret}`}),
						{again: ask, first: ask},
						user =>
							Effect.andThen(
								Effect.sync(() => MutableRef.update(shown, Array.append(user.name))),
								Effect.never
							)
					)
				),
				{startImmediately: true}
			),
		shown
	}
}

it.effect(
	'a change ends what the session or person it names has open, asks nothing first and leaves everyone else',
	Effect.fnUntraced(function* () {
		const app = openings()
		const own = yield* app.open('lena-secret')
		MutableRef.set(app.answer, Effect.succeed(omar))
		const other = yield* app.open('omar-secret')
		assert.deepStrictEqual(MutableRef.get(app.shown), ['lena', 'omar'])
		app.changes.heard(
			AccessChange.make({person: Option.none(), sessions: [SessionId.make(Base64Url.encode('lena-secret'))]})
		)
		const ended = yield* Fiber.join(own)
		assert.strictEqual(ended.reason._tag, 'Refused')
		assert.isTrue(Option.isSome(ended.readmit))
		assert.isTrue(Predicate.isUndefined(other.pollUnsafe()))
		app.changes.heard(personChange(omar.id))
		assert.isTrue(Option.isSome((yield* Fiber.join(other)).readmit))
		assert.strictEqual(MutableRef.get(app.asked), 2)
	})
)

it.effect(
	'an answer asked for before a change is asked for again and lets nobody in',
	Effect.fnUntraced(function* () {
		const app = openings()
		const held = yield* Queue.unbounded<Effect.Effect<User, AuthError>>()
		MutableRef.set(app.answer, Effect.flatten(Queue.take(held)))
		const page = yield* app.open('lena-secret')
		// Nobody is named yet, so any change may be about whoever the answer under way names.
		app.changes.heard(personChange(lena.id))
		yield* Queue.offer(held, Effect.succeed(lena))
		yield* Queue.offer(held, signIn)
		assert.strictEqual((yield* Fiber.join(page)).reason._tag, 'SignIn')
		assert.deepStrictEqual(MutableRef.get(app.shown), [])
		assert.strictEqual(MutableRef.get(app.asked), 2)
	})
)

it.effect(
	'a new connection checks at once, and an outage then keeps the limit of the last good answer',
	Effect.fnUntraced(function* () {
		const app = openings()
		const page = yield* app.open('lena-secret')
		yield* TestClock.adjust('4 minutes')
		MutableRef.set(app.answer, outage)
		yield* app.changes.connected
		yield* TestClock.adjust('659 seconds')
		assert.isTrue(Predicate.isUndefined(page.pollUnsafe()))
		yield* TestClock.adjust('1 second')
		assert.strictEqual((yield* Fiber.join(page)).reason._tag, 'Unavailable')

		MutableRef.set(app.answer, Effect.succeed(lena))
		const next = yield* app.open('lena-secret')
		MutableRef.set(app.answer, Effect.succeed(omar))
		yield* app.changes.connected
		assert.isTrue(Option.isSome((yield* Fiber.join(next)).readmit))
	})
)

it.effect(
	'a lost connection opens again a second later however often one was lost, and one that only opens is tried ever less',
	Effect.fnUntraced(function* () {
		const changes = makeChanges(digest)
		const lasting = MutableRef.make(true)
		const opened = MutableRef.make(0)
		const first = Stream.succeed('')
		const connection = Stream.suspend(() => {
			MutableRef.increment(opened)
			if (!MutableRef.get(lasting)) return first
			return Stream.concat(first, Stream.fromEffect(Effect.delay(Effect.succeed(''), '20 seconds')))
		})
		yield* Effect.forkChild(hearChanges(changes, connection), {startImmediately: true})
		// Each lasts twenty seconds, and the next one opens a second after.
		yield* TestClock.adjust('209 seconds')
		assert.strictEqual(MutableRef.get(opened), 10)
		MutableRef.set(lasting, false)
		yield* TestClock.adjust('1 minute')
		assert.isBelow(MutableRef.get(opened), 18)
		// Each opening may have missed a change, so each counts as one.
		assert.strictEqual(yield* changes.count, MutableRef.get(opened))
	})
)
