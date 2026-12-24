import type {DateTime} from 'effect'
import {Array, Option, String, pipe} from 'effect'

import {STATUS, ageOf, noneFor, noneYetOf} from '@deslop/components/format'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {AnswerRows} from '@deslop/components/web/answer'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Mark, Picture} from '@deslop/components/web/status'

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

// The notes search_notes found, each its picture, title, where it is from or why it failed, and when it was saved. The view loads nothing itself, so each picture arrives inside it; a note without one leads with its kind's symbol.
export function notesAnswer(
	h: WebHost,
	notes: readonly {readonly note: NoteItem; readonly picture: Option.Option<string>}[],
	options: {readonly now: DateTime.Utc; readonly query: Option.Option<string>}
) {
	if (Array.isReadonlyArrayEmpty(notes)) {
		return Option.match(options.query, {
			onNone: () => Empty(h, {symbol: STATE_SYMBOLS.missing, title: noneYetOf('notes')}),
			onSome: text => Empty(h, {symbol: STATE_SYMBOLS.search, title: noneFor('notes', text)})
		})
	}
	return AnswerRows(
		h,
		Array.map(notes, found => {
			const failedTone = Option.isSome(found.note.retryAt) ? 'warning' : 'error'
			const mark = sourceMark(openTarget(found.note), {photo: Option.isSome(found.note.file)})
			return {
				end: ageOf(found.note.createdAt, options.now),
				key: found.note.id,
				lead: Option.match(found.picture, {
					onNone: () => Mark(h, {large: true, symbol: mark.symbol}),
					onSome: src => Picture(h, src, {size: {height: 36, width: 36}})
				}),
				line: lineOf(found.note, mark.label),
				lineTone: found.note.status === 'failed' ? failedTone : undefined,
				title: titleOf(found.note)
			}
		})
	)
}
