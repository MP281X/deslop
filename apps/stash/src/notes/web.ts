import type {DateTime} from 'effect'
import {Array, Option, String, Struct, pipe} from 'effect'

import {STATUS, ageOf, countOf, noneFor, noneYetOf} from '@deslop/components/format'
import {AnswerCard, AnswerRows} from '@deslop/components/web/answer'
import type {WebHost} from '@deslop/components/web/page'
import {Mark, Picture} from '@deslop/components/web/status'
import {appIcon} from '@deslop/components/web/wall'

import type {NoteItem} from './contract.ts'
import {openTarget} from './shared.ts'

import {reasonOf, sourceMark, titleOf} from '#tiles/shared.ts'

// What a row says under its title: why a failed note could not be read, that one is being read, or who posted it and where.
function lineOf(note: NoteItem, site: string) {
	if (note.status === 'organizing') return `${STATUS.reading} · ${site}`
	return pipe(
		reasonOf(note),
		Option.map(reason => `${Option.isSome(note.retryAt) ? STATUS.waiting : STATUS.failed} · ${reason}`),
		Option.orElse(() =>
			pipe(
				note.author,
				Option.map(String.trim),
				// Older sites were saved with their address as the author.
				Option.filter(name => String.isNonEmpty(name) && name !== site && !String.includes(name, '/')),
				Option.map(name => `${name} on ${site}`)
			)
		),
		Option.getOrElse(() => site)
	)
}

// The notes search_notes found as one grey line (naming any failed notes in colour, or the count and top save beside any thumbnails); a tap opens the list.
export function notesAnswer(
	h: WebHost,
	notes: readonly {readonly note: NoteItem; readonly picture: Option.Option<string>}[],
	options: {readonly now: DateTime.Utc; readonly query: Option.Option<string>; readonly total?: number | undefined}
) {
	if (!Array.isReadonlyArrayNonEmpty(notes)) {
		return AnswerCard(h, {
			headline: Option.match(options.query, {onNone: () => noneYetOf('notes'), onSome: text => noneFor('notes', text)}),
			marks: [Mark(h, appIcon('stash'))]
		})
	}
	const body = AnswerRows(
		h,
		Array.map(notes, found => {
			const failedTone = Option.isSome(found.note.retryAt) ? 'warning' : 'error'
			const mark = sourceMark(openTarget(found.note), {photo: Option.isSome(found.note.file)})
			return {
				end: ageOf(found.note.createdAt, options.now),
				key: found.note.id,
				lead: Option.match(found.picture, {
					onNone: () => Mark(h, {large: true, symbol: mark.symbol}),
					onSome: src => Picture(h, src, {height: 36, width: 36})
				}),
				line: lineOf(found.note, mark.label),
				lineTone: found.note.status === 'failed' ? failedTone : undefined,
				title: titleOf(found.note)
			}
		})
	)
	const marks = [
		Mark(h, appIcon('stash')),
		...pipe(
			notes,
			Array.map(Struct.get('picture')),
			Array.getSomes,
			Array.take(3),
			Array.map(picture => Mark(h, {picture}))
		)
	]
	const total = options.total ?? notes.length
	const failed = Array.filter(notes, found => found.note.status === 'failed')
	if (Array.isReadonlyArrayNonEmpty(failed)) {
		const tone = Array.some(failed, found => Option.isNone(found.note.retryAt)) ? 'error' : 'warning'
		if (notes.length === 1) {
			return AnswerCard(h, {
				body,
				detail: Option.getOrUndefined(reasonOf(failed[0].note)),
				headline: `${titleOf(failed[0].note)} failed`,
				marks,
				tone
			})
		}
		return AnswerCard(h, {
			body,
			detail: countOf(total, 'note', 'notes'),
			headline: `${failed.length} failed`,
			marks,
			tone
		})
	}
	if (notes.length === 1) {
		const only = notes[0]
		const mark = sourceMark(openTarget(only.note), {photo: Option.isSome(only.note.file)})
		return AnswerCard(h, {
			body,
			detail: `${mark.label} · ${ageOf(only.note.createdAt, options.now)}`,
			headline: titleOf(only.note),
			marks
		})
	}
	return AnswerCard(h, {
		body,
		detail: Option.match(options.query, {
			onNone: () => titleOf(notes[0].note),
			onSome: text => `for “${String.trim(text)}”`
		}),
		headline: countOf(total, 'note', 'notes'),
		marks
	})
}
