import {Array, Function, Option, String} from 'effect'
import type {DateTime} from 'effect'

import {countFormat, dayOf} from '@deslop/components/format'
import {Stack} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Chip} from '@deslop/components/web/status'
import {Cell, Meta, RowExternal, Table, TableRow, Text} from '@deslop/components/web/table'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {NoteItem} from './contract.ts'
import {openTarget, sourceOf} from './shared.ts'
import {COLUMNS} from './web.ts'

export const NOTES: AppUri = 'ui://stash/notes'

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
	page: {readonly items: readonly NoteItem[]; readonly total: number},
	options: {readonly now: DateTime.Utc; readonly query: string}
) {
	if (Array.isReadonlyArrayEmpty(page.items)) {
		return Empty(h, {
			symbol: 'magnifyingglass',
			title: String.isEmpty(String.trim(options.query))
				? 'No notes yet'
				: `No results for “${String.trim(options.query)}”`
		})
	}
	return [
		Table(h, {
			columns: [COLUMNS.name, COLUMNS.state, COLUMNS.saved],
			key: 'notes',
			label: 'Notes',
			rows: Array.map(page.items, note => {
				const link = openTarget(note)
				const title = String.isNonEmpty(String.trim(note.title)) ? note.title : sourceLabel(link)
				return TableRow(h, {key: note.id, wrap: true}).children(
					Cell(h, COLUMNS.name, {name: true}).children(
						Stack(h).children(
							Option.match(link, {
								onNone: () => Text(h, {text: title}),
								onSome: href => RowExternal(h, {href, label: title}).children(title)
							}),
							Meta(h, Array.join([sourceLabel(link), ...Array.map(note.tags, tag => `#${tag}`)], ' · ')),
							String.isNonEmpty(note.summary) && note.summary !== title && Meta(h, note.summary)
						)
					),
					Cell(h, COLUMNS.state).children(
						note.status === 'organizing' && Chip(h, {label: 'Reading', tone: 'progress'}),
						note.status === 'failed' && Chip(h, {label: 'Failed', tone: 'error'})
					),
					Cell(h, COLUMNS.saved).children(dayOf(note.createdAt, options.now))
				)
			})
		}),
		page.total > page.items.length &&
			Meta(h, `${countFormat.format(page.items.length)} of ${countFormat.format(page.total)}`)
	]
}

// The view T3 shows beside search_notes: the same page, drawn on the server from the web's primitives; a title opens its post through the host.
export const notesResource = layerMcpView({
	fragment: 'search_notes_view',
	name: 'Stash notes',
	tool: 'search_notes',
	uri: NOTES
})
