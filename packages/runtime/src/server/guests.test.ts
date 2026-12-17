import {NodeCrypto} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, Effect, Fiber, Option, Ref, Stream, Struct} from 'effect'

import {Headers} from 'effect/http'
import {TestClock} from 'effect/testing'

import {Auth} from './auth.ts'
import {makeGuests} from './guests.ts'

import {AuthError, AuthReason, CLIENT_HEADER, ON_BEHALF_HEADER, SESSION_COOKIE, UserId} from '#shared/auth.ts'
import {Account} from '#shared/schema.ts'

const denied = Effect.fail(AuthError.make({message: 'Sign in', reason: AuthReason.cases.SignIn.make({})}))

it.layer(NodeCrypto.layer)(test => {
	test.effect(
		'one anonymous session per app, reusable across tabs, with no persistent cookie or access to member routes',
		Effect.fnUntraced(function* () {
			const auth = Auth.makeContext(() => denied)
			const guests = yield* Effect.provide(makeGuests('portfolio'), auth)
			const other = yield* Effect.provide(makeGuests('other'), auth)
			const cookie = Option.getOrThrow(Array.head((yield* guests.start({})).cookies.cookies))
			assert.strictEqual(cookie.name, '__Host-deslop-portfolio-guest')
			assert.deepStrictEqual(cookie.options, {httpOnly: true, path: '/', sameSite: 'strict', secure: true})
			const stored = {[cookie.name]: cookie.value}
			assert.strictEqual((yield* guests.start(stored)).cookies.cookies.length, 0)
			assert.strictEqual((yield* other.start(stored)).cookies.cookies.length, 1)
			assert.strictEqual((yield* guests.start({[cookie.name]: 'malformed'})).cookies.cookies.length, 1)
			const headers = Headers.fromInput({cookie: `${cookie.name}=${cookie.value}`})
			const first = Option.getOrThrow(yield* Stream.runHead(guests.watch(headers)))
			const sibling = Option.getOrThrow(yield* Stream.runHead(guests.watch(headers)))
			const different = Option.getOrThrow(yield* Stream.runHead(other.watch(headers)))
			assert.deepStrictEqual(first, sibling)
			assert.isTrue(Option.isNone(first.user))
			assert.notStrictEqual(first.id, different.id)
			assert.notStrictEqual(first.id, cookie.value)
			assert.isTrue(
				yield* Effect.isFailure(
					Effect.provide(
						Auth.use(service => service.user(headers)),
						auth
					)
				)
			)
		})
	)

	test.effect(
		'an open guest stream uses fresh Gateway answers, drops an unverified name and recovers on the same guest',
		Effect.fnUntraced(function* () {
			const member = Account.make({admin: false, id: UserId.make('github:7'), name: 'public', signOut: true})
			const answer = yield* Ref.make<Effect.Effect<Account, AuthError>>(Effect.succeed(member))
			const auth = Auth.makeContext(
				() => denied,
				headers => {
					assert.isUndefined(headers[ON_BEHALF_HEADER])
					return Effect.flatten(Ref.get(answer))
				}
			)
			const captured = yield* (yield* Effect.provide(makeGuests('portfolio'), auth))
				.watch(Headers.fromInput({[ON_BEHALF_HEADER]: 'github:42'}))
				.pipe(Stream.take(4), Stream.runCollect, Effect.forkScoped)
			yield* TestClock.adjust('1 second')
			yield* Ref.set(answer, Effect.never)
			yield* TestClock.adjust('302 seconds')
			yield* Ref.set(answer, Effect.succeed(member))
			yield* TestClock.adjust('5 minutes')
			yield* Ref.set(answer, denied)
			yield* TestClock.adjust('5 minutes')
			const snapshots = yield* Fiber.join(captured)
			assert.deepStrictEqual(Array.map(snapshots, Struct.get('authAvailable')), [true, false, true, true])
			assert.strictEqual(Array.length(Array.dedupe(Array.map(snapshots, Struct.get('id')))), 1)
			assert.deepStrictEqual(
				Array.map(snapshots, guest => Option.map(guest.user, Struct.get('name'))),
				[Option.some('public'), Option.none(), Option.some('public'), Option.none()]
			)
		})
	)

	test.effect(
		'rechecks matching tabs together without sharing identity across credentials or addresses',
		Effect.fnUntraced(function* () {
			const answer = yield* Ref.make<Effect.Effect<Account, AuthError>>(
				Effect.succeed(Account.make({admin: false, id: UserId.make('github:7'), name: 'public', signOut: true}))
			)
			const auth = Auth.makeContext(
				() => denied,
				() => Effect.flatten(Ref.get(answer))
			)
			const guests = yield* Effect.provide(makeGuests('portfolio'), auth)
			const cookie = Option.getOrThrow(Array.head((yield* guests.start({})).cookies.cookies))
			function watch(token: string, address: string) {
				return guests.watch(
					Headers.fromInput({
						[CLIENT_HEADER]: address,
						cookie: `${cookie.name}=${cookie.value}; ${SESSION_COOKIE}=${token}`
					})
				)
			}
			const first = yield* watch('one', 'a').pipe(Stream.take(2), Stream.runCollect, Effect.forkScoped)
			yield* TestClock.adjust('1 minute')
			yield* Ref.set(answer, denied)
			yield* Stream.runHead(watch('two', 'a'))
			yield* Stream.runHead(watch('one', 'b'))
			yield* TestClock.adjust('1 second')
			assert.isUndefined(first.pollUnsafe())
			const sibling = Option.getOrThrow(yield* Stream.runHead(watch('one', 'a')))
			assert.isTrue(Option.isNone(sibling.user))
			const snapshots = yield* Fiber.join(first)
			assert.deepStrictEqual(
				Array.map(snapshots, session => Option.isSome(session.user)),
				[true, false]
			)
		})
	)
})
