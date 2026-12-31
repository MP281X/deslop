import {assert, it} from '@effect/vitest'

import {Array, String} from 'effect'

import {failureSummary} from './shared.ts'

it('separates the cause from a downloader’s wrapper, retries and stack', () => {
	const output = [
		'Command failed: yt-dlp --skip-download',
		'WARNING: Retrying (1/3)',
		'ERROR: [youtube] abcdef12345: Unable to download API page: curl: (60) SSL certificate problem: unable to get local issuer certificate',
		'    at fetch (request.ts:123)'
	]
	assert.strictEqual(failureSummary(Array.join(output, '\n')), 'SSL certificate verification failed')
})

it('names common causes and keeps an unfamiliar failure to its first clause', () => {
	assert.strictEqual(failureSummary('(FiberFailure) TimeoutException: timed out'), 'Connection timed out')
	assert.strictEqual(failureSummary('curl: (22) The requested URL returned error: 502'), 'HTTP 502 · Bad Gateway')
	assert.strictEqual(failureSummary('ResponseError (503 /api/notes)'), 'HTTP 503 · Service Unavailable')
	assert.strictEqual(failureSummary('Missing key\n  at ["kind"]'), 'Data in an unexpected shape')
	assert.strictEqual(failureSummary('SocketReadError: An error occurred during Read'), 'Connection closed')
	assert.strictEqual(failureSummary('SQLiteError: SQLITE_BUSY: database is locked'), 'Database is locked')
	assert.strictEqual(failureSummary('Error: Invalid archive; no index found\n    at open'), 'Invalid archive')
	assert.isAtMost(failureSummary(String.repeat('a', 500)).length, 60)
})

it('ignores a retry warning once a request has a final status and keeps counts', () => {
	assert.strictEqual(
		failureSummary('WARNING: timed out. Retrying\nERROR: HTTP Error 403: Forbidden'),
		'HTTP 403 · Forbidden'
	)
	assert.strictEqual(failureSummary('500 jobs failed to import'), '500 jobs failed to import')
	// What is data and not a sentence, or carries a credential, never becomes the cause.
	assert.strictEqual(failureSummary('{"token":"demo-value"}'), 'Operation failed')
	assert.strictEqual(failureSummary('Request failed: {"access_token": "demo-value"}'), 'Request failed')
	assert.strictEqual(failureSummary('Request to https://example.com/?key=demo-value failed'), 'Request failed')
})
