import {assert, it} from '@effect/vitest'

import {Array, Option, String} from 'effect'

import {failureSummary} from './shared.ts'

it('separates the cause from a downloader’s wrapper, retries and stack', () => {
	const output = [
		'Command failed: yt-dlp --skip-download',
		'WARNING: Retrying (1/3)',
		'ERROR: [youtube] abcdef12345: Unable to download API page: curl: (60) SSL certificate problem: unable to get local issuer certificate',
		'    at fetch (request.ts:123)'
	]
	assert.deepStrictEqual(failureSummary(Array.join(output, '\n')), {
		detail: Option.some('yt-dlp: Unable to download API page · Missing issuer · curl 60'),
		headline: 'SSL certificate verification failed'
	})
})

it('names common causes and keeps an unfamiliar failure to its first clause', () => {
	assert.strictEqual(failureSummary('(FiberFailure) TimeoutException: timed out').headline, 'Connection timed out')
	assert.strictEqual(
		failureSummary('curl: (22) The requested URL returned error: 502').headline,
		'HTTP 502 from upstream'
	)
	assert.strictEqual(failureSummary('SQLiteError: SQLITE_BUSY: database is locked').headline, 'Database is locked')
	assert.deepStrictEqual(failureSummary('Error: Invalid archive; no index found\n    at open'), {
		detail: Option.some('no index found'),
		headline: 'Invalid archive'
	})
	assert.isAtMost(failureSummary(String.repeat('a', 500)).headline.length, 60)
})
