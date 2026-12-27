import {Array, Function, Option, String, pipe} from 'effect'

import {commentsOf, quoteOf, withoutLinks} from './content.ts'
import type {Note} from './contract.ts'

import {AUDIO_SKIPPED, STILLS_MISSING} from '#sources/document.ts'

// The note an agent reads first: what the AI wrote of the post, under its address and the owner's own words. None until it is written.
export function writtenOf(note: Note) {
	return Option.map(note.note, written =>
		pipe(
			[
				`# ${note.title}`,
				Option.getOrElse(note.url, Function.constant('')),
				...(Option.isSome(note.url) ? pipe(commentsOf(note.text), String.split('\n'), Array.map(quoteOf)) : []),
				// What the note could not be written from.
				...Array.filter([STILLS_MISSING, AUDIO_SKIPPED], warning =>
					Option.exists(note.document, String.includes(warning))
				),
				note.summary,
				written
			],
			Array.filter(String.isNonEmpty),
			Array.join('\n\n')
		)
	)
}

// A note's whole text; one not read yet answers with what was shared. The comments shared after a link was read follow it: every line past those its opening quote holds. Only that quote counts, so a comment whose words stand elsewhere in the text is still one.
export function documentOf(note: Note) {
	return Option.match(note.document, {
		onNone: () => `# ${note.title}\n\n${note.text}`,
		onSome: document => {
			if (Option.isNone(note.url)) return document
			const lines = String.split(commentsOf(note.text), '\n')
			// An older read left every link out of its opening quote. Restore the missing addresses there instead of repeating the owner's words.
			const opening = Array.headNonEmpty(String.split(document, '\n\n'))
			const quoted = String.startsWith(opening, '> ') ? opening : ''
			const count = pipe(
				Array.range(0, lines.length),
				Array.findLast(length => {
					const words = pipe(lines, Array.take(length), Array.join('\n'))
					return quoteOf(words) === quoted || quoteOf(withoutLinks(words)) === quoted
				}),
				Option.getOrElse(Function.constant(0))
			)
			return pipe(
				[
					pipe(lines, Array.take(count), Array.join('\n'), quoteOf),
					String.isEmpty(quoted) || count === 0 ? document : String.slice(document, quoted.length + 2),
					...pipe(lines, Array.drop(count), Array.map(quoteOf))
				],
				Array.filter(String.isNonEmpty),
				Array.join('\n\n')
			)
		}
	})
}
