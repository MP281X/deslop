import {assert, it} from '@effect/vitest'

import {DateTime, Option} from 'effect'

import {UserId} from '@deslop/runtime/shared/auth'

import {changeNote, newNote} from './changes.ts'
import {Note, NoteChange, NoteChangeResult, NoteId} from './contract.ts'

const USER = UserId.make('github:1')
const CAPTURE = {id: NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c01'), text: 'lentils cumin'}
const NOTE = Note.make({
	...newNote(USER, CAPTURE, Option.none(), Option.none(), Option.none()),
	createdAt: DateTime.makeUnsafe(0)
})

it('uses a shared comment as the title and an uploaded photo as its preview', () => {
	const link = newNote(
		USER,
		{...CAPTURE, text: '  Read this https://example.com/article  '},
		Option.some('https://example.com/article'),
		Option.none(),
		Option.none()
	)
	assert.deepStrictEqual([link.title, link.text], ['Read this', 'Read this https://example.com/article'])
	assert.deepStrictEqual(
		newNote(USER, CAPTURE, Option.none(), Option.some('image/jpeg'), Option.none()).image,
		Option.some('image/jpeg')
	)
})

it('merges new words from another share while a retried capture stays unchanged', () => {
	const shared = changeNote(
		NOTE,
		NoteChange.cases.share.make({
			capture: {id: NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c02'), text: 'CUMIN soup'},
			location: Option.none()
		})
	)
	if (!NoteChangeResult.isAnyOf(['Changed'])(shared)) return assert.fail('Expected a changed note')
	assert.strictEqual(shared.note.text, 'lentils cumin\nsoup')
	assert.strictEqual(
		changeNote(NOTE, NoteChange.cases.share.make({capture: CAPTURE, location: Option.none()}))._tag,
		'Unchanged'
	)
})

it('starts a failed note over for whoever asked and publishes the note read whole', () => {
	const failed = changeNote(NOTE, NoteChange.cases.fail.make({issue: 'Offline'}))
	if (!NoteChangeResult.isAnyOf(['Changed'])(failed)) return assert.fail('Expected a failed note')
	const other = UserId.make('github:2')
	const retried = changeNote(
		Note.make({...failed.note, transcript: Option.some('Recovered words.')}),
		NoteChange.cases.retry.make({requester: other})
	)
	if (!NoteChangeResult.isAnyOf(['Changed'])(retried)) return assert.fail('Expected a retry')
	assert.deepStrictEqual(
		[retried.note.status, retried.note.issue, retried.note.requester, retried.note.transcript],
		['organizing', Option.none(), other, Option.some('Recovered words.')]
	)
	const ready = changeNote(
		Note.make(retried.note),
		NoteChange.cases.read.make({
			author: Option.none(),
			document: '# Soup',
			lessons: [],
			readAt: DateTime.makeUnsafe(1),
			summary: 'Lentil soup',
			title: 'Soup'
		})
	)
	if (!NoteChangeResult.isAnyOf(['Changed'])(ready)) return assert.fail('Expected a read note')
	assert.deepStrictEqual(
		[ready.note.status, ready.note.title, ready.note.summary, ready.note.document, ready.note.transcript],
		['ready', 'Soup', 'Lentil soup', Option.some('# Soup'), Option.none()]
	)
})

function emptied(note: Note) {
	const result = changeNote(note, NoteChange.cases.empty.make({}))
	if (!NoteChangeResult.isAnyOf(['Changed'])(result)) return assert.fail('Expected a failed note')
	return result.note
}

it('says a note with a file has nothing to read in the file, a link nothing at the link, and keeps a cause already found', () => {
	const created = {createdAt: DateTime.makeUnsafe(0)}
	const file = Note.make({
		...newNote(USER, CAPTURE, Option.none(), Option.some('image/jpeg'), Option.none()),
		...created
	})
	const link = Note.make({
		...newNote(USER, CAPTURE, Option.some('https://example.com/article'), Option.none(), Option.none()),
		...created
	})
	const explained = changeNote(file, NoteChange.cases.issue.make({issue: 'The photo could not be decoded'}))
	if (!NoteChangeResult.isAnyOf(['Changed'])(explained)) return assert.fail('Expected an explained note')
	assert.deepStrictEqual(
		[emptied(file).issue, emptied(link).issue, emptied(Note.make(explained.note)).issue],
		[
			Option.some('Nothing to read in this file.'),
			Option.some('Nothing to read at this link.'),
			Option.some('The photo could not be decoded')
		]
	)
})
