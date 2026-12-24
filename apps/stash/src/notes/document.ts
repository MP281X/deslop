import {Array, Function, Option, String, pipe} from 'effect'

import {quoteOf} from './content.ts'
import type {Note} from './contract.ts'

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
