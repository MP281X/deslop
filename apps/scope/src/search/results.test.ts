import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {attributesFlat} from './results.ts'

import {diagnosticText} from '#telemetry/shared.ts'

it('keeps safe span metadata without passing along HTTP credentials or query values', () => {
	const url = 'https://user:secret@example.com/a(b)?token=secret'
	assert.deepStrictEqual(
		attributesFlat(
			{
				'error.message': `GET ${url}`,
				'http.request.header.authorization': 'Basic secret',
				'http.response.status_code': 404,
				'url.full': url,
				'url.query': 'token=secret'
			},
			'',
			{failedSpan: true}
		),
		Option.some({'error.message': 'GET [URL]', 'http.response.status_code': 404})
	)
	assert.strictEqual(diagnosticText(`GET ${url} failed with Bearer secret`), 'GET [URL] failed with [credential]')
})
