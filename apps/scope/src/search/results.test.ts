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
				'http.request.header.x-real-ip': '192.0.2.1',
				'http.request.header.x-user-name': 'alice',
				'http.response.status_code': 404,
				'url.full': url,
				'url.query': 'token=secret',
				'user-name': 'alice'
			},
			''
		),
		Option.some({'error.message': 'GET [URL]', 'http.response.status_code': 404})
	)
	assert.strictEqual(diagnosticText(`GET ${url} failed with Bearer secret`), 'GET [URL] failed with [private]')
	assert.strictEqual(
		diagnosticText('No seat for user.name=alice client.address=192.0.2.1, ask alice@example.com about effect@4.0.0'),
		'No seat for [private] [private], ask [private] about effect@4.0.0'
	)
})
