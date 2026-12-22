import {assert, it} from '@effect/vitest'

import {Array, Duration, Option} from 'effect'

import {SessionId, UserId} from '@deslop/runtime/shared/auth'

import {NewSession, RefusedKey, Spend, gatewayNotices, unusualSpend} from './notifications.ts'

const NOTHING = {keys: [], sessions: [], spend: []}
const owner = UserId.make('github:1')

it('requires both a material amount and a spike above the payer’s normal hourly spend', () => {
	assert.isFalse(unusualSpend(4.99, 0))
	assert.isFalse(unusualSpend(6, 48))
	assert.isTrue(unusualSpend(6.01, 48))
	assert.isTrue(unusualSpend(5, 0))
})

it('words a spike with its multiple, its biggest provider and app, and ~ while estimated, at most every three hours', () => {
	const notices = gatewayNotices({
		...NOTHING,
		spend: [
			Spend.make({
				app: Option.some('stash'),
				estimated: true,
				owner,
				previous: 33.6,
				provider: Option.some('anthropic'),
				recent: 5.2
			}),
			Spend.make({
				app: Option.none(),
				estimated: false,
				owner: UserId.make('github:2'),
				previous: 48,
				provider: Option.none(),
				recent: 6
			})
		]
	})
	assert.deepStrictEqual(
		Array.map(notices, notice => [notice.title, notice.body]),
		[['Unusual AI spend', '~$5.20 in the last hour · 3× your usual · mostly Anthropic · called by Stash']]
	)
	// It opens the spend over the day it happened in.
	assert.deepStrictEqual(notices[0]?.path, Option.some('/?range=24h'))
	assert.deepStrictEqual(Option.map(notices[0]?.reopen ?? Option.none(), Duration.toHours), Option.some(3))
})

it('tells a payer of a refused key, and of a sign-in from outside the tailnet but not to the phone that made it', () => {
	const away = SessionId.make('away')
	const notices = gatewayNotices({
		...NOTHING,
		keys: [RefusedKey.make({owner, provider: 'anthropic'})],
		sessions: [
			NewSession.make({
				address: Option.some('203.0.113.4'),
				browser: 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0',
				id: away,
				userId: owner
			}),
			NewSession.make({
				address: Option.some('100.64.0.7'),
				browser: 'Safari/605',
				id: SessionId.make('home'),
				userId: owner
			})
		]
	})
	assert.deepStrictEqual(
		Array.map(notices, notice => [notice.id, notice.title, notice.actions, notice.except, notice.path]),
		[
			['key:anthropic', 'Anthropic key stopped working', Option.none(), Option.none(), Option.some('/')],
			['session:away', 'New sign-in on Firefox, Linux', Option.some('session'), Option.some(away), Option.some('/')]
		]
	)
})
