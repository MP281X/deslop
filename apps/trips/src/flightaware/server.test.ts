import {assert, it} from '@effect/vitest'

import {Array, ConfigProvider, DateTime, Effect, Layer, MutableRef, Option, Result} from 'effect'

import {HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {SqlClient} from 'effect/sql'

import {layerMemoryStore} from '@deslop/runtime/server/store'
import {UserId} from '@deslop/runtime/shared/auth'

import {FlightAware} from './server.ts'

const sent = MutableRef.make(0)

const layer = FlightAware.layer.pipe(
	Layer.provide([
		ConfigProvider.layer(ConfigProvider.fromUnknown({AEROAPI_KEY: 'key'})),
		Layer.succeed(
			HttpClient.HttpClient,
			HttpClient.make(request =>
				Effect.sync(() => {
					MutableRef.increment(sent)
					return HttpClientResponse.fromWeb(
						request,
						HttpServerResponse.toWeb(HttpServerResponse.jsonUnsafe({flights: []}))
					)
				})
			)
		)
	]),
	Layer.provideMerge(layerMemoryStore)
)

it.layer(layer)(test =>
	test.effect(
		'everyone the admin approved shares half of a month’s lookups, the admin has the rest, and nothing says who asked',
		Effect.fnUntraced(function* () {
			const flights = Option.getOrThrow((yield* FlightAware).flights)
			const sql = yield* SqlClient.SqlClient
			const january = DateTime.makeUnsafe('2027-01-31T23:00:00Z')
			const ask = Effect.fnUntraced(function* (person: Option.Option<UserId>, now: DateTime.Utc = january) {
				const before = MutableRef.get(sent)
				const answer = yield* Effect.result(flights('BA553', {departs: now, now, person}))
				// Only a lookup that counts is sent.
				assert.strictEqual(MutableRef.get(sent) - before, Result.isSuccess(answer) ? 1 : 0)
				return Result.isSuccess(answer)
			})
			const [admin, lena, omar] = [
				Option.none<UserId>(),
				Option.some(UserId.make('github:7')),
				Option.some(UserId.make('github:8'))
			]
			assert.deepStrictEqual([yield* ask(admin), yield* ask(lena), yield* ask(omar)], [true, true, true])
			yield* sql`UPDATE lookups SET calls = 499 WHERE month = '2027-01:people'`
			assert.deepStrictEqual([yield* ask(lena), yield* ask(omar), yield* ask(admin)], [true, false, true])
			yield* sql`UPDATE lookups SET calls = 499 WHERE month = '2027-01'`
			assert.deepStrictEqual([yield* ask(admin), yield* ask(admin), yield* ask(lena)], [true, false, false])
			const february = DateTime.add(january, {hours: 1})
			assert.deepStrictEqual([yield* ask(admin, february), yield* ask(lena, february)], [true, true])
			assert.deepStrictEqual(
				Array.map(yield* sql`SELECT month, calls FROM lookups ORDER BY month`.values, Array.fromIterable),
				[
					['2027-01', 500],
					['2027-01:people', 500],
					['2027-02', 1],
					['2027-02:people', 1]
				]
			)
		})
	)
)
