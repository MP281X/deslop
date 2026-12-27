import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {newNote, wordsWith} from './changes.ts'
import {NoteId} from './contract.ts'

it('uses a shared comment as the title', () => {
	const link = newNote(
		{id: NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c01'), text: '  Read this https://example.com/article  '},
		Option.some('https://example.com/article'),
		Option.none(),
		'link:https://example.com/article'
	)
	assert.deepStrictEqual([link.title, link.text], ['Read this', 'Read this https://example.com/article'])
})

it('keeps another share’s comment as written, once', () => {
	assert.deepStrictEqual(wordsWith('lentils cumin', 'CUMIN soup'), Option.some('lentils cumin\nCUMIN soup'))
	const both = 'lentils cumin\nCUMIN soup'
	assert.deepStrictEqual(wordsWith(both, 'do not publish'), Option.some(`${both}\ndo not publish`))
	for (const known of ['  CUMIN\r\nsoup ', 'lentils cumin', '']) assert.isTrue(Option.isNone(wordsWith(both, known)))
})

it('takes the title from the first address and keeps distinct addresses as words', () => {
	const first = 'https://x.com/u/status/1'
	const second = 'https://example.com/other'
	const text = `${first} ${second}`
	const link = newNote(
		{id: NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c01'), text},
		Option.some(first),
		Option.none(),
		'post:x:1'
	)
	assert.strictEqual(link.title, first)
	assert.deepStrictEqual(wordsWith(first, text), Option.some(`${first}\n${second}`))
	assert.deepStrictEqual(wordsWith(first, `${first}\n${first}?s=46`), Option.none())
	assert.deepStrictEqual(wordsWith(text, `${text}\n${first}?s=46`), Option.none())
})
