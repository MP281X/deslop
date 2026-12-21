import {assert, it} from '@effect/vitest'

import {Array, Context, DateTime, Effect, Layer, MutableRef, Option, Stream, Struct} from 'effect'

import {HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {TestClock} from 'effect/testing'

import {Commit} from './contract.ts'
import {Commits} from './server.ts'
import {commitTrails} from './shared.ts'

const DAY = '2026-12-21T17:00:00Z'

// GitHub as each test answers it, by app folder.
const watching = Effect.fnUntraced(function* (
	answer: (folder: string) => Effect.Effect<HttpServerResponse.HttpServerResponse>
) {
	return yield* Commits.layer.pipe(
		Layer.provide(
			Layer.succeed(
				HttpClient.HttpClient,
				HttpClient.make((request, url) =>
					Effect.map(answer(url.searchParams.get('path') ?? ''), response =>
						HttpClientResponse.fromWeb(request, HttpServerResponse.toWeb(response))
					)
				)
			)
		),
		Layer.build,
		Effect.map(services => Stream.runHead(Context.get(services, Commits).latest))
	)
})

it.effect(
	'keeps the last good read of an app while GitHub refuses, and leaves out an app without history',
	Effect.fnUntraced(function* () {
		const refused = MutableRef.make(false)
		const read = yield* watching(folder =>
			Effect.sync(() => {
				if (folder === 'apps/opm') return HttpServerResponse.jsonUnsafe([])
				if (MutableRef.get(refused) && folder !== 'apps/trips') return HttpServerResponse.empty({status: 403})
				return HttpServerResponse.jsonUnsafe([
					{
						commit: {
							committer: {date: MutableRef.get(refused) ? '2026-12-22T09:00:00Z' : DAY},
							message: 'Kept on GitHub'
						}
					}
				])
			})
		)
		yield* TestClock.adjust('1 second')
		assert.deepStrictEqual(Array.map(Option.getOrThrow(yield* read), Struct.get('app')), [
			'Deploy',
			'Scope',
			'Stash',
			'Trips'
		])
		MutableRef.set(refused, true)
		yield* TestClock.adjust('15 minutes')
		assert.deepStrictEqual(
			Array.map(Option.getOrThrow(yield* read), commit => [commit.app, DateTime.formatIso(commit.at)]),
			[
				['Deploy', '2026-12-21T17:00:00.000Z'],
				['Scope', '2026-12-21T17:00:00.000Z'],
				['Stash', '2026-12-21T17:00:00.000Z'],
				['Trips', '2026-12-22T09:00:00.000Z']
			]
		)
	}, Effect.scoped)
)

it.effect(
	'publishes nothing while GitHub has never answered',
	Effect.fnUntraced(function* () {
		const first = yield* Effect.forkChild(yield* watching(() => Effect.never))
		yield* TestClock.adjust('2 hours')
		assert.isUndefined(first.pollUnsafe())
	}, Effect.scoped)
)

it('inks the newest commit strongest and reads each age in its largest unit', () => {
	const now = DateTime.makeUnsafe(DAY)
	const trails = commitTrails(
		[
			Commit.make({app: 'Trips', at: DateTime.subtract(now, {days: 400})}),
			Commit.make({app: 'Deploy', at: DateTime.subtract(now, {hours: 3})}),
			Commit.make({app: 'OPM', at: DateTime.add(now, {minutes: 5})})
		],
		now
	)
	assert.deepStrictEqual(
		Array.map(trails, trail => [trail.app, trail.age, trail.strength]),
		[
			['OPM', 'now', 0.75],
			['Deploy', '3h', 0.55],
			['Trips', '400d', 0.4]
		]
	)
})
