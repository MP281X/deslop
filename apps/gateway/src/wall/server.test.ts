import {NodeCrypto} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	ConfigProvider,
	DateTime,
	Duration,
	Effect,
	Equivalence,
	Function,
	Layer,
	Logger,
	MutableRef,
	Option,
	Predicate,
	Queue,
	Redacted,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {FetchHttpClient, Headers} from 'effect/http'
import {Reactivity} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {PASTE, TileActionId} from '@deslop/components/wall'
import type {Wall} from '@deslop/components/wall'
import {identifyRequestOf} from '@deslop/runtime/server/callers'
import {Origins, originsOn} from '@deslop/runtime/server/origins'
import {layerMemoryStore} from '@deslop/runtime/server/store'
import {AuthError, IDLE_DAYS, Member, UserId} from '@deslop/runtime/shared/auth'
import {WallError} from '@deslop/runtime/shared/wall'

import {GUEST_TILE, SEE_AS, SEE_NO_MORE, personTile} from './people.ts'
import {GatewayWall} from './server.ts'

import {AiMetering} from '#ai-metering/server.ts'
import {keyTile} from '#ai-proxy/contract.ts'
import {AiProxy} from '#ai-proxy/server.ts'
import {Impersonations} from '#impersonations/server.ts'
import {People} from '#people/server.ts'
import {Sessions} from '#sessions/server.ts'
import {Tailnet} from '#tailnet/server.ts'

const OWNER = UserId.make('github:1')
const ADMIN = Member.make({id: OWNER, kind: 'admin', name: 'owner-login'})
const LENA = Member.make({id: UserId.make('github:7'), kind: 'user', name: 'lena'})

const ended = MutableRef.make(Array.empty<string>())
// What the wall is asked from, of which only the impersonations read more than its session.
const ASKED = identifyRequestOf('gateway', Headers.empty, 'use')
// Whom a press made this device, and each time it was made its owner's again.
const seen = MutableRef.make(Array.empty<string>())
function saw(what: string) {
	return Effect.as(
		Effect.sync(() => MutableRef.update(seen, Array.append(what))),
		undefined
	)
}
const layerSeen = Layer.mock(Impersonations, {
	end: () => saw('ended'),
	endAs: () => Effect.void,
	latest: () => Effect.succeed([]),
	seenAs: () => Effect.succeedNone,
	start: (_admin, person) => saw(Option.getOrElse(person, Function.constant('a guest')))
})

it.layer(
	GatewayWall.layer.pipe(
		Layer.provideMerge(AiProxy.layer),
		Layer.provideMerge(layerMemoryStore),
		Layer.provide(
			Layer.mergeAll(
				NodeCrypto.layer,
				FetchHttpClient.layer,
				Layer.mock(Sessions, {
					remove: (_person, id) =>
						Effect.as(
							Effect.sync(() => MutableRef.update(ended, Array.append(id))),
							undefined
						)
				}),
				Layer.mock(Impersonations, {}),
				Layer.mock(People, {}),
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
				return wall.act(
					ADMIN,
					{action: PASTE, pasted: Option.some(Redacted.make(text)), tile: keyTile('anthropic')},
					ASKED
				)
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
				wall.act(
					ADMIN,
					{action: TileActionId.make(saved.keyId), pasted: Option.none(), tile: keyTile('anthropic')},
					ASKED
				)
			)
			assert.strictEqual((yield* ai.keys(OWNER)).length, 1)

			yield* wall.act(ADMIN, {action: TileActionId.make('sign-out'), pasted: Option.none(), tile: 'a-session'}, ASKED)
			assert.deepStrictEqual(MutableRef.get(ended), ['a-session'])
		})
	)
)

const reads = MutableRef.make(0)

function wallSnapshot(shown: Wall) {
	return {
		browsers: pipe(
			shown.tiles,
			Array.filter(tile => Option.isSome(tile.removal)),
			Array.map(Struct.get('figure'))
		),
		latestHour: pipe(
			shown.tiles,
			Array.findFirst(tile => tile.id === keyTile('anthropic')),
			Option.flatMap(tile => Array.last(tile.hours)),
			Option.flatMap(Struct.get('at')),
			Option.map(DateTime.toEpochMillis)
		)
	}
}

it.layer(
	GatewayWall.layer.pipe(
		Layer.provideMerge(People.layer),
		Layer.provide(layerSeen),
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
)(test => {
	test.effect(
		'an open wall hears an expiry, a sign-in, a use and a sign-out, and no check',
		Effect.fnUntraced(function* () {
			const wall = yield* GatewayWall
			const sessions = yield* Sessions
			const browser = {
				address: Option.none(),
				browser: 'Safari',
				mark: Option.none(),
				name: 'owner-login',
				unclaimed: false,
				userId: OWNER
			}
			// How long ago each browser was used.
			const browsers = yield* Queue.unbounded<readonly string[]>()
			// Opened a minute before the only browser runs out.
			yield* TestClock.setTime(Duration.toMillis(Duration.minutes(1)) - Duration.toMillis(Duration.days(IDLE_DAYS)))
			yield* sessions.create(browser)
			yield* TestClock.setTime(0)
			yield* wall.watch(ADMIN, ASKED).pipe(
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

	test.effect(
		'an idle open wall reads thirty days once a clock hour, and at once when usage or a key changes',
		Effect.fnUntraced(function* () {
			const wall = yield* GatewayWall
			const sessions = yield* Sessions
			const reactivity = yield* Reactivity.Reactivity
			const browser = {
				address: Option.none(),
				browser: 'Safari',
				mark: Option.none(),
				name: 'owner-login',
				unclaimed: false,
				userId: OWNER
			}
			// Opened 37 minutes into the hour: the first idle read waits 23 minutes for the clock-hour boundary.
			yield* TestClock.setTime(Duration.toMillis(Duration.minutes(37)))
			const secret = yield* sessions.create(browser)
			const snapshots = yield* Queue.unbounded<ReturnType<typeof wallSnapshot>>()
			const before = MutableRef.get(reads)
			yield* wall.watch(ADMIN, ASKED).pipe(
				Stream.map(wallSnapshot),
				Stream.runForEach(snapshot => Queue.offer(snapshots, snapshot)),
				Effect.forkScoped
			)
			assert.deepStrictEqual(yield* Queue.take(snapshots), {browsers: ['Now'], latestHour: Option.some(0)})
			assert.strictEqual(MutableRef.get(reads) - before, 1)

			// Browser ages still move every minute, without rereading thirty days of calls.
			yield* TestClock.adjust('2 minutes')
			assert.deepStrictEqual(yield* Queue.take(snapshots), {browsers: ['1'], latestHour: Option.some(0)})
			yield* TestClock.adjust('20 minutes')
			assert.strictEqual(MutableRef.get(reads) - before, 1)

			// Crossing the clock-hour boundary triggers one idle read and advances the hour bars.
			yield* TestClock.adjust('1 minute')
			assert.strictEqual(MutableRef.get(reads) - before, 2)
			const latest = Array.last(yield* Queue.takeAll(snapshots))
			assert.deepStrictEqual(
				Option.flatMap(latest, Struct.get('latestHour')),
				Option.some(Duration.toMillis(Duration.hours(1)))
			)

			// Another full idle hour triggers exactly one more read.
			yield* TestClock.adjust('1 hour')
			assert.strictEqual(MutableRef.get(reads) - before, 3)

			// Usage and key changes read at once.
			yield* TestClock.adjust('2 seconds')
			yield* reactivity.invalidate({aiUsage: [OWNER]})
			yield* TestClock.adjust('2 seconds')
			assert.strictEqual(MutableRef.get(reads) - before, 4)
			yield* reactivity.invalidate({aiKeys: [OWNER]})
			yield* TestClock.adjust('2 seconds')
			assert.strictEqual(MutableRef.get(reads) - before, 5)

			yield* sessions.forget(secret)
		})
	)

	test.effect(
		'only the admin sees who asked and decides, and everyone sees and ends only what is theirs',
		Effect.fnUntraced(function* () {
			const wall = yield* GatewayWall
			const people = yield* People
			const sessions = yield* Sessions
			const asking = UserId.make('github:9')
			yield* people.ask({id: asking, name: 'omar', networks: ['203.0.113.4']})
			yield* sessions.create({
				address: Option.none(),
				browser: 'Safari',
				mark: Option.none(),
				name: 'o',
				unclaimed: false,
				userId: OWNER
			})
			const tilesOf = Effect.fnUntraced(function* (member: Member) {
				const shown = yield* Stream.runHead(wall.watch(member, ASKED))
				return Array.map((yield* Effect.fromOption(shown)).tiles, Struct.get('name'))
			})
			const admins = yield* tilesOf(ADMIN)
			const lenas = yield* tilesOf(LENA)
			assert.isTrue(Array.contains(admins, 'omar'))
			assert.isFalse(Array.contains(lenas, 'omar'))
			// Her own keys to fill in, and no browser of anyone's.
			assert.lengthOf(lenas, 2)
			const press = {action: TileActionId.make('approve'), pasted: Option.none(), tile: personTile(asking)}
			yield* Effect.flip(wall.act(LENA, press, ASKED))
			assert.deepStrictEqual(yield* people.approved([asking]), [])
			yield* wall.act(ADMIN, press, ASKED)
			assert.deepStrictEqual(yield* people.approved([asking]), [asking])
			// What they are in an app and who this device is are the admin's to say as well.
			function pressed(member: Member, action: string, tile: string = personTile(asking)) {
				return wall.act(member, {action: TileActionId.make(action), pasted: Option.none(), tile}, ASKED)
			}
			for (const action of ['stash:admin', SEE_AS.id, SEE_NO_MORE.id]) yield* Effect.flip(pressed(LENA, action))
			assert.deepStrictEqual([yield* people.roleIn('stash', asking), MutableRef.get(seen)], [Option.none(), []])
			for (const action of ['gateway:admin', 'stash:owner', 'made up']) yield* Effect.flip(pressed(ADMIN, action))
			yield* pressed(ADMIN, 'stash:admin')
			assert.deepStrictEqual(yield* people.roleIn('stash', asking), Option.some('admin'))
			yield* pressed(ADMIN, 'stash:nothing')
			assert.deepStrictEqual(yield* people.roleIn('stash', asking), Option.none())
			yield* pressed(ADMIN, SEE_AS.id)
			yield* pressed(ADMIN, SEE_AS.id, GUEST_TILE)
			yield* pressed(ADMIN, SEE_NO_MORE.id, GUEST_TILE)
			assert.deepStrictEqual(MutableRef.get(seen), [asking, 'a guest', 'ended'])
			// A guest is nobody to approve or to give anything.
			yield* Effect.flip(pressed(ADMIN, 'stash:use', GUEST_TILE))
			yield* Effect.flip(pressed(ADMIN, 'approve', GUEST_TILE))
			const [own] = yield* sessions.list(OWNER, Option.none())
			if (Predicate.isUndefined(own)) return assert.fail('Expected the admin’s browser')
			yield* Effect.flip(
				wall.act(LENA, {action: TileActionId.make('sign-out'), pasted: Option.none(), tile: own.session.id}, ASKED)
			)
			assert.lengthOf(yield* sessions.list(OWNER, Option.none()), 1)
			yield* sessions.remove(OWNER, own.session.id)
		})
	)
})

const keyReads = MutableRef.make(0)
const logged = MutableRef.make(0)

it.layer(
	GatewayWall.layer.pipe(
		Layer.provide(
			Layer.mergeAll(
				Layer.mock(AiMetering, {
					hours: () => Effect.fail(AuthError.make({message: 'AI usage storage failed', reason: 'Unavailable'}))
				}),
				Layer.mock(AiProxy, {
					keys: () =>
						Effect.sync(() => {
							MutableRef.increment(keyReads)
							return []
						})
				}),
				Layer.mock(Impersonations, {}),
				Layer.mock(People, {}),
				Layer.mock(Sessions, {}),
				Layer.mock(Tailnet, {}),
				Reactivity.layer
			)
		),
		Layer.merge(Logger.layer([Logger.make(() => MutableRef.increment(logged))]))
	)
)(test =>
	test.effect(
		'still answers keys from one read when usage storage fails, logging the dropped card',
		Effect.fnUntraced(function* () {
			const found = yield* (yield* GatewayWall).keys(OWNER)
			assert.deepStrictEqual(Array.map(found.keys, Struct.pick(['provider', 'state'])), [
				{provider: 'anthropic', state: 'Not set'},
				{provider: 'opencode', state: 'Not set'}
			])
			assert.isTrue(Option.isNone(found.tiles))
			assert.strictEqual(MutableRef.get(keyReads), 1)
			assert.strictEqual(MutableRef.get(logged), 1)
		})
	)
)
