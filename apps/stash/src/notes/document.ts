import {Array, Function, Option, String, pipe} from 'effect'

import {quoteOf} from './content.ts'
import type {Note} from './contract.ts'

import {STILLS_MISSING} from '#sources/document.ts'

// The note an agent reads first: what the AI wrote of the post, under its address and the owner's own words. None until it is written.
export function writtenOf(note: Note) {
	return Option.map(note.note, written =>
		pipe(
			[
				`# ${note.title}`,
				Option.getOrElse(note.url, Function.constant('')),
				...(Option.isSome(note.url) ? pipe(note.text, String.split('\n'), Array.map(quoteOf)) : []),
				// What the note could not be written from.
				Option.exists(note.document, String.includes(STILLS_MISSING)) ? STILLS_MISSING : '',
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
			const lines = String.split(note.text, '\n')
			return pipe(
				lines,
				Array.drop(
					pipe(
						Array.range(0, lines.length),
						Array.findLast(count => {
							const quote = quoteOf(pipe(lines, Array.take(count), Array.join('\n')))
							return String.isEmpty(quote) || String.startsWith(document, `${quote}\n\n`)
						}),
						Option.getOrElse(Function.constant(0))
					)
				),
				Array.map(quoteOf),
				Array.prepend(document),
				Array.join('\n\n')
			)
		}
	})
}
