import {assert, it} from '@effect/vitest'

import {Array, HashSet, Option, Struct, pipe} from 'effect'

import {NoteId} from './contract.ts'
import {
	captureKey,
	captureTarget,
	captureUrl,
	imageKey,
	inlineRuns,
	linkKey,
	markdownBlocks,
	namesLink,
	openTarget,
	pictureGroups,
	picturesOf
} from './shared.ts'

const OWNER = {id: NoteId.make('00000000-0000-4000-8000-000000000001'), picture: Option.none<string>()}

function wordsOf(runs: ReturnType<typeof inlineRuns>) {
	return pipe(runs, Array.map(Struct.get('text')), Array.join(''))
}

it('opens the exact saved target independently of the link used to join notes', () => {
	const first = 'https://youtu.be/USeyDcWyVCc?t=90'
	const later = 'https://m.youtube.com/watch?v=USeyDcWyVCc&t=180#chapter'
	const selected = 'https://example.com/read?q=a%20b&z=%2B#here'
	assert.strictEqual(captureUrl(first), captureUrl(later))
	assert.strictEqual(captureTarget(first), first)
	assert.strictEqual(captureUrl(selected), 'https://example.com/read?q=a%20b&z=%2B')
	assert.strictEqual(captureTarget(later), later)
	assert.strictEqual(captureTarget(`Clip this: (${selected})`), selected)
	assert.deepStrictEqual(
		openTarget({openUrl: Option.some(selected), url: Option.some('https://example.com/read')}),
		Option.some(selected)
	)
	assert.deepStrictEqual(openTarget({openUrl: Option.none(), url: Option.some(first)}), Option.some(first))
	assert.deepStrictEqual(openTarget({openUrl: Option.some('file:///etc/passwd'), url: Option.none()}), Option.none())
})

it('names one post, link, text or photo the same however it was shared, and keeps other pages apart', () => {
	const same = [
		['https://x.com/alias/status/123', 'https://twitter.com/other/status/123?s=20', 'https://x.com/i/web/status/123'],
		[
			'https://emilkowal.ski/ui/building-a-drawer-component?utm_source=share',
			'Read https://emilkowal.ski/ui/building-a-drawer-component#snap.'
		],
		['https://www.youtube.com/watch?v=abcd1234567', 'https://youtu.be/abcd1234567'],
		[
			'https://open.spotify.com/track/1?si=a',
			'https://open.spotify.com/track/1?si=b',
			'https://open.spotify.com/track/1'
		],
		['Revisit this idea', '  Revisit this idea\r\n']
	]
	for (const group of same) {
		assert.strictEqual(HashSet.size(HashSet.fromIterable(Array.map(group, captureKey))), 1, group[0])
	}
	const apart = [
		'https://x.com/search?q=type',
		'https://x.com/search?q=color',
		'https://example.org/#/a',
		'https://example.org/#/b',
		'https://example.org/#!/c',
		'https://x.com/alias/status/124',
		'https://example.org/a',
		'https://example.org/a!',
		'https://example.org/a?si=2',
		'https://youtube.com/results?v=abcd1234567',
		'https://youtube.com/watch?v=abcd1234567',
		'https://example.org/page?rev=1',
		'https://example.org/page?rev=2',
		'Revisit this idea!',
		'revisit this idea'
	]
	assert.strictEqual(HashSet.size(HashSet.fromIterable(Array.map(apart, captureKey))), apart.length)
	assert.strictEqual(captureKey('https://x.com/alias/status/123'), linkKey('https://x.com/alias/status/123'))
	assert.notStrictEqual(imageKey('00'), captureKey('00'))
})

it('reads saved Markdown as styled text and blocks, keeping the labels of untrusted images', () => {
	assert.deepStrictEqual(
		markdownBlocks(
			'## The short version\n\nA paragraph.\n\n- One\n- Two\n\n> Quoted\n\n```\nconst x = 1\n```\n\n![cover](https://example.com/x.jpg)'
		),
		[
			{items: [], kind: 'heading', level: 2, text: 'The short version'},
			{items: [], kind: 'paragraph', level: 0, text: 'A paragraph.'},
			{items: ['One', 'Two'], kind: 'list', level: 0, text: ''},
			{items: [], kind: 'quote', level: 0, text: 'Quoted'},
			{items: [], kind: 'code', level: 0, text: 'const x = 1'},
			{items: [], kind: 'paragraph', level: 0, text: '![cover](https://example.com/x.jpg)'}
		]
	)
	assert.strictEqual(
		wordsOf(inlineRuns('Read [the note](https://example.com) with **bold** and `code` and ![picture](x).', OWNER)),
		'Read the note with bold and code and picture.'
	)
})

it('reads a caption that flattened its list as its lead, its items and its hashtags', () => {
	assert.deepStrictEqual(
		markdownBlocks(
			'5 libraries (Part 3): * Liquid Logo: chrome. * vgpu: WebGPU. * React Three Fiber: start here. #vibecoding #threejs'
		),
		[
			{items: [], kind: 'paragraph', level: 0, text: '5 libraries (Part 3):'},
			{
				items: ['Liquid Logo: chrome.', 'vgpu: WebGPU.', 'React Three Fiber: start here.'],
				kind: 'list',
				level: 0,
				text: ''
			},
			{items: [], kind: 'paragraph', level: 0, text: '#vibecoding #threejs'}
		]
	)
	assert.deepStrictEqual(markdownBlocks('Steps:\n- One\n  still one\n• Two\nThanks'), [
		{items: [], kind: 'paragraph', level: 0, text: 'Steps:'},
		{items: ['One still one', 'Two'], kind: 'list', level: 0, text: ''},
		{items: [], kind: 'paragraph', level: 0, text: 'Thanks'}
	])
	assert.deepStrictEqual(markdownBlocks('Price 2 * 3 is six.'), [
		{items: [], kind: 'paragraph', level: 0, text: 'Price 2 * 3 is six.'}
	])
	assert.strictEqual(
		wordsOf(inlineRuns('Use * this * and snake_case_name, *not* _that_.', OWNER)),
		'Use * this * and snake_case_name, not that.'
	)
})

it('only activates web links without credentials and resolves pictures against the save and its revision', () => {
	const id = NoteId.make('00000000-0000-4000-8000-000000000001')
	const owner = {id, picture: Option.some(`/api/notes/${id}/pictures/0?v=.read-A1`)}
	assert.deepStrictEqual(markdownBlocks('![Cover](picture:0)', {owner}), [])
	const runs = inlineRuns(
		'See [a page](https://example.com/p#part), http://example.com. ![Map](picture:2) [no](javascript:bad) [no](https://user@example.com) ![Hidden](https://example.com/pixel) ![Bad](picture:../0)',
		owner
	)
	assert.deepStrictEqual(Array.getSomes(Array.map(runs, Struct.get('href'))), [
		'https://example.com/p#part',
		'http://example.com'
	])
	assert.deepStrictEqual(Array.getSomes(Array.map(runs, Struct.get('image'))), [
		{alt: 'Map', size: Option.none(), src: `/api/notes/${id}/pictures/2?v=.read-A1`}
	])
	assert.strictEqual(wordsOf(runs), 'See a page, http://example.com.  no no Hidden Bad')
})

it('preserves fenced code and separates adjacent headings, lists and quotes', () => {
	const blocks = markdownBlocks(
		'## Places\n1. Marseille\n2. Paris\n> Start here\n\n---\n\n```js\nconst n=1\n\n## Transcript\n```'
	)
	assert.deepStrictEqual(Array.map(blocks, Struct.get('kind')), ['heading', 'ordered', 'quote', 'rule', 'code'])
	assert.strictEqual(blocks[4]?.text, 'const n=1\n\n## Transcript')
})

it('keeps the note’s own picture in a grid it stands in, and leaves it where it stands alone', () => {
	const owner = {...OWNER, picture: Option.some(`/api/notes/${OWNER.id}/pictures/0`)}
	function sources(text: string) {
		return Array.map(pictureGroups(text, owner), group => Array.map(group.pictures, Struct.get('src')))
	}
	assert.deepStrictEqual(sources('![A](picture:0)\n![B](picture:1)'), [
		[`/api/notes/${OWNER.id}/pictures/0`, `/api/notes/${OWNER.id}/pictures/1`]
	])
	assert.deepStrictEqual(sources('![A](picture:0)'), [])
	// Photos each set apart by a blank line still read as one grid.
	assert.deepStrictEqual(
		Array.map(markdownBlocks('![A](picture:0)\n\n![B](picture:1)\n\nWords.', {owner}), Struct.get('kind')),
		['paragraph', 'paragraph']
	)
	const captioned = Array.map(markdownBlocks('![A](picture:0)\n\n![B](picture:1)\nPhoto by Alice.', {owner}), block =>
		block.kind === 'paragraph' ? sources(block.text) : []
	)
	assert.deepStrictEqual(captioned, [[[`/api/notes/${OWNER.id}/pictures/0`, `/api/notes/${OWNER.id}/pictures/1`], []]])
	// The viewer turns through what the words show, never an example in code.
	assert.deepStrictEqual(
		Array.map(picturesOf('![C](picture:2)\n\n```\n![B](picture:1)\n```', owner), Struct.get('src')),
		[`/api/notes/${OWNER.id}/pictures/2`]
	)
})

it('names a link only where the words show it whole, its own closing parenthesis included', () => {
	assert.isTrue(namesLink('See https://example.org/doc.', 'https://example.org/doc'))
	assert.isTrue(namesLink('(https://example.org/wiki/Test_(a))', 'https://example.org/wiki/Test_(a)'))
	assert.isFalse(namesLink('https://example.org/wiki/Test_(a)', 'https://example.org/wiki/Test_(a'))
	assert.isFalse(namesLink('https://example.org/docs/more', 'https://example.org/doc'))
	assert.isTrue(namesLink('Read “https://a.dev/path”', 'https://a.dev/path'))
})
