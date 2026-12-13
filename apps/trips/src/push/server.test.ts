import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, FileSystem, Layer, Option, Redacted, String, Struct, pipe} from 'effect'

import {Apns} from '@deslop/runtime/server/apns'
import {Origins} from '@deslop/runtime/server/origins'
import {layerDataStore} from '@deslop/runtime/server/store'
import {ApnsAnswer, ApnsToken} from '@deslop/runtime/shared/apns'

import {PhoneId} from './contract.ts'
import {Push} from './server.ts'

import {FlightId} from '#flights/contract.ts'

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

const scratchDirectory = Effect.flatMap(FileSystem.FileSystem, fs => fs.makeTempDirectoryScoped())

it.layer(
	Layer.merge(
		NodeServices.layer,
		Layer.succeed(Origins, Origins.of({app: new URL('https://trips.example.test'), domain: Option.none()}))
	)
)(test => {
	test.effect(
		'keeps only the current push-to-start token and persists accepted activity receipts across restarts',
		Effect.fnUntraced(function* () {
			const folder = yield* scratchDirectory
			const apns = Layer.mock(Apns, {enabled: true})
			const starter = {...FIRST, kind: 'start' as const}
			const rotated = {...starter, token: SECOND.token}
			const gate = {
				category: 'gate' as const,
				flightId: ID,
				sentAt: yield* DateTime.now,

				value: Option.some('B12')
			}
			yield* onDisk(
				folder,
				apns,
				Effect.gen(function* () {
					const push = yield* Push
					yield* push.register(SECOND)
					assert.isEmpty(yield* push.devices)
					yield* push.register(starter)
					yield* push.record(starter, [gate], ACCEPTED)
					yield* push.register(rotated)
					yield* push.record(
						starter,
						[{...gate, sentAt: DateTime.add(gate.sentAt, {seconds: 1}), value: Option.some('D15')}],
						ACCEPTED
					)
				})
			)
			yield* onDisk(
				folder,
				apns,
				Effect.gen(function* () {
					const push = yield* Push
					assert.deepStrictEqual(Array.map(yield* push.devices, Struct.get('token')), [rotated.token])
					const receipts = yield* push.receipts(ID)
					assert.deepStrictEqual(Array.map(receipts.delivered, Struct.get('disposition')), [
						'accepted',
						'accepted',
						'accepted'
					])
					assert.isTrue(pipe(receipts.delivered, Array.map(Struct.get('token')), Array.contains(rotated.token)))
					assert.deepStrictEqual(
						Option.map(Array.last(receipts.delivered), Struct.get('token')),
						Option.some(rotated.token)
					)
					yield* push.forgetAlertsExcept([])
					assert.isEmpty((yield* push.receipts(ID)).delivered)
				})
			)
		})
	)
})
