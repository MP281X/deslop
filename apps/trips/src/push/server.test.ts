import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	DateTime,
	Deferred,
	Duration,
	Effect,
	Fiber,
	FileSystem,
	Function,
	Layer,
	MutableRef,
	Option,
	Redacted,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {TestClock} from 'effect/testing'

import {Apns} from '@deslop/runtime/server/apns'
import {Origins} from '@deslop/runtime/server/origins'
import {layerDataStore} from '@deslop/runtime/server/store'
import {ApnsAnswer, ApnsError, ApnsToken} from '@deslop/runtime/shared/apns'

import {PhoneId} from './contract.ts'
import type {Alert} from './policy.ts'
import {Push} from './server.ts'

import {FlightId} from '#flights/contract.ts'

const ALERT = {
	body: 'Gate B12',
	category: 'boarding',
	title: 'BA 553 boards at 10:00',
	value: Option.none()
} satisfies Alert
const ID = FlightId.make('1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d')

function phone(id: string) {
	return {
		bundle: 'xyz.mp281x.trips.dev',
		kind: 'alert' as const,
		phone: PhoneId.make(id),
		token: Redacted.make(ApnsToken.make(String.repeat(id, 64)))
	}
}

const FIRST = phone('a')
const SECOND = phone('b')
const HEADER = {channel: Option.none(), reason: Option.none()}
const ACCEPTED = ApnsAnswer.cases.Accepted.make({...HEADER, status: 200})
const REFUSED = ApnsAnswer.cases.Refused.make({...HEADER, reason: Option.some('BadTopic'), status: 403})
const TOO_LARGE = ApnsAnswer.cases.TooLarge.make({...HEADER, status: 413})

function apple(
	answer: (
		token: ApnsToken,
		payload: Parameters<Apns['Service']['sendToDevice']>[2]
	) => Effect.Effect<ApnsAnswer, ApnsError>
) {
	const calls = MutableRef.make(Array.empty<ApnsToken>())
	return {
		calls,
		layer: Layer.mock(Apns, {
			enabled: true,
			sendToDevice: (target, _type, payload) =>
				Effect.suspend(() => {
					const value = Redacted.value(target.token)
					MutableRef.update(calls, Array.append(value))
					return answer(value, payload)
				})
		})
	}
}

function onDisk<A, E>(folder: string, apns: Layer.Layer<Apns>, body: Effect.Effect<A, E, Push>) {
	return Effect.scoped(
		Effect.gen(function* () {
			return yield* Effect.provideContext(
				body,
				yield* Layer.build(Push.layer.pipe(Layer.provide(apns), Layer.provide(layerDataStore(folder))))
			)
		})
	)
}

function announce(push: Push['Service'], alert: Alert = ALERT) {
	return Effect.flatMap(DateTime.now, now => push.announce(ID, now, [alert]))
}

const scratchDirectory = Effect.flatMap(FileSystem.FileSystem, fs => fs.makeTempDirectoryScoped())

it.layer(
	Layer.merge(
		NodeServices.layer,
		Layer.succeed(Origins, Origins.of({app: new URL('https://trips.example.test'), domain: Option.none()}))
	)
)(test => {
	test.effect(
		'sends the current gate on the first 30-second round after the shared 503 hold',
		Effect.fnUntraced(function* () {
			const first = Redacted.value(FIRST.token)
			const other = Redacted.value(SECOND.token)
			const unavailable = ApnsAnswer.cases.Retry.make({...HEADER, status: 503})
			const sent = MutableRef.make(Array.empty<readonly [ApnsToken, string]>())
			const started = yield* DateTime.now
			const standIn = apple(
				Effect.fnUntraced(function* (token, payload) {
					const elapsed = DateTime.distance(started, yield* DateTime.now)
					if (Duration.isGreaterThan(elapsed, Duration.zero) && Duration.isLessThan(elapsed, Duration.minutes(15))) {
						return unavailable
					}
					const alert = payload.aps['alert']
					if (!Schema.is(Schema.Struct({title: Schema.String}))(alert)) {
						return yield* ApnsError.make({cause: Option.none(), message: 'Expected a titled alert'})
					}
					MutableRef.update(sent, Array.append([token, alert.title] as const))
					if (alert.title === 'A1') return unavailable
					return ACCEPTED
				})
			)
			const old = {body: '', category: 'gate', title: 'A1', value: Option.some('A1')} satisfies Alert
			const latest = {...old, title: 'B2', value: Option.some('B2')}
			yield* onDisk(
				yield* scratchDirectory,
				standIn.layer,
				Effect.gen(function* () {
					const push = yield* Push
					yield* push.register(FIRST)
					yield* push.register(SECOND)
					yield* announce(push, old)
					for (const _ of Array.range(1, 29)) {
						yield* TestClock.adjust('30 seconds')
						yield* announce(push, latest)
					}
					assert.deepStrictEqual(MutableRef.get(sent), [
						[first, 'A1'],
						[other, 'A1']
					])
					assert.isEmpty((yield* push.receipts(ID)).delivered)
					yield* TestClock.adjust('30001 millis')
					yield* announce(push, latest)
					yield* announce(push, latest)
					assert.deepStrictEqual(MutableRef.get(sent), [
						[first, 'A1'],
						[other, 'A1'],
						[first, 'B2'],
						[other, 'B2']
					])
					const delivered = (yield* push.receipts(ID)).delivered
					for (const index of Array.range(0, 1)) {
						const row = delivered[index]
						assert.isDefined(row)
						assert.deepStrictEqual(
							[Redacted.value(row.token), Option.getOrUndefined(row.value), row.disposition],
							[
								[first, 'B2', 'accepted'],
								[other, 'B2', 'accepted']
							][index]
						)
					}
					assert.lengthOf(delivered, 2)
				})
			)
		})
	)

	test.effect(
		'holds back the same refused payload locally without holding a revised alert',
		Effect.fnUntraced(function* () {
			const next = MutableRef.make<ApnsAnswer>(REFUSED)
			const standIn = apple(Function.constant(Effect.sync(() => MutableRef.get(next))))
			yield* onDisk(
				yield* scratchDirectory,
				standIn.layer,
				Effect.gen(function* () {
					const push = yield* Push
					yield* push.register(FIRST)
					yield* announce(push)
					assert.deepStrictEqual(yield* push.receipts(ID), {delivered: [], sent: []})
					MutableRef.set(next, ACCEPTED)
					yield* announce(push)
					yield* TestClock.adjust('30 seconds')
					yield* announce(push)
					assert.lengthOf(MutableRef.get(standIn.calls), 1)
					yield* announce(push, {...ALERT, body: 'Check the gate'})
					assert.lengthOf(MutableRef.get(standIn.calls), 2)
					const receipts = yield* push.receipts(ID)
					assert.deepStrictEqual(Array.map(receipts.delivered, Struct.get('disposition')), ['accepted'])
					assert.deepStrictEqual(Array.map(receipts.sent, Struct.get('disposition')), ['accepted'])
				})
			)
		})
	)

	test.effect(
		'a configuration refusal of the same payload can recover once its local cooldown ends',
		Effect.fnUntraced(function* () {
			const next = MutableRef.make<ApnsAnswer>(REFUSED)
			const standIn = apple(Function.constant(Effect.sync(() => MutableRef.get(next))))
			yield* onDisk(
				yield* scratchDirectory,
				standIn.layer,
				Effect.gen(function* () {
					const push = yield* Push
					yield* push.register(FIRST)
					yield* announce(push)
					MutableRef.set(next, ACCEPTED)
					yield* TestClock.adjust('1 minute')
					yield* announce(push)
					yield* announce(push)
					assert.lengthOf(MutableRef.get(standIn.calls), 2)
					assert.lengthOf((yield* push.receipts(ID)).delivered, 1)
				})
			)
		})
	)

	test.effect(
		'abandonment survives a restart but never poisons a later viable payload or costs the phone its token',
		Effect.fnUntraced(function* () {
			const folder = yield* scratchDirectory
			const invalid = apple(() => Effect.succeed(TOO_LARGE))
			yield* onDisk(
				folder,
				invalid.layer,
				Effect.gen(function* () {
					const push = yield* Push
					yield* push.register(FIRST)
					yield* announce(push)
					yield* announce(push)
					assert.lengthOf(MutableRef.get(invalid.calls), 1)
					assert.deepStrictEqual(yield* push.receipts(ID), {delivered: [], sent: []})
				})
			)
			const healthy = apple(() => Effect.succeed(ACCEPTED))
			yield* onDisk(
				folder,
				healthy.layer,
				Effect.gen(function* () {
					const push = yield* Push
					yield* announce(push)
					assert.lengthOf(MutableRef.get(healthy.calls), 0)
					assert.lengthOf(yield* push.devices, 1)
					yield* announce(push, {...ALERT, body: 'Check the gate'})
					assert.lengthOf(MutableRef.get(healthy.calls), 1)
					assert.lengthOf((yield* push.receipts(ID)).delivered, 1)
				})
			)
		})
	)

	test.effect(
		'a transport outage retries only the unserved phone even after a process restart',
		Effect.fnUntraced(function* () {
			const folder = yield* scratchDirectory

			yield* onDisk(
				folder,
				apple(token => {
					if (token === Redacted.value(FIRST.token)) return Effect.succeed(ACCEPTED)
					return ApnsError.make({cause: Option.none(), message: 'APNs did not answer'})
				}).layer,
				Effect.gen(function* () {
					const push = yield* Push
					yield* push.register(FIRST)
					yield* push.register(SECOND)
					yield* announce(push)
					yield* announce(push)
					const receipts = yield* push.receipts(ID)
					assert.lengthOf(receipts.sent, 0)
					assert.deepStrictEqual(pipe(receipts.delivered, Array.map(Struct.get('token')), Array.map(Redacted.value)), [
						Redacted.value(FIRST.token)
					])
				})
			)
			const healthy = apple(() => Effect.succeed(ACCEPTED))
			yield* onDisk(
				folder,
				healthy.layer,
				Effect.gen(function* () {
					const push = yield* Push
					yield* announce(push)
					yield* announce(push)
					assert.deepStrictEqual(MutableRef.get(healthy.calls), [Redacted.value(SECOND.token)])
					assert.lengthOf((yield* push.receipts(ID)).sent, 1)
				})
			)
		})
	)

	test.effect(
		'a slow acceptance cannot settle an alert for a phone that registered during the send',
		Effect.fnUntraced(function* () {
			const sentToFirst = yield* Deferred.make<void>()
			const accept = yield* Deferred.make<void>()
			const standIn = apple(token => {
				if (token !== Redacted.value(FIRST.token)) return Effect.succeed(ACCEPTED)
				return Deferred.succeed(sentToFirst, undefined).pipe(
					Effect.andThen(Deferred.await(accept)),
					Effect.as(ACCEPTED)
				)
			})
			yield* onDisk(
				yield* scratchDirectory,
				standIn.layer,
				Effect.gen(function* () {
					const push = yield* Push
					yield* push.register(FIRST)
					const sending = yield* Effect.forkChild(announce(push))
					yield* Deferred.await(sentToFirst)
					yield* push.register(SECOND)
					yield* Deferred.succeed(accept, undefined)
					yield* Fiber.join(sending)
					assert.lengthOf((yield* push.receipts(ID)).sent, 0)
					yield* announce(push)
					assert.deepStrictEqual(MutableRef.get(standIn.calls), [
						Redacted.value(FIRST.token),
						Redacted.value(SECOND.token)
					])
					assert.lengthOf((yield* push.receipts(ID)).sent, 1)
				})
			)
		})
	)
})
