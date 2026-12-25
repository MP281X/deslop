import {NodeCrypto} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	ConfigProvider,
	Duration,
	Effect,
	Equivalence,
	Layer,
	MutableRef,
	Option,
	Predicate,
	Queue,
	Redacted,
	Stream,
	String,
	Struct
} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {TestClock} from 'effect/testing'

import {PASTE, TileActionId} from '@deslop/components/wall'
import {Origins, originsOn} from '@deslop/runtime/server/origins'
import {layerMemoryStore} from '@deslop/runtime/server/store'
import {IDLE_DAYS, UserId} from '@deslop/runtime/shared/auth'
import {WallError} from '@deslop/runtime/shared/wall'

import {GatewayWall} from './server.ts'

import {AiMetering} from '#ai-metering/server.ts'
import {keyTile} from '#ai-proxy/contract.ts'
import {AiProxy} from '#ai-proxy/server.ts'
import {Sessions} from '#sessions/server.ts'
import {Tailnet} from '#tailnet/server.ts'

const OWNER = UserId.make('github:1')

const ended = MutableRef.make(Array.empty<string>())

it.layer(
	GatewayWall.layer.pipe(
		Layer.provideMerge(AiProxy.layer),
		Layer.provideMerge(layerMemoryStore),
		Layer.provide(
			Layer.mergeAll(
				NodeCrypto.layer,
				FetchHttpClient.layer,
				Layer.mock(Sessions, {
					remove: id =>
						Effect.as(
							Effect.sync(() => MutableRef.update(ended, Array.append(id))),
							undefined
						)
				}),
				Layer.mock(Tailnet, {})
			)
		)
	)
)(test =>
	test.effect(
		'a paste saves only a key of that provider and never says what was pasted',
		Effect.fnUntraced(function* () {
			const wall = yield* GatewayWall
			const ai = yield* AiProxy
			function paste(text: string) {
				return wall.act(OWNER, {action: PASTE, pasted: Option.some(Redacted.make(text)), tile: keyTile('anthropic')})
			}
			for (const wrong of ['my private note', 'sk-openai-0000000000', '']) {
				const error = yield* Effect.flip(paste(wrong))
				assert.instanceOf(error, WallError)
				assert.isTrue(String.isEmpty(wrong) || !String.includes(error.message, wrong))
			}
			assert.deepStrictEqual(yield* ai.keys(OWNER), [])

			yield* paste('  sk-ant-first-000000001111\n')
			const [saved] = yield* ai.keys(OWNER)
			if (Predicate.isUndefined(saved)) return assert.fail('Expected the pasted key')
			assert.strictEqual(saved.last4, '1111')
			const again = yield* Effect.flip(paste('sk-ant-first-000000001111'))
			assert.isFalse(String.includes(again.message, '1111'))

			// A delete names the key, so one saved since stays.
			yield* paste('sk-ant-second-00000002222')
			yield* Effect.flip(
				wall.act(OWNER, {action: TileActionId.make(saved.keyId), pasted: Option.none(), tile: keyTile('anthropic')})
			)
			assert.strictEqual((yield* ai.keys(OWNER)).length, 1)

			yield* wall.act(OWNER, {action: TileActionId.make('sign-out'), pasted: Option.none(), tile: 'a-session'})
			assert.deepStrictEqual(MutableRef.get(ended), ['a-session'])
		})
	)
)

const reads = MutableRef.make(0)

it.layer(
	GatewayWall.layer.pipe(
		Layer.provideMerge(Sessions.layer),
		Layer.provideMerge(layerMemoryStore),
		Layer.provide(
			Layer.mergeAll(
				NodeCrypto.layer,
				ConfigProvider.layer(ConfigProvider.fromUnknown({GITHUB_ADMINS: '1'})),
				Layer.mock(AiMetering, {
					hours: () =>
						Effect.sync(() => {
							MutableRef.increment(reads)
							return []
						})
				}),
				Layer.mock(AiProxy, {keys: () => Effect.succeed([])}),
				Layer.mock(Tailnet, {}),
				Layer.succeed(Origins, originsOn('example.test', 'gateway'))
			)
		)
	)
)(test =>
	test.effect(
		'an open wall hears an expiry, a sign-in, a use and a sign-out, and no check',
		Effect.fnUntraced(function* () {
			const wall = yield* GatewayWall
			const sessions = yield* Sessions
			const browser = {address: Option.none(), browser: 'Safari', name: 'owner-login', unclaimed: false}
			// How long ago each browser was used.
			const browsers = yield* Queue.unbounded<readonly string[]>()
			// Opened a minute before the only browser runs out.
			yield* TestClock.setTime(Duration.toMillis(Duration.minutes(1)) - Duration.toMillis(Duration.days(IDLE_DAYS)))
			yield* sessions.create(browser)
			yield* TestClock.setTime(0)
			yield* wall.watch(OWNER, Option.none()).pipe(
				Stream.map(Struct.get('tiles')),
				Stream.map(Array.filter(tile => Option.isSome(tile.removal))),
				Stream.map(Array.map(Struct.get('figure'))),
				Stream.changesWith(Array.makeEquivalence(Equivalence.String)),
				Stream.runForEach(used => Queue.offer(browsers, used)),
				Effect.forkScoped
			)
			assert.deepStrictEqual(yield* Queue.take(browsers), ['29'])
			yield* TestClock.adjust('1 minute')
			assert.deepStrictEqual(yield* Queue.take(browsers), [])
			yield* TestClock.adjust('2 seconds')
			const secret = yield* sessions.create(browser)
			assert.deepStrictEqual(yield* Queue.take(browsers), ['Now'])
			yield* TestClock.adjust('2 minutes')
			assert.deepStrictEqual(yield* Queue.take(browsers), ['1'])
			yield* TestClock.adjust('2 seconds')

			// Neither reads the thirty days of calls again: a check shows nothing new, and a use only when the browser was last used.
			const before = MutableRef.get(reads)
			yield* sessions.current(secret, 'verify')
			yield* TestClock.adjust('2 seconds')
			assert.strictEqual(yield* Queue.size(browsers), 0)
			yield* sessions.current(secret, 'use')
			assert.deepStrictEqual(yield* Queue.take(browsers), ['Now'])
			yield* TestClock.adjust('2 seconds')
			assert.strictEqual(MutableRef.get(reads), before)

			yield* sessions.forget(secret)
			assert.deepStrictEqual(yield* Queue.take(browsers), [])
		})
	)
)
