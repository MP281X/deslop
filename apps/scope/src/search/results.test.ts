import {assert, it} from '@effect/vitest'

import {DateTime, Option, Struct} from 'effect'

import {attributesFlat, logRow} from './results.ts'

import {Log, LogId, ServiceName} from '#telemetry/contract.ts'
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
				inputTokens: 12,
				'url.full': url,
				'url.query': 'token=secret',
				'user-name': 'alice'
			},
			''
		),
		// How many tokens a model used is a count, not a credential.
		Option.some({'error.message': 'GET [URL]', 'http.response.status_code': 404, inputTokens: 12})
	)
	assert.strictEqual(diagnosticText(`GET ${url} failed with Bearer secret`), 'GET [URL] failed with [private]')
	assert.strictEqual(
		diagnosticText('No seat for user.name=alice client.address=192.0.2.1, ask alice@example.com about effect@4.0.0'),
		'No seat for [private] [private], ask [private] about effect@4.0.0'
	)
})

it('cuts a long log line and its long attributes, never in the middle of a character', () => {
	const row = logRow(
		Log.make({
			attributes: {count: 12_345, note: 'abcd'},
			id: LogId.make(1),
			message: 'ab😀',
			receivedAt: DateTime.makeUnsafe(0),
			runtime: 'server',
			service: ServiceName.make('trips'),
			severity: 9,
			spanId: Option.none(),
			time: DateTime.makeUnsafe(0),
			traceId: Option.none(),
			version: Option.none()
		}),
		3
	)
	assert.deepStrictEqual(Struct.pick(row, ['attrs', 'message']), {
		attrs: Option.some({count: 12_345, note: 'abc…'}),
		message: 'ab…'
	})
})
