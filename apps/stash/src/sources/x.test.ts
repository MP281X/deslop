import {assert, it} from '@effect/vitest'

import {Array, Option, Schema} from 'effect'

import {FxConversation} from './contract.ts'
import {conversationExtraction, conversationPlan} from './x.ts'

function post(id: string, author: string, text: string, seconds: number) {
	return {
		author: {id: author, name: `Name ${author}`, screen_name: `user${author}`},
		created_timestamp: 1_700_000_000 + seconds,
		id,
		text
	}
}

const conversation = Schema.decodeSync(FxConversation)({
	replies: [
		{...post('2', 'a', 'A follow-up.', 2), replying_to: {status: '1'}},
		{...post('3', 'b', 'A question?', 3), likes: 4, replying_to: {status: '1'}},
		{...post('4', 'a', 'An answer.', 4), replying_to: {status: '3'}},
		{...post('5', 'c', 'Another reader.', 5), likes: 9, replying_to: {status: '1'}}
	],
	status: post('1', 'a', 'The saved post.', 1)
})

it('keeps the author’s follow-ups with the post, answers beside the question, and replies by likes', () => {
	const plan = conversationPlan(conversation, conversation.status, Option.none())
	const extraction = conversationExtraction(new URL('https://x.com/usera/status/1'), plan, [])
	assert.strictEqual(extraction.title, 'Name a on X')
	assert.strictEqual(
		extraction.text,
		Array.join(
			[
				'**Name a (@usera)**: The saved post.',
				'A follow-up.',
				"## The author's answers to readers\n\n**Name b (@userb)** wrote: A question?\nThe author answered: An answer.",
				'## Replies\n\n**Name c (@userc)**, 9 likes: Another reader.\n\n**Name b (@userb)**, 4 likes: A question?'
			],
			'\n\n'
		)
	)
})

it('shows a post’s photos without their own addresses, and keeps the links it names, another post’s video among them', () => {
	const shared = Schema.decodeSync(FxConversation)({
		status: {
			...post('1', 'a', 'The saved post. https://x.com/usera/status/1/photo/2', 1),
			media: {all: [{type: 'photo', url: 'https://pbs.twimg.com/media/one.jpg'}]},
			raw_text: {
				facets: [
					{replacement: 'https://x.com/usera/status/1/photo/1'},
					{replacement: 'https://x.com/userb/status/9/video/1?s=46'},
					{replacement: 'https://openorange.dev/docs/'}
				]
			}
		}
	})
	const plan = conversationPlan(shared, shared.status, Option.none())
	assert.strictEqual(
		conversationExtraction(new URL('https://x.com/usera/status/1'), plan, []).text,
		Array.join(
			[
				'**Name a (@usera)**: The saved post.',
				'',
				'![Photo 1 by @usera](https://pbs.twimg.com/media/one.jpg)',
				'[https://x.com/userb/status/9/video/1?s=46](https://x.com/userb/status/9/video/1?s=46)',
				'[https://openorange.dev/docs/](https://openorange.dev/docs/)'
			],
			'\n'
		)
	)
	assert.deepStrictEqual(plan.posts, ['9'])
})

it('writes a link the post’s words show whole where they show it, once', () => {
	const shared = Schema.decodeSync(FxConversation)({
		status: {
			...post(
				'1',
				'a',
				'GitHub: https://github.com/rivet-dev/open-orange and https://t.co/abc (https://a.dev/wiki/Test_(a)).',
				1
			),
			raw_text: {
				facets: [
					{replacement: 'https://github.com/rivet-dev/open-orange'},
					{replacement: 'https://openorange.dev/docs/'},
					{replacement: 'https://a.dev/wiki/Test_(a)'}
				]
			}
		}
	})
	assert.strictEqual(
		conversationExtraction(
			new URL('https://x.com/usera/status/1'),
			conversationPlan(shared, shared.status, Option.none()),
			[]
		).text,
		'**Name a (@usera)**: GitHub: [https://github.com/rivet-dev/open-orange](https://github.com/rivet-dev/open-orange) and https://t.co/abc ([https://a.dev/wiki/Test_(a)](https://a.dev/wiki/Test_%28a%29)).\n\n[https://openorange.dev/docs/](https://openorange.dev/docs/)'
	)
})
