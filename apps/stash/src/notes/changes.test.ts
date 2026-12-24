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
