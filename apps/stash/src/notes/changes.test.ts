import {assert, it} from '@effect/vitest'

import {DateTime, Option} from 'effect'

import {UserId} from '@deslop/runtime/shared/auth'

import {changeNote, newNote} from './changes.ts'
import {Capture, Note, NoteChange, NoteChangeResult, NoteId} from './contract.ts'

const USER = UserId.make('github:1')
const CAPTURE = Capture.make({id: NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c01'), text: 'lentils cumin'})
const NOTE = Note.make({
	...newNote(USER, CAPTURE, Option.none(), Option.none(), Option.none(), 'text:lentils cumin'),
	createdAt: DateTime.makeUnsafe(0),
	deleteAt: Option.none(),
	identity: Option.some('text:lentils cumin'),
	retries: 0,
	retryAt: Option.none(),
	savedAgainAs: Option.none()
})

it('uses a shared comment as the title and an uploaded photo as its preview', () => {
	const link = newNote(
		USER,
		{id: CAPTURE.id, text: '  Read this https://example.com/article  '},
		Option.some('https://example.com/article'),
		Option.none(),
		Option.none(),
		'link:https://example.com/article'
	)
	assert.deepStrictEqual([link.title, link.text], ['Read this', 'Read this https://example.com/article'])
	assert.deepStrictEqual(
		newNote(USER, CAPTURE, Option.none(), Option.some('image/jpeg'), Option.none(), 'image:00').image,
		Option.some('image/jpeg')
	)
})

it('keeps another share’s comment as written, once, while a retried capture stays unchanged', () => {
	const shared = changeNote(
		NOTE,
		NoteChange.cases.share.make({
			capture: Capture.make({id: NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c02'), text: 'CUMIN soup'}),
			location: Option.none()
		})
	)
	if (!NoteChangeResult.isAnyOf(['Changed'])(shared)) return assert.fail('Expected a changed note')
	assert.strictEqual(shared.note.text, 'lentils cumin\nCUMIN soup')
	const negated = changeNote(
		Note.make(shared.note),
		NoteChange.cases.share.make({
			capture: Capture.make({id: NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c03'), text: 'do not publish'}),
			location: Option.none()
		})
	)
	if (!NoteChangeResult.isAnyOf(['Changed'])(negated)) return assert.fail('Expected a changed note')
	assert.strictEqual(negated.note.text, 'lentils cumin\nCUMIN soup\ndo not publish')
	assert.strictEqual(
		changeNote(
			Note.make(negated.note),
			NoteChange.cases.share.make({
				capture: Capture.make({id: NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c04'), text: '  CUMIN\r\nsoup '}),
				location: Option.none()
			})
		)._tag,
		'Unchanged'
	)
	assert.strictEqual(
		changeNote(NOTE, NoteChange.cases.share.make({capture: CAPTURE, location: Option.none()}))._tag,
		'Unchanged'
	)
})

it('starts a failed note over for whoever asked and publishes the note read whole', () => {
	const failed = changeNote(NOTE, NoteChange.cases.fail.make({failure: 'Transient', issue: 'Offline'}))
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
