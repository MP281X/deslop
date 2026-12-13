import {assert, it} from '@effect/vitest'

import {readingBlocks} from './mcp-app.ts'

it('reads saved Markdown as plain text blocks, naming pictures and keeping only link words', () => {
	assert.deepStrictEqual(
		readingBlocks('# Title\n\nSee [the docs](https://example.com) and ![chart](picture:2).\n\n\n<b>raw</b>\n\n   '),
		[
			{heading: true, text: 'Title'},
			{heading: false, text: 'See the docs and [picture].'},
			{heading: false, text: '<b>raw</b>'}
		]
	)
})
