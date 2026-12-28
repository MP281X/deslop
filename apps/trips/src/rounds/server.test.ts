import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	Cause,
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
import {Owner, Phones} from '@deslop/runtime/server/owner'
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
const delayed = Effect.map(DateTime.now, now => [
	Ride.make({
		...Struct.pick(rideAt(now, ID, Option.none()), Struct.keys(Ride.fields)),
		live: Option.some(
			Schema.decodeSync(RideTracking)({
				checkedAt: DateTime.toEpochMillis(now),
				departureEstimated: DateTime.toEpochMillis(DateTime.addDuration(now, Duration.minutes(150))),
				state: 'scheduled'
			})
		)
	})
])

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
				})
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
	const answer = MutableRef.make(update)

	return {
		answer,
		asked,
		attempts,
		created,
		layer: Layer.mock(Apns, {
			broadcast: (_bundle, _channel, aps) => {
				if (aps.event !== 'update') {
					return Effect.succeed(ApnsAnswer.cases.Accepted.make({...ANSWER, status: 200}))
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
			startActivity: () => Effect.succeed(ApnsAnswer.cases.Accepted.make({...ANSWER, status: 200}))
		}),
		updated
	}
})

export class Titled extends Schema.Class<Titled, {readonly brand: unique symbol}>('trips/Titled')({
	title: Schema.String
}) {}

// Keep the titles of starts and updates apart; count ordinary alerts separately.
const telling = Effect.gen(function* () {
	const told = MutableRef.make(Array.empty<string>())
	const started = MutableRef.make(Array.empty<string>())
	const alerts = MutableRef.make(0)
	const created = MutableRef.make(0)
	const ends = yield* Queue.unbounded<unknown>()
	const accepted = ApnsAnswer.cases.Accepted.make({...ANSWER, status: 200})

	return {
		alerts,
		created,
		ends,
		layer: Layer.mock(Apns, {
			broadcast: (_bundle, _channel, aps) =>
				Effect.sync(() => {
					if (aps.event === 'end') Queue.offerUnsafe(ends, aps['content-state'])
					Option.map(Schema.decodeUnknownOption(Titled)(aps['alert']), alert =>
						MutableRef.update(told, Array.append(alert.title))
					)
					return accepted
				}),
			createChannel: () => Effect.sync(() => `c${MutableRef.incrementAndGet(created)}`),
			deleteChannel: () => Effect.succeed(accepted),
			enabled: true,
			sendToDevice: () =>
				Effect.sync(() => {
					MutableRef.increment(alerts)
					return accepted
				}),
			startActivity: (_target, _channel, body) =>
				Effect.sync(() => {
					Option.map(Schema.decodeUnknownOption(Titled)(body.aps.alert), alert =>
						MutableRef.update(started, Array.append(alert.title))
					)
					return accepted
				})
		}),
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
			startActivity: () => Effect.succeed(accepted)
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
const server = Effect.gen(function* () {
	const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
	return Effect.fnUntraced(function* <A, E>(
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
})

// The phone registers, and the round that follows starts the ride's Live Activity on it.
const register = Effect.fnUntraced(function* (device: Registered) {
	const devices = yield* NotificationDevices
	const rounds = yield* Rounds
	yield* devices.register(device)
	return yield* Effect.ignore(rounds.tick, {log: 'Warn', message: 'The push round failed'})
})
const registered = register(STARTER)
const withPhone = Effect.andThen(
	register(Registered.make(Struct.assign(DEV_STARTER, {starts: Option.none<string>()}))),
	registered
)
function cancelledIn(days: number) {
	return Effect.map(DateTime.now, now => [
		Ride.make(
			Struct.assign(rideAt(DateTime.add(now, {days}), ID, Option.none()), {
				live: Option.some(Schema.decodeSync(RideTracking)({checkedAt: DateTime.toEpochMillis(now), state: 'cancelled'}))
			})
		)
	])
}
const bothRegistered = Effect.andThen(registered, register(DEV_STARTER))

// Where the one running activity goes, leg by leg.
function goes(activities: RunningActivities) {
	return Effect.map(Schema.decodeUnknownEffect(ActivityPropsJson)(activities[0]?.props), props =>
		Array.map(props.legs, Struct.get('to'))
	)
}

// A pinned airport clock and real files, so a restart reopens the database the last run wrote.
it.layer(
	Layer.mergeAll(
		NodeServices.layer,
		Layer.succeed(Owner, {directory: '/data', everyone: false, person: Option.none()}),
		Phones.layer,
		Layer.succeed(Origins, Origins.of({app: new URL('https://trips.example.test'), domain: Option.none()}))
	)
)(test => {
	test.effect(
		'an early operator cancellation reaches the phone once across restarts without starting an activity',
		Effect.fnUntraced(function* () {
			const serve = yield* server
			const standIn = yield* telling
			yield* serve(standIn.layer, cancelledIn(1), withPhone)
			yield* serve(standIn.layer, cancelledIn(1), withPhone)
			assert.strictEqual(MutableRef.get(standIn.alerts), 1)
			// A second cancelled service under the same id is a different announcement.
			yield* serve(standIn.layer, cancelledIn(0), withPhone)
			assert.strictEqual(MutableRef.get(standIn.alerts), 2)
			assert.strictEqual(MutableRef.get(standIn.created), 0)
		})
	)

	test.effect(
		'an alert already carried by an activity never takes the ordinary route',
		Effect.fnUntraced(function* () {
			const serve = yield* server
			const standIn = yield* telling
			yield* serve(standIn.layer, booked, withPhone)
			yield* serve(standIn.layer, cancelledIn(0), withPhone)
			yield* serve(standIn.layer, cancelledIn(0), withPhone)
			assert.deepStrictEqual(MutableRef.get(standIn.told), ['BA 553 is cancelled'])
			assert.strictEqual(MutableRef.get(standIn.alerts), 0)
		})
	)

	test.effect(
		'a channel Apple kept for a start it did not accept is deleted after every restart until Apple answers',
		Effect.fnUntraced(function* () {
			const serve = yield* server
			yield* serve((yield* apple([], yield* open, Option.none())).layer, booked, registered)
			// The ride left while the server was down; the channel Apple kept for it did not.
			const throttled = yield* apple([], yield* open, Option.none())
			assert.strictEqual(yield* serve(throttled.layer, Effect.succeed([]), Queue.take(throttled.asked)), 'c1')
			const answered = yield* apple(['c1'], yield* open, Option.none())
			assert.strictEqual(yield* serve(answered.layer, Effect.succeed([]), Queue.take(answered.asked)), 'c1')
		})
	)

	test.effect(
		'a channel of a start that failed after Apple created it is deleted after a restart',
		Effect.fnUntraced(function* () {
			const serve = yield* server
			yield* serve((yield* apple([], yield* open, Option.some<StartOutcome>('fails'))).layer, booked, registered)
			const answered = yield* apple(['c1'], yield* open, Option.none())
			assert.strictEqual(yield* serve(answered.layer, Effect.succeed([]), Queue.take(answered.asked)), 'c1')
		})
	)

	test.effect(
		'a channel whose start Trips stopped before Apple answered is deleted after a restart',
		Effect.fnUntraced(function* () {
			const serve = yield* server
			const hanging = yield* apple([], yield* open, Option.some<StartOutcome>('hangs'))
			yield* serve(
				hanging.layer,
				booked,
				Effect.gen(function* () {
					yield* Effect.forkChild(register(STARTER))
					yield* Deferred.await(hanging.sent)
				})
			)
			const answered = yield* apple(['c1'], yield* open, Option.none())
			assert.strictEqual(yield* serve(answered.layer, Effect.succeed([]), Queue.take(answered.asked)), 'c1')
		})
	)

	test.effect(
		'no channel is made for an app while one that never started is still owed its delete',
		Effect.fnUntraced(function* () {
			const throttled = yield* apple([], yield* open, Option.none())
			yield* (yield* server)(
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
			yield* (yield* server)(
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
			const serve = yield* server
			const kept = yield* running(ApnsAnswer.cases.Accepted.make({...ANSWER, status: 200}))
			yield* serve(kept.layer, booked, registered)
			// The ride left while the server was down, and the end Apple took left its channel to delete.
			assert.strictEqual(yield* serve(kept.layer, Effect.succeed([]), Queue.take(kept.asked)), 'c1')
			yield* serve(
				kept.layer,
				Effect.map(DateTime.now, now => [rideAt(now, OTHER, Option.none())]),
				registered
			)
			assert.strictEqual(MutableRef.get(kept.created), 2)
			// The first one back starts afresh: its ended activity went with it.
			yield* serve(kept.layer, booked, registered)
			assert.strictEqual(MutableRef.get(kept.created), 3)
		})
	)

	test.effect(
		'a connection refreshes the same activity, moves it on to the next leg and ends after the final arrival',
		Effect.fnUntraced(function* () {
			const serve = yield* server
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
					assert.deepStrictEqual(Array.map(yield* activities.list, Struct.get('props')), [Option.none()])
					assert.strictEqual(yield* Queue.take(standIn.asked), 'c1')
				})
			)
		})
	)

	test.effect(
		'a gate change rides the Live Activity once, however often its phone renews its token',
		Effect.fnUntraced(function* () {
			const serve = yield* server
			const standIn = yield* telling
			yield* serve(standIn.layer, booked, registered)
			yield* serve(standIn.layer, gated, registered)
			yield* serve(standIn.layer, gated, register(starter('xyz.mp281x.trips', 'c')))
			assert.deepStrictEqual(MutableRef.get(standIn.told), ['BA 553 · Gate B12'])
		})
	)

	test.effect(
		'a phone that signs out loses its Live Activity, and is told nothing twice once it signs in again',
		Effect.fnUntraced(function* () {
			const serve = yield* server
			const standIn = yield* telling
			const out = MutableRef.make(false)
			yield* serve(standIn.layer, booked, registered)
			yield* serve(
				standIn.layer,
				gated,
				Effect.gen(function* () {
					const activities = yield* Activities
					yield* registered
					MutableRef.set(out, true)
					yield* (yield* Rounds).tick
					assert.deepStrictEqual(yield* activities.list, [])
					assert.deepStrictEqual(yield* Queue.take(standIn.ends), {channel: 'c1', name: 'JourneyActivity'})
					MutableRef.set(out, false)
					yield* registered
					assert.strictEqual((yield* activities.list).length, 1)
				}),
				devices => (MutableRef.get(out) ? nobody(devices) : everyone(devices))
			)
			assert.deepStrictEqual(MutableRef.get(standIn.started), ['BA 553', 'BA 553'])
			assert.deepStrictEqual(MutableRef.get(standIn.told), ['BA 553 · Gate B12'])
		})
	)

	test.effect(
		'Gateway is asked who is signed in only while a travel day is near or still shown',
		Effect.fnUntraced(function* () {
			const serve = yield* server
			const standIn = yield* telling
			const asked = MutableRef.make(0)
			const twice = Effect.andThen(
				registered,
				Rounds.use(rounds => rounds.tick)
			)
			function counted(devices: readonly Registered[]) {
				MutableRef.increment(asked)
				return everyone(devices)
			}
			const later = Effect.map(DateTime.now, now => [rideAt(DateTime.add(now, {days: 1}), ID, Option.none())])
			yield* serve(standIn.layer, later, twice, counted)
			assert.strictEqual(MutableRef.get(asked), 0)
			yield* serve(standIn.layer, booked, twice, counted)
			assert.isAbove(MutableRef.getAndSet(asked, 0), 0)
			// The day left the board while it was shown: one round ends it, and the next has nothing to ask.
			yield* serve(standIn.layer, later, twice, counted)
			assert.strictEqual(MutableRef.get(asked), 1)
		})
	)

	test.effect(
		'while Gateway does not answer, the day shown stays on the phone',
		Effect.fnUntraced(function* () {
			const serve = yield* server
			const standIn = yield* telling
			yield* serve(standIn.layer, booked, registered)
			yield* serve(
				standIn.layer,
				gated,
				Effect.gen(function* () {
					yield* Effect.flip((yield* Rounds).tick)
					assert.strictEqual((yield* (yield* Activities).list).length, 1)
				}),
				() => Effect.fail(new Cause.NoSuchElementError())
			)
			assert.strictEqual(yield* Queue.size(standIn.ends), 0)
		})
	)

	test.effect(
		'a phone that signs out while Apple makes its channel is sent no start',
		Effect.fnUntraced(function* () {
			const serve = yield* server
			const starting = yield* telling
			yield* serve(starting.layer, gated, registered, devices =>
				MutableRef.get(starting.created) > 0 ? nobody(devices) : everyone(devices)
			)
			assert.strictEqual(MutableRef.get(starting.created), 1)
			assert.deepStrictEqual(MutableRef.get(starting.started), [])
		})
	)

	test.effect(
		'a phone whose token turns while Gateway answers that its session ended is signed out all the same',
		Effect.fnUntraced(function* () {
			const serve = yield* server
			const standIn = yield* telling
			yield* serve(standIn.layer, booked, registered)
			yield* serve(
				standIn.layer,
				gated,
				Effect.gen(function* () {
					yield* (yield* Rounds).tick
					assert.deepStrictEqual(yield* (yield* Activities).list, [])
					assert.deepStrictEqual(yield* Queue.take(standIn.ends), {channel: 'c1', name: 'JourneyActivity'})
				}),
				(devices, store) =>
					store
						.register(starter('xyz.mp281x.trips', 'c'))
						.pipe(Effect.ignore({log: 'Warn', message: 'The phone did not register'}), Effect.andThen(nobody(devices)))
			)
			assert.deepStrictEqual(MutableRef.get(standIn.told), [])
			assert.deepStrictEqual(MutableRef.get(standIn.started), ['BA 553'])
		})
	)

	test.effect(
		'a phone that signs in again while Gateway answers about its old session keeps its Live Activity',
		Effect.fnUntraced(function* () {
			const serve = yield* server
			const standIn = yield* telling
			const renewed = Registered.make(Struct.assign(STARTER, {session: Option.some(SessionId.make('renewed'))}))
			const again = MutableRef.make(false)
			yield* serve(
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
			const serve = yield* server
			const accepted = ApnsAnswer.cases.Accepted.make({...ANSWER, status: 200})
			const standIn = yield* running(ApnsAnswer.cases.Refused.make({...ANSWER, status: 403}))
			const original = yield* serve(
				standIn.layer,
				booked,
				Effect.andThen(
					registered,
					Activities.use(activities => activities.list)
				)
			)
			yield* serve(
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
		'what Apple answers about one app’s Live Activity changes nothing of the other’s',
		Effect.fnUntraced(function* () {
			const serve = yield* server
			const standIn = yield* twoApps
			yield* serve(standIn.layer, booked, bothRegistered)
			yield* serve(
				standIn.layer,
				delayed,
				Effect.gen(function* () {
					const activities = yield* Activities
					yield* bothRegistered
					const [first, second] = Array.sortWith(yield* activities.list, Struct.get('channel'), Order.String)
					if (Predicate.isUndefined(first) || Predicate.isUndefined(second)) {
						return assert.fail('Expected two activities')
					}
					assert.isTrue(Option.isSome(Option.getOrThrow(first.props).updatedAt))
					assert.isTrue(Option.isNone(Option.getOrThrow(second.props).updatedAt))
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
			yield* (yield* server)(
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
			assert.deepStrictEqual(MutableRef.get(standIn.told), ['end c1', 'delete c1', 'end c2', 'delete c2'])
		})
	)

	test.effect(
		'a leg whose channel Apple answers is gone starts on a new channel in the next round',
		Effect.fnUntraced(function* () {
			const serve = yield* server
			const kept = yield* running(ApnsAnswer.cases.ChannelGone.make({...ANSWER, status: 400}))
			yield* serve(kept.layer, booked, registered)
			// The first round of this run shows the new departure on the channel Apple answers is gone, and starts nothing; the round after it starts the leg again.
			yield* serve(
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
