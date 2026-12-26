import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {browserOf, deviceOf} from './shared.ts'

it.each([
	['iPhone; CPU iPhone OS 18_0 like Mac OS X Version/18.0 Safari/604.1', 'iPhone', 'Safari'],
	['iPad; CPU OS 18_0 like Mac OS X CriOS/130.0 Safari/604.1', 'iPad', 'Chrome'],
	['iPhone FxiOS/130.0 Safari/604.1', 'iPhone', 'Firefox'],
	['Macintosh; Intel Mac OS X 10_15_7 Chrome/130.0 Safari/537.36 Edg/130.0', 'Mac', 'Edge'],
	['Linux; Android 14; Pixel 8 Chrome/130.0 Mobile Safari/537.36', 'Android', 'Chrome'],
	['X11; Linux x86_64; rv:132.0 Gecko/20100101 Firefox/132.0', 'Linux', 'Firefox'],
	['Windows NT 10.0; Win64; x64 Chrome/130.0 Safari/537.36 OPR/115.0', 'Windows', 'Opera'],
	['iPhone', 'iPhone', undefined],
	['curl/8.5.0', undefined, undefined]
])('%s', (agent, device, browser) => {
	assert.strictEqual(Option.getOrUndefined(deviceOf(agent))?.name, device)
	assert.strictEqual(Option.getOrUndefined(browserOf(agent))?.name, browser)
})
