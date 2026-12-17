import {Array, DateTime, Function, Option, Schema, String, Struct} from 'effect'

import {countFormat, dayOf, noMatchOf} from '@deslop/components/format'
import {Stack} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Chip} from '@deslop/components/web/status'
import {Cell, Meta, RowExternal, Table, TableRow, Text} from '@deslop/components/web/table'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {NoteItem} from './contract.ts'
import {FAILED, READING} from './screen.ts'
import {sourceOf} from './shared.ts'
import {COLUMNS} from './web.ts'

export const NOTES: AppUri = 'ui://stash/notes'

// A note as search_notes answers it: the link it opens and the UTC day it was saved.
export class NoteSummary extends Schema.Class<NoteSummary, {readonly brand: unique symbol}>('stash/NoteSummary')({
	...Struct.pick(NoteItem.json.fields, ['id', 'status', 'summary', 'tags', 'title', 'url']),
	saved: Schema.String
}) {}

// Where a save is from: X or TikTok by name, any other site by its host.
function sourceLabel(link: Option.Option<string>) {
	return Option.match(link, {
		onNone: Function.constant('Note'),
		onSome: href => {
			const site = sourceOf(href)
			return site === 'Website' ? String.replace(new URL(href).hostname, /^www\./u, '') : site
		}
	})
}

// The page of search_notes the model received, drawn with the web's rows: each save's title opens the post, then where it is from, what Stash kept and its tags; a read still running or failed says so.
export function notesView(
	h: WebHost,
	page: {readonly notes: readonly NoteSummary[]; readonly total: number},
	now: DateTime.Utc
) {
	if (Array.isReadonlyArrayEmpty(page.notes)) return Empty(h, {symbol: 'magnifyingglass', title: noMatchOf('saves')})
	return [
		Table(h, {
			// The day it was saved reads in the line under the title, so a phone-width reply keeps it.
			columns: [COLUMNS.name, COLUMNS.state],
			key: 'notes',
			label: 'Notes',
			rows: Array.map(page.notes, note => {
				const title = String.isNonEmpty(String.trim(note.title)) ? note.title : sourceLabel(note.url)
				return TableRow(h, {key: note.id, wrap: true}).children(
					Cell(h, COLUMNS.name, {name: true}).children(
						Stack(h).children(
							Option.match(note.url, {
								onNone: () => Text(h, {text: title}),
								onSome: href => RowExternal(h, {href, label: title}).children(title)
							}),
							Meta(
								h,
								Array.join(
									[
										sourceLabel(note.url),
										Option.match(DateTime.make(note.saved), {
											onNone: () => note.saved,
											// The day it names, in UTC, wherever the server runs.
											onSome: day => dayOf(DateTime.makeZonedUnsafe(day, {timeZone: 'UTC'}), now)
										}),
										...Array.map(note.tags, tag => `#${tag}`)
									],
									' · '
								)
							),
							String.isNonEmpty(note.summary) && note.summary !== title && Meta(h, note.summary)
						)
					),
					Cell(h, COLUMNS.state).children(
						note.status === 'organizing' && Chip(h, {label: READING.label, tone: READING.state}),
						note.status === 'failed' && Chip(h, {label: FAILED.label, tone: FAILED.state})
					)
				)
			})
		}),
		page.total > page.notes.length &&
			Meta(h, `${countFormat.format(page.notes.length)} of ${countFormat.format(page.total)}`)
	]
}

// The view T3 shows beside search_notes: the same page, drawn on the server from the web's primitives; a title opens its post through the host.
export const notesResource = layerMcpView({name: 'Stash notes', tool: 'search_notes', uri: NOTES})
