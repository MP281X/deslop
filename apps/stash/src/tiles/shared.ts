import {Array, Function, Option, Schema, String, pipe} from 'effect'

import {NoteTile, PHOTO_TOO_LARGE} from '#notes/contract.ts'
import type {NoteItem} from '#notes/contract.ts'
import {
	ORGANIZER_DENIED,
	ORGANIZER_FAILED,
	UNCONFIRMED,
	isYouTube,
	openTarget,
	siteOf,
	sourceOf
} from '#notes/shared.ts'

// Stash's own reasons a save failed that help its owner, word for word. A stored reason can also hold a provider's or a tool's answer, which can name people or links, so any other text shows as the general reason.
const SHOWN_REASONS = [
	UNCONFIRMED,
	'Loading the picture took too long.',
	'Stash could not hear the video.',
	'The link names no post.',
	'The note changed while it was being read.',
	'The picture is not a JPEG, PNG, WebP or GIF image.',
	'The picture is too large.',
	'The short link leads to no post.',
	'The source answered in an unknown format.',
	'This link could not be read directly. Stash did not send it to the external article reader because it may be private.',
	'Only public web links can be read.',
	'Tagging stopped before it finished.',
	'The link could not be loaded.',
	'The link host could not be found.',
	'The link points to a private network.',
	'The link redirects too often.',
	PHOTO_TOO_LARGE,
	'The site answered with a bot check.',
	'The site blocks automated reading.',
	'The source is too large to read.',
	'This note was deleted after it was saved.'
]

// Why a failed note could not be read, for its owner and for agents alike; any other note has no reason.
export function reasonOf(note: NoteItem) {
	if (note.status !== 'failed') return Option.none<string>()
	if (Option.contains(note.failure, 'Unavailable')) return Option.some('Check your AI key in Gateway.')
	const issue = Option.getOrElse(note.issue, Function.constant(''))
	if (issue === 'An update interrupted this read. Retry to finish it.') {
		return Option.some('An update interrupted this read.')
	}
	if (Option.isSome(String.match(issue, /InsufficientPermissions|HTTP 403/iu))) return Option.some(ORGANIZER_DENIED)
	if (Option.isSome(String.match(issue, /^The link answered with status \d{3}\.$/u))) return Option.some(issue)
	return Option.some(Array.contains(SHOWN_REASONS, issue) ? issue : ORGANIZER_FAILED)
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
			const site = isYouTube(href) ? 'YouTube' : siteOf(href)
			return SourceMark.make({label: source === 'Website' ? site : source, symbol: 'link'})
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
		link: openTarget(note),
		photo: Option.isSome(note.file),
		picture: note.picture,
		pictures: note.pictures,
		reason: reasonOf(note),
		retryAt: note.retryAt,
		status: note.status,
		title: titleOf(note)
	})
}
