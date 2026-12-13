import {assert, it} from '@effect/vitest'

import {DateTime, Option} from 'effect'

import {UserId} from '@deslop/runtime/shared/auth'

import {newNote} from './changes.ts'
import {Note, NoteId} from './contract.ts'
import {documentOf} from './document.ts'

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
