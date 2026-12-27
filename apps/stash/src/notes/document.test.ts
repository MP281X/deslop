import {assert, it} from '@effect/vitest'

import {DateTime, Option} from 'effect'

import {newNote} from './changes.ts'
import {Note, NoteId} from './contract.ts'
import {documentOf, writtenOf} from './document.ts'

const DOCUMENT = '> do not publish\n\n# Post\n\nThe body, worth a look.'
const READ = {
	...newNote(
		{id: NoteId.make('00000000-0000-4000-8000-000000000001'), text: 'https://example.com/post'},
		Option.some('https://example.com/post'),
		Option.none(),
		'link:example.com/post'
	),
	createdAt: DateTime.makeUnsafe(0),
	document: Option.some(DOCUMENT),
	identity: Option.some('link:example.com/post'),
	retries: 0,
	retryAt: Option.none(),
	status: 'ready' as const
}

function shown(text: string, fields: Partial<Note> = {}) {
	return documentOf(Note.make({...READ, text, ...fields}))
}

it('shows every comment shared after the read, also one whose words the document has elsewhere', () => {
	const link = 'https://example.com/post'
	assert.strictEqual(shown(`do not publish ${link}`), DOCUMENT)
	assert.strictEqual(shown(`do not\n${link} publish`), DOCUMENT)
	assert.strictEqual(
		shown(`do not publish ${link}\npublish\nworth a look`),
		`${DOCUMENT}\n\n> publish\n\n> worth a look`
	)
	// A read since then quotes them all.
	const again = '> do not publish publish\n\n# Post'
	assert.strictEqual(shown(`do not publish ${link}\npublish`, {document: Option.some(again)}), again)
	// Shared without words at first.
	assert.strictEqual(
		shown(`${link}\nThe body`, {document: Option.some('# Post\n\nThe body.')}),
		'# Post\n\nThe body.\n\n> The body'
	)
})

it('answers an agent with the note under its address and the owner’s words, and says which stills it lacks', () => {
	const missing = '_The stills of this video are missing: they could not be fetched._'
	const note = Note.make({
		...READ,
		document: Option.some(`# Post\n\n${missing}\n\nWords`),
		note: Option.some('## Facts'),
		summary: 'One sentence.',
		text: 'for the shop https://example.com/post',
		title: 'Post'
	})
	assert.deepStrictEqual(
		writtenOf(note),
		Option.some(`# Post\n\nhttps://example.com/post\n\n> for the shop\n\n${missing}\n\nOne sentence.\n\n## Facts`)
	)
	assert.deepStrictEqual(writtenOf(Note.make(READ)), Option.none())
})

it('keeps extra addresses in the opening quote without repeating an earlier comment', () => {
	const text = 'Look https://example.com/post and https://example.com/other'
	const expected = '> Look and https://example.com/other\n\n# Post'
	for (const document of ['> Look and\n\n# Post', expected]) {
		assert.strictEqual(shown(text, {document: Option.some(document)}), expected)
	}
})
