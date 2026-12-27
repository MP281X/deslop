import {assert, it} from '@effect/vitest'

import {Array, Clock, Duration, Effect, Layer, Number, Option, Struct} from 'effect'

// oxlint-disable-next-line @deslop/lint/test-boundaries -- the notices are read from rows two services write.
import {SqlClient} from 'effect/sql'

import {layerMemoryStore} from '@deslop/runtime/server/store'
import {SessionId, UserId} from '@deslop/runtime/shared/auth'

import {AiHour} from './contract.ts'
import {NewSession, RefusedKey, gatewayNotices, readState, spendNotices} from './notifications.ts'

import {AiProxy} from '#ai-proxy/server.ts'
import {Sessions} from '#sessions/server.ts'

it('tells of each app the wall shows as odd, and opens its tile', () => {
	const use = {
		calls: 1,
		costUncertain: false,
		keyId: Option.none(),
		model: Option.none(),
		provider: Option.none(),
		tokens: 10,
		tokensUncertain: false
	}
	const notices = spendNotices([
		AiHour.make({...use, ago: 0, app: Option.some('stash'), costUsd: 4}),
		AiHour.make({...use, ago: 80, app: Option.some('stash'), costUsd: 0.3}),
		AiHour.make({...use, ago: 0, app: Option.some('trips'), costUsd: 4})
	])
	assert.deepStrictEqual(
		Array.map(notices, notice => [notice.body, notice.path]),
		[['$4.00 in 24h · 40× its usual', Option.some('/?tile=stash')]]
	)
})

it('tells a payer of a refused key, and of a sign-in from outside the tailnet but not to the phone that made it', () => {
	const away = SessionId.make('away')
	const notices = gatewayNotices({
		keys: [
			RefusedKey.make({lastStatus: 401, provider: 'anthropic'}),
			RefusedKey.make({lastStatus: 402, provider: 'opencode'})
		],
		sessions: [
			NewSession.make({
				address: Option.some('203.0.113.4'),
				browser: 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0',
				id: away
			}),
			NewSession.make({address: Option.some('100.64.0.7'), browser: 'Safari/605', id: SessionId.make('home')})
		]
	})
	assert.deepStrictEqual(
		Array.map(notices, notice => [notice.id, notice.title, notice.except, notice.path]),
		[
			['key:anthropic', 'Anthropic key stopped working', Option.none(), Option.some('/?tile=key_anthropic')],
			['key:opencode', 'OpenCode credit or limit used up', Option.none(), Option.some('/?tile=key_opencode')],
			['session:away', 'New sign-in on Firefox, Linux', Option.some(away), Option.some('/?tile=away')]
		]
	)
})

it.layer(Layer.provideMerge(Layer.mergeAll(AiProxy.migrations, Sessions.migrations), layerMemoryStore))(test =>
	test.effect(
		'reads only the owner’s refused keys and the sign-ins of the last day',
		Effect.fnUntraced(function* () {
			const sql = yield* SqlClient.SqlClient
			const now = yield* Clock.currentTimeMillis
			const owner = UserId.make('github:1')
			for (const row of [
				{id: 'new', lastStatus: 402, person: owner, provider: 'opencode', refusedCalls: 1, since: 0},
				{id: 'old', lastStatus: 200, person: owner, provider: 'anthropic', refusedCalls: 0, since: 25},
				{id: 'other', lastStatus: 402, person: 'github:2', provider: 'opencode', refusedCalls: 1, since: 0}
			]) {
				yield* sql`INSERT INTO ai_keys ${sql.insert({
					...Struct.pick(row, ['lastStatus', 'provider', 'refusedCalls']),
					keyId: row.id,
					last4: '',
					owner: row.person,
					secret: ''
				})}`
				yield* sql`INSERT INTO cookie_sessions ${sql.insert({
					activeHours: 0,
					browser: 'Safari',
					createdAt: now - Duration.toMillis(Duration.hours(row.since)),
					expiresAt: Number.increment(now),
					id: row.id,
					name: '',
					userId: row.person
				})}`
			}
			yield* sql`INSERT INTO cookie_sessions (id, userId, browser, createdAt, expiresAt)
				VALUES ('expired', ${owner}, 'Safari', ${now - 60_000}, ${now})`
			assert.deepStrictEqual(yield* readState(owner), {
				keys: [RefusedKey.make({lastStatus: 402, provider: 'opencode'})],
				sessions: [NewSession.make({address: Option.none(), browser: 'Safari', id: SessionId.make('new')})]
			})
		})
	)
)
