import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, pipe} from 'effect'

import {UserId} from '@deslop/runtime/shared/auth'

import {newNote} from './changes.ts'
import {Note, NoteId} from './contract.ts'
import {articleOf, documentOf, withoutLinkQuote, withoutMediaLinks, withoutRepeatedLinks} from './document.ts'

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
	deleteAt: Option.none(),
	document: Option.some('# Post\n\n> worth a look\n\nThe body.'),
	identity: Option.some('link:example.com/post'),
	retries: 0,
	retryAt: Option.none(),
	savedAgainAs: Option.none(),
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
	const shared = {text: 'https://x.com/a/status/1?s=12', url: 'https://x.com/a/status/1'}
	assert.strictEqual(withoutLinkQuote('> ?s=12\n\nThe post.', shared), 'The post.')
	assert.strictEqual(
		withoutLinkQuote('> https://vm.tiktok.com/ZN8xyxVj4/\n\n# Title\n\nBody.', {
			text: 'https://vm.tiktok.com/ZN8xyxVj4/',
			url: 'https://www.tiktok.com/@a/video/1'
		}),
		'# Title\n\nBody.'
	)
	assert.strictEqual(withoutLinkQuote('> ?s=12', shared), '')
	// Words of the owner's stay, even a lone question mark, and so does a quote these shared words did not make.
	const asked = {text: '? https://x.com/a/status/1', url: 'https://x.com/a/status/1'}
	assert.strictEqual(withoutLinkQuote('> ?\n\nIs this real?', asked), '> ?\n\nIs this real?')
	assert.strictEqual(withoutLinkQuote('> ?why\n\nThe post.', shared), '> ?why\n\nThe post.')
	assert.strictEqual(withoutLinkQuote('> ?s=12x\n\nThe post.', shared), '> ?s=12x\n\nThe post.')
	assert.strictEqual(withoutLinkQuote('# Post\n\n> ?s=12', shared), '# Post\n\n> ?s=12')
})

it('drops the lines linking a post’s own photo or video by its address, and keeps another post’s, words, real links, bylines and code', () => {
	const photo = 'https://x.com/a/status/1/photo/1'
	const video = 'https://twitter.com/A/status/2/video/1?s=46'
	const renamed = 'https://x.com/old/status/7/photo/1'
	const other = 'https://x.com/c/status/9/video/1'
	const kept = [
		'Name · https://x.com/a/status/1',
		'**Name (@a)**: The post.',
		'![Photo 1 by @a](picture:0)',
		'Renamed · https://x.com/new/status/7',
		'**Renamed (@new)**: Their post.',
		'**Reader (@b)**: A reply.',
		`[${other}](${other})`,
		`**Name (@a)**: More. ${photo}`,
		'[https://openorange.dev/docs/](https://openorange.dev/docs/)',
		`[the photo](${photo})`,
		`- ${photo}`,
		`\`\`\`sh\n~~~\n[${photo}](${photo})\n\n[${photo}](${photo})\n\`\`\``,
		''
	]
	assert.strictEqual(
		withoutMediaLinks(
			Array.join(
				[
					...Array.take(kept, 2),
					`![Photo 1 by @a](picture:0)\n[${photo}](${photo})\n[${video}](${video})`,
					`[${video}](${video})  \r`,
					...pipe(kept, Array.drop(3), Array.take(2)),
					`[${renamed}](${renamed})`,
					...Array.drop(kept, 5)
				],
				'\n\n'
			),
			'https://x.com/a/status/1'
		),
		Array.join(kept, '\n\n')
	)
	const untouched = '# Post\n\n  Indented, see https://x.com/a/status/1 and https://x.com/a/status/1/photos.'
	assert.strictEqual(withoutMediaLinks(untouched, ''), untouched)
})

it('drops a link line its post’s words already show whole, and keeps a shortened one, another post’s, a new link and code', () => {
	const docs = 'https://openorange.dev/docs/'
	const kept = [
		`**Name (@a)**: Get started: ${docs}.`,
		'![Photo 1 by @a](picture:0)',
		'[https://t.co/abc](https://t.co/abc)',
		'[https://example.com/new](https://example.com/new)',
		`**Reader (@b)**: A reply.`,
		`[${docs}](${docs})`,
		`\`\`\`\n${docs}\n[${docs}](${docs})\n\`\`\``,
		'## Linked page',
		`[${docs}](${docs})`
	]
	assert.strictEqual(
		withoutRepeatedLinks(Array.join([...Array.take(kept, 2), `[${docs}](${docs})`, ...Array.drop(kept, 2)], '\n\n')),
		Array.join(kept, '\n\n')
	)
	// A link right under the words, on the next line, goes the same way.
	assert.strictEqual(withoutRepeatedLinks(`**N (@a)**: Words ${docs}\n[${docs}](${docs})`), `**N (@a)**: Words ${docs}`)
	// A page's own lines are no post's: its source line names the address the reader then hides.
	const page = `## A page\n\na.dev · ${docs}\n\n[${docs}](${docs})`
	assert.strictEqual(withoutRepeatedLinks(page), page)
})
