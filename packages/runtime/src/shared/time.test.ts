import {assert, it} from '@effect/vitest'

import {Array} from 'effect'

import {timeFrameLabel, timeFrameMenu} from './time.ts'

it('labels every time frame and checks only the chosen one in the menu', () => {
	assert.deepStrictEqual(Array.map(['10m', '1h', '24h', '7d', '30d'] as const, timeFrameLabel), [
		'last 10 minutes',
		'last hour',
		'last 24 hours',
		'last 7 days',
		'last 30 days'
	])
	assert.deepStrictEqual(
		timeFrameMenu('1h', frame => `range:${frame}`),
		[
			{checked: false, id: 'range:10m', label: '10m'},
			{checked: true, id: 'range:1h', label: '1h'},
			{checked: false, id: 'range:24h', label: '24h'},
			{checked: false, id: 'range:7d', label: '7d'},
			{checked: false, id: 'range:30d', label: '30d'}
		]
	)
})
