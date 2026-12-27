import {Array, Function, HashSet, Option, String, pipe} from 'effect'

import {commentsOf, withoutLinks} from './content.ts'
import type {FileType, Note, NoteId} from './contract.ts'
import {captureTarget, plainText, siteOf, sourceOf} from './shared.ts'

// The note's words with a later share's comment, or none where it says nothing new. A comment is kept as it was written, once; dropping the words a note already has could turn `not final` and `do not publish` into `do publish`.
export function wordsWith(text: string, shared: string) {
	const comment = plainText(commentsOf(shared))
	const words = commentsOf(text)
	const known = pipe(words, String.split('\n'), Array.append(words), Array.map(plainText), HashSet.fromIterable)
	return String.isEmpty(comment) || HashSet.has(known, comment) ? Option.none() : Option.some(`${text}\n${comment}`)
}

export function newNote(
	// A photo arrives without words, so its note starts from no capture text.
	input: {readonly id: NoteId; readonly text: string},
	url: Option.Option<string>,
	file: Option.Option<FileType>,
	identity: string
) {
	return {
		author: Option.none(),
		document: Option.none(),
		failure: Option.none(),
		file,
		id: input.id,
		identity,
		issue: Option.none(),
		lessons: Option.none(),
		note: Option.none(),
		openUrl: Option.fromUndefinedOr(captureTarget(input.text)),
		site: Option.map(url, siteOf),
		source: Option.match(url, {onNone: Function.constant('Note' as const), onSome: sourceOf}),
		status: 'organizing' as const,
		summary: '',
		text: String.trim(input.text),
		title: Option.match(file, {
			onNone: () =>
				pipe(
					Option.liftPredicate(plainText(withoutLinks(input.text)), String.isNonEmpty),
					Option.orElse(() => url),
					Option.getOrElse(() => input.text),
					String.slice(0, 200)
				),
			onSome: Function.constant('photo')
		}),
		url
	} satisfies Omit<typeof Note.insert.Type, 'createdAt'>
}
