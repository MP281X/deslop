import {Array, Option, Schema, String, pipe} from 'effect'

import {NoteTile} from '#notes/contract.ts'
import type {Lesson, NoteItem} from '#notes/contract.ts'
import {openTarget, siteOf, sourceOf} from '#notes/shared.ts'

// Why a failed note could not be read, for its owner and for agents alike; any other note has no reason.
export function reasonOf(note: NoteItem) {
	if (note.status !== 'failed') return Option.none<string>()
	return Option.contains(note.failure, 'Unavailable') ? Option.some('Check your AI key in Gateway.') : note.issue
}

// A site or a kind of save in words, and its symbol.
export type SourceMark = typeof SourceMark.Type
export // oxlint-disable-next-line @deslop/lint/schema-class -- never stored or sent, only read where it is made
const SourceMark = Schema.Struct({label: Schema.String, symbol: Schema.Literals(['doc.text', 'link', 'photo'])})

// Where a link is from, in words, and the symbol that stands for it where it has no picture.
export function sourceMark(link: Option.Option<string>, options: {readonly photo: boolean}) {
	return Option.match(link, {
		onNone: () =>
			options.photo
				? SourceMark.make({label: 'Photo', symbol: 'photo'})
				: SourceMark.make({label: 'Note', symbol: 'doc.text'}),
		onSome: href => {
			const source = sourceOf(href)
			return SourceMark.make({label: source === 'Website' ? siteOf(href) : source, symbol: 'link'})
		}
	})
}

// What a note is called: its title once it is read, until then its link, or what kind of note it is.
export function titleOf(
	note: Parameters<typeof openTarget>[0] & {readonly file: Option.Option<unknown>; readonly title: string}
) {
	const link = openTarget(note)
	return pipe(
		Option.some(String.trim(note.title)),
		// A new save has its link for a title.
		Option.filter(
			text =>
				String.isNonEmpty(text) &&
				Option.isNone(String.match(text, /^(?:https?:\/\/|(?:[\w-]+\.)+[a-z]{2,}(?:[/?#:]|$))/iu))
		),
		// Without its scheme, its query and a closing slash.
		Option.orElse(() => Option.map(link, String.replaceAll(/^https?:\/\/(?:www\.)?|\/?(?:[?#].*)?$/giu, ''))),
		Option.getOrElse(() => sourceMark(link, {photo: Option.isSome(note.file)}).label)
	)
}

// A note as the wall shows it.
export function tileOf(note: NoteItem) {
	return NoteTile.make({
		createdAt: note.createdAt,
		icon: note.icon,
		id: note.id,
		lessons: Option.getOrElse(note.lessons, Array.empty<Lesson>),
		link: openTarget(note),
		photo: Option.isSome(note.file),
		picture: note.picture,
		pictures: note.pictures,
		reason: reasonOf(note),
		retryAt: note.retryAt,
		shape: note.shape,
		status: note.status,
		summary: note.summary,
		tags: note.tags,
		title: titleOf(note)
	})
}
