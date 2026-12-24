import {assert, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {Tile, TileId} from '@deslop/components/wall'
import {SessionId} from '@deslop/runtime/shared/auth'

import {NewSession, RefusedKey, gatewayNotices} from './notifications.ts'

const NOTHING = {apps: [], keys: [], sessions: []}

it('tells of each app the wall shows as odd, and opens its tile', () => {
	const odd = {
		cause: Option.some('$4.00 today'),
		facts: [],
		figure: '40×',
		health: 'odd',
		hours: [],
		id: TileId.make('stash'),
		name: 'Stash',
		words: 'its usual'
	} as const
	const notices = gatewayNotices({...NOTHING, apps: [Tile.make(odd), Tile.make({...odd, health: 'fine'})]})
	assert.deepStrictEqual(
		Array.map(notices, notice => [notice.body, notice.path]),
		[['$4.00 today · 40× its usual', Option.some('/?tile=stash')]]
	)
})

it('tells a payer of a refused key, and of a sign-in from outside the tailnet but not to the phone that made it', () => {
	const away = SessionId.make('away')
	const notices = gatewayNotices({
		...NOTHING,
		keys: [RefusedKey.make({provider: 'anthropic'})],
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
		Array.map(notices, notice => [notice.id, notice.title, notice.actions, notice.except, notice.path]),
		[
			[
				'key:anthropic',
				'Anthropic key stopped working',
				Option.none(),
				Option.none(),
				Option.some('/?tile=key_anthropic')
			],
			[
				'session:away',
				'New sign-in on Firefox, Linux',
				Option.some('session'),
				Option.some(away),
				Option.some('/?tile=away')
			]
		]
	)
})
