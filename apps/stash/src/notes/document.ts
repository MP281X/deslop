import {Array, Function, MutableHashSet, Number, Option, String, pipe} from 'effect'

import {commentsOf, quoteOf} from './content.ts'
import type {Note} from './contract.ts'

import {AUDIO_SKIPPED, STILLS_MISSING, picturesIn, pieceOf} from '#sources/document.ts'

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
			const opening = Array.headNonEmpty(String.split(document, '\n\n'))
			const quoted = String.startsWith(opening, '> ') ? opening : ''
			return pipe(
				Array.range(0, lines.length),
				Array.findLast(length => pipe(lines, Array.take(length), Array.join('\n'), quoteOf) === quoted),
				Option.getOrElse(Function.constant(0)),
				count => Array.drop(lines, count),
				Array.map(quoteOf),
				Array.prepend(document),
				Array.filter(String.isNonEmpty),
				Array.join('\n\n')
			)
		}
	})
}

// A picture belongs to the first piece that names it. Older saves also have pictures
// without a place or caption: offer them after the last piece, in stored order.
export function wholePictures(markdown: string, positions: readonly number[], tokens: number) {
	const seen = MutableHashSet.empty<number>()
	return Array.unfold(0, offset => {
		if (offset > markdown.length) return Option.none()
		const chunk = pieceOf(markdown, {offset, tokens})
		const end = offset + chunk.length
		const placed = Array.filter(picturesIn(chunk), picture => {
			if (MutableHashSet.has(seen, picture.position)) return false
			MutableHashSet.add(seen, picture.position)
			return true
		})
		if (end < markdown.length) return Option.some([{offset, pictures: placed}, end] as const)
		const extra = pipe(
			positions,
			Array.filter(position => !MutableHashSet.has(seen, position)),
			Array.map(position => ({label: '', position}))
		)
		return Option.some([{offset, pictures: [...placed, ...extra]}, Number.increment(end)] as const)
	})
}
