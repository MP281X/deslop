import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option} from 'effect'

import {UserId} from '@deslop/runtime/shared/auth'

import {newNote} from './changes.ts'
import {Note, NoteId} from './contract.ts'
import {articleOf, documentOf, withoutLinkQuote} from './document.ts'

const READ = {
	...newNote(
		UserId.make('github:1'),
		{id: NoteId.make('00000000-0000-4000-8000-000000000001'), text: 'https://example.com/post'},
		Option.some('https://example.com/post'),
		Option.none(),
		Option.none(),
		'link:example.com/post'
	),
	createdAt: DateTime.makeUnsafe(0),
	document: Option.some('# Post\n\n> worth a look\n\nThe body.'),
	identity: Option.some('link:example.com/post'),
	retries: 0,
	retryAt: Option.none(),
	status: 'ready' as const
}

it('shows words shared after the read once each, and none the document already holds', () => {
	assert.strictEqual(
		documentOf(
			Note.make({
				...READ,
				text: 'https://example.com/post worth a look\nsee pricing https://example.com/post\nsee pricing\nhttps://example.com/x'
			})
		),
		'# Post\n\n> worth a look\n\nThe body.\n\n> see pricing'
	)
})

it('shows a note’s own Markdown without its title, source metadata, duplicate description or agent transcript', () => {
	const note = Note.make({
		...READ,
		document: Option.some(
			Array.join(
				[
					'# Post',
					'https://example.com/post',
					'Lena Ruiz · https://example.com/lena',
					'A short summary.',
					'## The short version',
					'Some **bold** text.',
					'- One\n- Two',
					'> A quote',
					'### Transcript',
					'The agent’s transcript.',
					'![cover](https://example.com/cover.jpg)'
				],
				'\n\n'
			)
		),
		summary: 'A short summary.'
	})
	assert.strictEqual(articleOf(note), '## The short version\n\nSome **bold** text.\n\n- One\n- Two\n\n> A quote')
})

it('drops a Description heading that only opens the post’s words', () => {
	const note = Note.make({
		...READ,
		document: Option.some(
			'# A clip\n\nlena, 2026-11-21, 00:52\nhttps://example.com/clip\n\n## Description\n\nThe caption.\n\n## Chapters\n\n- [00:00] Start'
		)
	})
	assert.strictEqual(articleOf(note), 'The caption.\n\n## Chapters\n\n- [00:00] Start')
})

it('keeps inline pictures and fenced text through transcript filtering', () => {
	const article = '## Sketches\n\n![Map](picture:0)\n\n```\nline one\n\n## Transcript\n```'
	assert.strictEqual(
		articleOf(Note.make({...READ, document: Option.some(`# Post\n\n${article}\n\n## Transcript\n\nSpoken words`)})),
		article
	)
})

it('drops a lead quote of nothing but links or what their query left, and keeps one with words', () => {
	assert.strictEqual(withoutLinkQuote('> ?a=AsLs-WkH_F&s=12\n\nThe post.'), 'The post.')
	assert.strictEqual(withoutLinkQuote('> https://vm.tiktok.com/ZN8xyxVj4/\n\n# Title\n\nBody.'), '# Title\n\nBody.')
	assert.strictEqual(withoutLinkQuote('> ?s=12 https://example.com/a?b=1'), '')
	assert.strictEqual(withoutLinkQuote('> worth a look ?s=12\n\nThe post.'), '> worth a look ?s=12\n\nThe post.')
	assert.strictEqual(withoutLinkQuote('# Post\n\n> ?s=12'), '# Post\n\n> ?s=12')
})
