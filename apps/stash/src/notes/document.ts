import {Array, Function, Option, String, pipe} from 'effect'

import type {Note} from './contract.ts'

// A note's whole text; one not read whole yet answers with the texts Stash had saved.
export function documentOf(note: Note) {
	return Option.getOrElse(note.document, () =>
		pipe(
			[
				`# ${note.title}`,
				Option.getOrElse(note.body, Function.constant('')),
				note.content,
				Option.match(note.transcript, {onNone: Function.constant(''), onSome: text => `## Transcript\n\n${text}`}),
				String.isEmpty(note.content) ? note.text : ''
			],
			Array.filter(String.isNonEmpty),
			Array.join('\n\n')
		)
	)
}
