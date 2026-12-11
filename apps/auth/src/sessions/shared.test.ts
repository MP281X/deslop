import {assert, describe, it} from '@effect/vitest'

import {Option, Schema} from 'effect'

import {SessionId} from '@deslop/runtime/shared/auth'

import {EndAsk, endId} from './screen.ts'
import {browserOf, deviceOf} from './shared.ts'

describe('session clients', () => {
	it.each([
		['iPhone Version/18.0 Mobile Safari/604.1', 'Safari'],
		['iPhone CriOS/130.0.0.0 Mobile Safari/604.1', 'Chrome'],
		['Macintosh Chrome/130.0 Safari/537.36 Edg/130.0', 'Edge'],
		['Macintosh Chrome/130.0 Safari/537.36 OPR/130.0', 'Opera'],
		['iPhone FxiOS/130.0 Mobile Safari/604.1', 'Firefox'],
		['iPhone', 'Browser'],
		['curl/8.5.0', 'Browser']
	])('identifies only the reported browser in %s', (agent, browser) => {
		assert.strictEqual(browserOf(agent), browser)
	})

	it.each([
		[
			'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
			'iPhone'
		],
		[
			'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.0.0 Mobile/15E148 Safari/604.1',
			'iPhone'
		],
		[
			'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
			'iPad'
		],
		[
			'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
			'Mac'
		],
		[
			'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
			'Android'
		],
		['Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0', 'Linux'],
		[
			'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36 OPR/115.0',
			'Windows'
		],
		['curl/8.5.0', undefined],
		['Browser', undefined]
	])('%s', (agent, client) => {
		assert.strictEqual(Option.getOrUndefined(deviceOf(agent)), client)
	})
})

it('a session’s End names the session and where it was asked, whatever the id holds', () => {
	const id = SessionId.make('a:b:c')
	assert.deepStrictEqual(
		Schema.decodeOption(EndAsk)(endId('page', id)),
		Option.some(['end:', 'page', ':', id] as const)
	)
	assert.deepStrictEqual(Schema.decodeUnknownOption(EndAsk)(`end:${id}`), Option.none())
})
