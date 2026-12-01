import {assert, it} from '@effect/vitest'

import {sourceSpanAttributes} from './telemetry.ts'

it('records only the host and source kind even when the URL contains credentials', () => {
	assert.deepStrictEqual(
		sourceSpanAttributes(
			new URL('https://user:password@example.com/signed-path/photo?signature=signed-query#private-fragment')
		),
		{host: 'example.com', source: 'Website'}
	)
})
