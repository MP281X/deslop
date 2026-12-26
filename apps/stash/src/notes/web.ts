import type {DateTime} from 'effect'
import {Array, Option, String, pipe} from 'effect'

import {STATUS, ageOf, noneFor, noneOf} from '@deslop/components/format'
import {Answer, wrongFirst} from '@deslop/components/web/answer'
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

// The notes search_notes found, in its order; without a query, those that failed or wait for another try come first.
export function notesAnswer(
	h: WebHost,
	notes: readonly {readonly note: NoteItem; readonly picture: Option.Option<string>}[],
	options: {readonly now: DateTime.Utc; readonly query: Option.Option<string>; readonly total: number}
) {
	if (Array.isReadonlyArrayEmpty(notes)) {
		const title = Option.match(options.query, {onNone: () => noneOf('notes'), onSome: text => noneFor('notes', text)})
		return Answer(h, {form: 'rows', items: [{key: 'none', lead: Mark(h, appIcon('stash')), title}]})
	}
	const rows = Array.map(notes, found => {
		const mark = sourceMark(openTarget(found.note), {photo: Option.isSome(found.note.file)})
		const failed = Option.isSome(found.note.retryAt) ? ('warning' as const) : ('error' as const)
		return {
			end: {text: ageOf(found.note.createdAt, options.now)},
			key: found.note.id,
			lead: Option.match(found.picture, {
				onNone: () => Mark(h, {large: true, symbol: mark.symbol}),
				onSome: src => Picture(h, src, {height: 36, width: 36})
			}),
			line: {text: lineOf(found.note, mark.label), tone: found.note.status === 'failed' ? failed : undefined},
			title: titleOf(found.note)
		}
	})
	return Answer(h, {
		form: 'rows',
		// Words found the best match, so nothing goes before it.
		items: Option.isNone(options.query) ? wrongFirst(rows) : rows,
		total: options.total
	})
}
