import {Array, Option, String, pipe} from 'effect'

import {commentOf} from './content.ts'
import type {Note} from './contract.ts'

// A note's whole text; one not read yet answers with what was shared. The owner's own lines the text does not hold yet, such as words a repeat share brought after its read, follow it once each, without their links.
export function documentOf(note: Note) {
	const shown = Option.getOrElse(note.document, () => `# ${note.title}\n\n${note.text}`)
	const held = commentOf(shown)
	return pipe(
		note.text,
		String.split('\n'),
		Array.map(commentOf),
		Array.filter(words => String.isNonEmpty(words) && !String.includes(held, words)),
		Array.dedupe,
		Array.map(words => `> ${words}`),
		Array.prepend(shown),
		Array.join('\n\n')
	)
}
