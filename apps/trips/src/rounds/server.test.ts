import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	DateTime,
	Deferred,
	Duration,
	Effect,
	FileSystem,
	Layer,
	MutableRef,
	Option,
	Order,
	Predicate,
	Queue,
	Redacted,
	Schema,
	Stream,
	String,
	Struct
} from 'effect'

import {TestClock} from 'effect/testing'

import {Apns} from '@deslop/runtime/server/apns'
import {NotificationDevices, Registered} from '@deslop/runtime/server/notifications'
import {Origins} from '@deslop/runtime/server/origins'
import {layerDataStore} from '@deslop/runtime/server/store'
import {ApnsAnswer, ApnsError, ApnsToken} from '@deslop/runtime/shared/apns'
import {SessionId} from '@deslop/runtime/shared/auth'

import {Rounds} from './server.ts'

import {ActivityPropsJson} from '#activities/contract.ts'
import type {RunningActivities} from '#activities/contract.ts'
import {Activities} from '#activities/server.ts'
import {RideId, Ride, RideTracking, Place, Reservation} from '#rides/contract.ts'
import {Rides} from '#rides/server.ts'

const ID = RideId.make('1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d')
const OTHER = RideId.make('2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e')
function starter(bundle: string, token: string) {
	return Registered.make({
		receipts: [],
		session: Option.none(),
		starts: Option.some(bundle),
		token: Redacted.make(ApnsToken.make(String.repeat(token, 64)))
	})
}
const STARTER = starter('xyz.mp281x.trips', 'a')
const DEV_STARTER = starter('xyz.mp281x.trips.dev', 'b')
const ANSWER = {channel: Option.none(), reason: Option.none(), status: 503}

// A ride two hours out, inside the three hours its Live Activity shows.
function rideAt(now: DateTime.Utc, id: RideId, seat: Option.Option<string>) {
	return Ride.make({
		airline: 'British Airways',
		airlineCode: 'BA',
		arrives: DateTime.addDuration(now, Duration.hours(3)),
		boardingAt: Option.none(),
		departs: DateTime.addDuration(now, Duration.hours(2)),
		from: Schema.decodeSync(Place)({code: 'FCO', name: 'Fiumicino', timeZone: 'Europe/Rome'}),
		id,
		live: Option.none(),
		mode: 'flight',
		number: '553',
		reservation: Reservation.make({boardingPass: false, seat, status: 'confirmed'}),
		to: Schema.decodeSync(Place)({code: 'LHR', name: 'Heathrow', timeZone: 'Europe/London'})
	})
}
const booked = Effect.map(DateTime.now, now => [rideAt(now, ID, Option.none())])
// The same ride with its gate posted just now.
const gated = Effect.map(DateTime.now, now => [
	Ride.make({
		...Struct.pick(rideAt(now, ID, Option.some('12B')), Struct.keys(Ride.fields)),
		live: Option.some(
			Schema.decodeSync(RideTracking)({
				checkedAt: DateTime.toEpochMillis(now),
				departureGate: 'B12',
				state: 'scheduled'
			})
		)
	})
])
function delayedBy(minutes: number) {
	return Effect.map(DateTime.now, now => [
		Ride.make({
			...Struct.pick(rideAt(now, ID, Option.none()), Struct.keys(Ride.fields)),
			live: Option.some(
				Schema.decodeSync(RideTracking)({
					checkedAt: DateTime.toEpochMillis(now),
					departureEstimated: DateTime.toEpochMillis(DateTime.addDuration(now, Duration.minutes(minutes))),
					state: 'scheduled'
				})
			)
		})
	])
}
const delayed = delayedBy(150)

type StartOutcome = typeof StartOutcome.Type
export const StartOutcome = Schema.Literals(['fails', 'hangs'])

// Apple names a new channel for each start and accepts none; the start of `how` errors, or never answers, instead. Each channel delete is queued for the test to read, waits for `gate`, and is done only for the channels in `deleted`, retried for the rest.
const apple = Effect.fnUntraced(function* (
	deleted: readonly string[],
	gate: Deferred.Deferred<void>,
	how: Option.Option<StartOutcome>
) {
	const asked = yield* Queue.unbounded<string>()
	const created = MutableRef.make(0)
	const sent = yield* Deferred.make<void>()

	return {
		asked,
		created,
		layer: Layer.mock(Apns, {
			createChannel: () => Effect.sync(() => `c${MutableRef.incrementAndGet(created)}`),
			deleteChannel: Effect.fnUntraced(function* (_bundle: string, channel: string) {
				yield* Queue.offer(asked, channel)
				yield* Deferred.await(gate)
				if (Array.contains(deleted, channel)) return ApnsAnswer.cases.Accepted.make({...ANSWER, status: 200})
				return ApnsAnswer.cases.Retry.make(ANSWER)
			}),
			enabled: true,
			startActivity: () =>
				Effect.suspend(() => {
					if (Option.contains(how, 'fails')) {
						return ApnsError.make({message: 'APNs did not answer.'})
					}
					if (Option.contains(how, 'hangs')) return Effect.andThen(Deferred.succeed(sent, undefined), Effect.never)
					return Effect.succeed(ApnsAnswer.cases.Retry.make(ANSWER))
				}),
			startHeld: () => Effect.succeedNone
		}),
		sent
	}
})

// Apple accepts every start and end and keeps every channel its delete is asked for; `update` is what it answers an update, and `updated` is done once it has.
const running = Effect.fnUntraced(function* (update: ApnsAnswer) {
	const asked = yield* Queue.unbounded<string>()
	const created = MutableRef.make(0)
	const updated = yield* Deferred.make<void>()
	const attempts = MutableRef.make(0)
	const ends = MutableRef.make(0)
	const answer = MutableRef.make(update)

	return {
		answer,
		asked,
		attempts,
		created,
		ends,
		layer: Layer.mock(Apns, {
			broadcast: (_bundle, _channel, aps) => {
				if (aps.event !== 'update') {
					return Effect.sync(() => {
						MutableRef.incrementAndGet(ends)
						return ApnsAnswer.cases.Accepted.make({...ANSWER, status: 200})
					})
				}
				return Effect.gen(function* () {
					MutableRef.incrementAndGet(attempts)
					yield* Deferred.succeed(updated, undefined)
					return MutableRef.get(answer)
				})
			},
			createChannel: () => Effect.sync(() => `c${MutableRef.incrementAndGet(created)}`),
			deleteChannel: Effect.fnUntraced(function* (_bundle: string, channel: string) {
				yield* Queue.offer(asked, channel)
				return ApnsAnswer.cases.Retry.make(ANSWER)
			}),
			enabled: true,
			startActivity: () => Effect.succeed(ApnsAnswer.cases.Accepted.make({...ANSWER, status: 200})),
			startHeld: () => Effect.succeedNone
		}),
		updated
	}
})

export class Titled extends Schema.Class<Titled, {readonly brand: unique symbol}>('trips/Titled')({
	title: Schema.String
}) {}

// A direct push, which titles an alert; a background push has none.
class Pushed extends Schema.Class<Pushed, {readonly brand: unique symbol}>('trips/Pushed')({
	aps: Schema.Struct({alert: Titled})
}) {}

// Keep the Activity update titles and every direct push separate so a duplicate delivery is visible.
const telling = Effect.sync(() => {
	const told = MutableRef.make(Array.empty<string>())
	const sent = MutableRef.make(Array.empty<readonly [string, string]>())
	const started = MutableRef.make(Array.empty<string>())
	const created = MutableRef.make(0)
	const ends = MutableRef.make(0)
	const accepted = ApnsAnswer.cases.Accepted.make({...ANSWER, status: 200})

	return {
		created,
		ends,
		layer: Layer.mock(Apns, {
			broadcast: (_bundle, _channel, aps) =>
				Effect.sync(() => {
					if (aps.event === 'end') MutableRef.incrementAndGet(ends)
					Option.map(Schema.decodeUnknownOption(Titled)(aps['alert']), alert =>
						MutableRef.update(told, Array.append(alert.title))
					)
					return accepted
				}),
			createChannel: () => Effect.sync(() => `c${MutableRef.incrementAndGet(created)}`),
			deleteChannel: () => Effect.succeed(accepted),
			enabled: true,
			sendToDevice: (target, _type, body) =>
				Effect.sync(() => {
					Option.map(Schema.decodeUnknownOption(Pushed)(body), pushed =>
						MutableRef.update(sent, Array.append([Redacted.value(target.token), pushed.aps.alert.title] as const))
					)
					return accepted
				}),
			startActivity: (_target, _leg, _channel, body) =>
				Effect.sync(() => {
					Option.map(Schema.decodeUnknownOption(Titled)(body.aps.alert), alert =>
						MutableRef.update(started, Array.append(alert.title))
					)
					return accepted
				}),
			startHeld: () => Effect.succeedNone
		}),
		sent,
		started,
		told
	}
})

// Two apps on one phone. Apple takes the updates of the first and never those of the second; `told` is each end and delete it took, and until `settle` it asks for those again.
const twoApps = Effect.sync(() => {
	const told = MutableRef.make(Array.empty<string>())
	const created = MutableRef.make(0)
	const accepted = ApnsAnswer.cases.Accepted.make({...ANSWER, status: 200})
	const settled = MutableRef.make(false)
	function closing(what: string) {
		return Effect.sync(() => {
			if (!MutableRef.get(settled)) return ApnsAnswer.cases.Retry.make(ANSWER)
			MutableRef.update(told, Array.append(what))
			return accepted
		})
	}

	return {
		layer: Layer.mock(Apns, {
			broadcast: (bundle, channel, aps) => {
				if (aps.event === 'end') return closing(`end ${channel}`)
				if (bundle === 'xyz.mp281x.trips') return Effect.succeed(accepted)
				return Effect.succeed(ApnsAnswer.cases.TooLarge.make({...ANSWER, status: 413}))
			},
			createChannel: () => Effect.sync(() => `c${MutableRef.incrementAndGet(created)}`),
			deleteChannel: (_bundle, channel) => closing(`delete ${channel}`),
			enabled: true,
			startActivity: () => Effect.succeed(accepted),
			startHeld: () => Effect.succeedNone
		}),
		// Apple takes them from now on, and the worker asks again.
		settle: Effect.andThen(
			Effect.sync(() => MutableRef.set(settled, true)),
			TestClock.adjust('2 minutes')
		),
		told
	}
})

const open = Effect.tap(Deferred.make<void>(), gate => Deferred.succeed(gate, undefined))

function everyone(devices: readonly Registered[]) {
	return Effect.succeed({gone: Array.empty<Registered>(), kept: [...devices]})
}
function nobody(devices: readonly Registered[]) {
	return Effect.succeed({gone: [...devices], kept: Array.empty<Registered>()})
}

// One run of the server on the folder, stopped when `body` ends; its first round has read the rides before `body` acts, and a registration in `body` runs its own round after it.
const serve = Effect.fnUntraced(function* <A, E>(
	folder: string,
	apns: Layer.Layer<Apns>,
	list: Rides['Service']['list'],
	body: Effect.Effect<A, E, Activities | NotificationDevices | Rounds>,
	// Gateway's word on which phones are still signed in.
	signedIn: (
		devices: readonly Registered[],
		store: NotificationDevices['Service']
	) => ReturnType<NotificationDevices['Service']['signedIn']> = everyone
) {
	yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-23T11:00:00Z')))
	const listed = yield* Deferred.make<void>()
	const snapshot = yield* list
	const context = yield* Layer.build(
		Rounds.layer.pipe(
			Layer.provideMerge(Activities.layer),
			Layer.provideMerge(
				Layer.provide(
					Layer.effect(
						NotificationDevices,
						NotificationDevices.useSync(store => ({...store, signedIn: devices => signedIn(devices, store)}))
					),
					NotificationDevices.layer
				)
			),
			Layer.provide(apns),
			Layer.provide(
				Layer.mock(Rides, {changed: Stream.never, list: Effect.as(Deferred.succeed(listed, undefined), snapshot)})
			),
			Layer.provide(layerDataStore(folder))
		)
	)
	yield* Deferred.await(listed)
	return yield* Effect.provideContext(body, context)
}, Effect.scoped)

// The phone registers, and the round that follows starts the ride's Live Activity on it.
const register = Effect.fnUntraced(function* (device: Registered) {
	const devices = yield* NotificationDevices
	const rounds = yield* Rounds
	yield* devices.register(device)
	return yield* Effect.ignore(rounds.tick, {log: 'Warn', message: 'The push round failed'})
})
const registered = register(STARTER)
const bothRegistered = Effect.andThen(registered, register(DEV_STARTER))

// A pinned airport clock and real files, so a restart reopens the database the last run wrote.
// Where the one running activity goes, leg by leg.
function goes(activities: RunningActivities) {
	return Effect.map(Schema.decodeUnknownEffect(ActivityPropsJson)(activities[0]?.props), props =>
		Array.map(props.legs, Struct.get('to'))
	)
}

it.layer(
	Layer.merge(
		NodeServices.layer,
		Layer.succeed(Origins, Origins.of({app: new URL('https://trips.example.test'), domain: Option.none()}))
	)
)(test => {
	test.effect(
		'a channel Apple kept for a start it did not accept is deleted after every restart until Apple answers',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			yield* serve(folder, (yield* apple([], yield* open, Option.none())).layer, booked, registered)
			// The ride left while the server was down; the channel Apple kept for it did not.
			const throttled = yield* apple([], yield* open, Option.none())
			assert.strictEqual(yield* serve(folder, throttled.layer, Effect.succeed([]), Queue.take(throttled.asked)), 'c1')
			const answered = yield* apple(['c1'], yield* open, Option.none())
			assert.strictEqual(yield* serve(folder, answered.layer, Effect.succeed([]), Queue.take(answered.asked)), 'c1')
		})
	)

	test.effect(
		'a channel of a start that failed after Apple created it is deleted after a restart',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			yield* serve(
				folder,
				(yield* apple([], yield* open, Option.some<StartOutcome>('fails'))).layer,
				booked,
				registered
			)
			const answered = yield* apple(['c1'], yield* open, Option.none())
			assert.strictEqual(yield* serve(folder, answered.layer, Effect.succeed([]), Queue.take(answered.asked)), 'c1')
		})
	)

	test.effect(
		'a channel whose start Trips stopped before Apple answered is deleted after a restart',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const hanging = yield* apple([], yield* open, Option.some<StartOutcome>('hangs'))
			yield* serve(
				folder,
				hanging.layer,
				booked,
				Effect.gen(function* () {
					yield* Effect.forkChild(register(STARTER))
					yield* Deferred.await(hanging.sent)
				})
			)
			const answered = yield* apple(['c1'], yield* open, Option.none())
			assert.strictEqual(yield* serve(folder, answered.layer, Effect.succeed([]), Queue.take(answered.asked)), 'c1')
		})
	)

	test.effect(
		'no channel is made for an app while one that never started is still owed its delete',
		Effect.fnUntraced(function* () {
			const throttled = yield* apple([], yield* open, Option.none())
			yield* serve(
				yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(),
				throttled.layer,
				booked,
				Effect.andThen(
					registered,
					Effect.forEach(Array.range(1, 3), () => registered, {concurrency: 1, discard: true})
				)
			)
			assert.strictEqual(MutableRef.get(throttled.created), 1)
		})
	)

	test.effect(
		'retirements written while the worker is busy are all claimed by its next pass',
		Effect.fnUntraced(function* () {
			const gate = yield* Deferred.make<void>()
			const throttled = yield* apple([], gate, Option.none())
			yield* serve(
				yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(),
				throttled.layer,
				booked,
				Effect.gen(function* () {
					yield* registered
					assert.strictEqual(yield* Queue.take(throttled.asked), 'c1')
					// Another app has its own channel, which the first one's wait does not hold.
					yield* register(DEV_STARTER)
					yield* Deferred.succeed(gate, undefined)
					assert.strictEqual(yield* Queue.take(throttled.asked), 'c2')
				})
			)
		})
	)

	test.effect(
		'a channel Apple kept after its ended activity does not hold the start of another ride',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const kept = yield* running(ApnsAnswer.cases.Accepted.make({...ANSWER, status: 200}))
			yield* serve(folder, kept.layer, booked, registered)
			// The ride left while the server was down, and the end Apple took left its channel to delete.
			assert.strictEqual(yield* serve(folder, kept.layer, Effect.succeed([]), Queue.take(kept.asked)), 'c1')
			yield* serve(
				folder,
				kept.layer,
				Effect.map(DateTime.now, now => [rideAt(now, OTHER, Option.none())]),
				registered
			)
			assert.strictEqual(MutableRef.get(kept.created), 2)
			// The first one back starts afresh: its ended activity went with it.
			yield* serve(folder, kept.layer, booked, registered)
			assert.strictEqual(MutableRef.get(kept.created), 3)
		})
	)

	test.effect(
		'a connection refreshes the same activity, moves it on to the next leg and ends after the final arrival',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const standIn = yield* running(ApnsAnswer.cases.Accepted.make({...ANSWER, status: 200}))
			const journey = Effect.map(DateTime.now, now => {
				const first = rideAt(now, ID, Option.none())
				return [
					Ride.make({
						...Struct.pick(first, Struct.keys(Ride.fields)),
						arrives: DateTime.addDuration(now, Duration.minutes(1)),
						departs: DateTime.subtractDuration(now, Duration.minutes(45))
					}),
					Ride.make({
						...Struct.pick(first, Struct.keys(Ride.fields)),
						arrives: DateTime.addDuration(now, Duration.minutes(50)),
						departs: DateTime.addDuration(now, Duration.minutes(20)),
						from: first.to,
						id: OTHER,
						number: '791',
						to: Schema.decodeSync(Place)({code: 'DUB', name: 'Dublin', timeZone: 'Europe/Dublin'})
					})
				]
			})
			yield* serve(
				folder,
				standIn.layer,
				journey,
				Effect.gen(function* () {
					const activities = yield* Activities
					const rounds = yield* Rounds
					yield* registered
					const runningHere = activities.running({bundle: 'xyz.mp281x.trips'})
					const original = yield* runningHere
					assert.deepStrictEqual(yield* goes(original), ['Heathrow', 'Dublin'])
					yield* TestClock.adjust('1 minute')
					yield* rounds.tick
					const connected = yield* runningHere
					assert.strictEqual(connected[0]?.channel, original[0]?.channel)
					assert.deepStrictEqual(yield* goes(connected), ['Dublin'])
					assert.strictEqual(MutableRef.get(standIn.created), 1)
					const attempts = MutableRef.get(standIn.attempts)
					yield* rounds.tick
					assert.strictEqual(MutableRef.get(standIn.attempts), attempts)
					yield* TestClock.adjust('64 minutes')
					yield* rounds.tick
					assert.deepStrictEqual(yield* runningHere, [])
					assert.strictEqual(yield* Queue.take(standIn.asked), 'c1')
				})
			)
		})
	)

	test.effect(
		'a gate change rides the Live Activity once, however often its phone renews its token',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const standIn = yield* telling
			yield* serve(folder, standIn.layer, booked, registered)
			yield* serve(folder, standIn.layer, gated, registered)
			yield* serve(folder, standIn.layer, gated, register(starter('xyz.mp281x.trips', 'c')))
			assert.deepStrictEqual([MutableRef.get(standIn.told), MutableRef.get(standIn.sent)], [['BA 553 · Gate B12'], []])
		})
	)

	test.effect(
		'a phone that signs out loses its Live Activity with no last push, and is told nothing twice once it signs in again',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const standIn = yield* telling
			const out = MutableRef.make(false)
			yield* serve(folder, standIn.layer, booked, registered)
			yield* serve(
				folder,
				standIn.layer,
				gated,
				Effect.gen(function* () {
					const activities = yield* Activities
					yield* registered
					MutableRef.set(out, true)
					yield* (yield* Rounds).tick
					assert.deepStrictEqual(yield* activities.list, [])
					MutableRef.set(out, false)
					yield* registered
					assert.strictEqual((yield* activities.list).length, 1)
				}),
				devices => (MutableRef.get(out) ? nobody(devices) : everyone(devices))
			)
			assert.deepStrictEqual(MutableRef.get(standIn.started), ['BA 553', 'BA 553'])
			assert.deepStrictEqual(MutableRef.get(standIn.told), ['BA 553 · Gate B12'])
			assert.strictEqual(MutableRef.get(standIn.ends), 0)
		})
	)

	test.effect(
		'a phone that signs out while Apple makes its channel, or before its activity’s end goes, is sent neither',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const starting = yield* telling
			yield* serve(folder, starting.layer, gated, registered, devices =>
				MutableRef.get(starting.created) > 0 ? nobody(devices) : everyone(devices)
			)
			assert.strictEqual(MutableRef.get(starting.created), 1)
			assert.deepStrictEqual(MutableRef.get(starting.started), [])
			const ending = yield* telling
			const out = MutableRef.make(false)
			yield* serve(
				folder,
				ending.layer,
				booked,
				Effect.gen(function* () {
					const activities = yield* Activities
					yield* registered
					MutableRef.set(out, true)
					const now = yield* DateTime.now
					const [activity] = yield* activities.list
					if (Predicate.isUndefined(activity)) return assert.fail('Expected an activity')
					yield* activities.finish(activity, now)
					yield* TestClock.adjust('1 minute')
				}),
				devices => (MutableRef.get(out) ? nobody(devices) : everyone(devices))
			)
			assert.strictEqual(MutableRef.get(ending.ends), 0)
		})
	)

	test.effect(
		'a phone whose token turns while Gateway answers that its session ended is signed out all the same',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const standIn = yield* telling
			yield* serve(folder, standIn.layer, booked, registered)
			yield* serve(
				folder,
				standIn.layer,
				gated,
				Effect.gen(function* () {
					yield* (yield* Rounds).tick
					assert.deepStrictEqual(yield* (yield* Activities).list, [])
				}),
				(devices, store) =>
					store
						.register(starter('xyz.mp281x.trips', 'c'))
						.pipe(Effect.ignore({log: 'Warn', message: 'The phone did not register'}), Effect.andThen(nobody(devices)))
			)
			assert.deepStrictEqual(MutableRef.get(standIn.told), [])
			assert.deepStrictEqual([MutableRef.get(standIn.started), MutableRef.get(standIn.ends)], [['BA 553'], 0])
		})
	)

	test.effect(
		'a phone that signs in again while Gateway answers about its old session keeps its Live Activity',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const standIn = yield* telling
			const renewed = Registered.make(Struct.assign(STARTER, {session: Option.some(SessionId.make('renewed'))}))
			const again = MutableRef.make(false)
			yield* serve(
				folder,
				standIn.layer,
				booked,
				Effect.gen(function* () {
					yield* registered
					MutableRef.set(again, true)
					yield* (yield* Rounds).tick
					assert.strictEqual((yield* (yield* Activities).list).length, 1)
				}),
				(devices, store) => {
					if (!MutableRef.getAndSet(again, false)) return everyone(devices)
					return store
						.register(renewed)
						.pipe(Effect.ignore({log: 'Warn', message: 'The phone did not register'}), Effect.andThen(nobody(devices)))
				}
			)
			assert.deepStrictEqual(MutableRef.get(standIn.started), ['BA 553'])
		})
	)

	test.effect(
		'a refused Activity update leaves the last accepted projection intact and only retries after the cooldown',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const accepted = ApnsAnswer.cases.Accepted.make({...ANSWER, status: 200})
			const standIn = yield* running(ApnsAnswer.cases.Refused.make({...ANSWER, status: 403}))
			const original = yield* serve(
				folder,
				standIn.layer,
				booked,
				Effect.andThen(
					registered,
					Activities.use(activities => activities.list)
				)
			)
			yield* serve(
				folder,
				standIn.layer,
				delayed,
				Effect.gen(function* () {
					const activities = yield* Activities
					yield* registered
					assert.deepStrictEqual(yield* activities.list, original)
					assert.strictEqual(MutableRef.get(standIn.attempts), 1)
					MutableRef.set(standIn.answer, accepted)
					yield* registered
					assert.strictEqual(MutableRef.get(standIn.attempts), 1)
					yield* TestClock.adjust('1 minute')
					yield* registered
					assert.strictEqual(MutableRef.get(standIn.attempts), 2)
					assert.notDeepEqual(yield* activities.list, original)
				})
			)
		})
	)

	test.effect(
		'one permanently invalid Activity payload is abandoned across restarts without replacing the accepted projection',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const invalid = yield* running(ApnsAnswer.cases.TooLarge.make({...ANSWER, status: 413}))
			yield* serve(folder, invalid.layer, booked, registered)
			yield* serve(folder, invalid.layer, delayed, registered)
			assert.strictEqual(MutableRef.get(invalid.attempts), 1)
			yield* serve(folder, invalid.layer, delayed, registered)
			assert.strictEqual(MutableRef.get(invalid.attempts), 1)
			const updated = yield* running(ApnsAnswer.cases.Accepted.make({...ANSWER, status: 200}))
			yield* serve(folder, updated.layer, delayedBy(175), registered)
			assert.strictEqual(MutableRef.get(updated.attempts), 1)
		})
	)

	test.effect(
		'what Apple answers about one app’s Live Activity changes nothing of the other’s',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const standIn = yield* twoApps
			yield* serve(folder, standIn.layer, booked, bothRegistered)
			yield* serve(
				folder,
				standIn.layer,
				delayed,
				Effect.gen(function* () {
					const activities = yield* Activities
					yield* bothRegistered
					const [first, second] = Array.sortWith(yield* activities.list, Struct.get('channel'), Order.String)
					if (Predicate.isUndefined(first) || Predicate.isUndefined(second)) {
						return assert.fail('Expected two activities')
					}
					assert.isTrue(Option.isSome(first.props.updatedAt) && Option.isNone(first.abandonedUpdate))
					assert.isTrue(Option.isNone(second.props.updatedAt) && Option.isSome(second.abandonedUpdate))
					yield* activities.finish(first, yield* DateTime.now)
					assert.deepInclude(yield* activities.list, second)
					yield* activities.finish(second, yield* DateTime.now)
					yield* standIn.settle
				})
			)
			assert.deepStrictEqual(MutableRef.get(standIn.told), ['end c1', 'delete c1', 'end c2', 'delete c2'])
		})
	)

	test.effect(
		'an app that signs out takes only its own Live Activity with it',
		Effect.fnUntraced(function* () {
			const standIn = yield* twoApps
			const out = MutableRef.make(false)
			yield* serve(
				yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(),
				standIn.layer,
				booked,
				Effect.gen(function* () {
					const activities = yield* Activities
					const rounds = yield* Rounds
					yield* bothRegistered
					MutableRef.set(out, true)
					yield* rounds.tick
					const [first, ...others] = yield* activities.list
					if (Predicate.isUndefined(first)) return assert.fail('Expected an activity')
					assert.deepStrictEqual([first.channel, others], ['c1', []])
					// Its end is still to be sent when the next round finds the other one signed out.
					yield* activities.finish(first, yield* DateTime.now)
					yield* rounds.tick
					yield* standIn.settle
				}),
				devices => (MutableRef.get(out) ? Effect.succeed({gone: [DEV_STARTER], kept: [STARTER]}) : everyone(devices))
			)
			// The one that signed out is told nothing more: only its channel goes.
			assert.deepStrictEqual(MutableRef.get(standIn.told), ['end c1', 'delete c1', 'delete c2'])
		})
	)

	test.effect(
		'a leg whose channel Apple answers is gone starts on a new channel in the next round',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const kept = yield* running(ApnsAnswer.cases.ChannelGone.make({...ANSWER, status: 400}))
			yield* serve(folder, kept.layer, booked, registered)
			// The first round of this run shows the new departure on the channel Apple answers is gone, and starts nothing; the round after it starts the leg again.
			yield* serve(
				folder,
				kept.layer,
				delayed,
				Effect.gen(function* () {
					yield* Deferred.await(kept.updated)
					assert.strictEqual(MutableRef.get(kept.created), 1)
					yield* registered
					assert.strictEqual(MutableRef.get(kept.created), 2)
				})
			)
		})
	)
})
