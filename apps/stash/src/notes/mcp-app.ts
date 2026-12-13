import {Array, Function, Option, Order, Record, String, pipe} from 'effect'

import {countOf} from '@deslop/components/format'
import type {WebHost} from '@deslop/components/web/page'
import {list, row, section} from '@deslop/components/web/split'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {NoteId, NoteItem, TagName} from './contract.ts'

import type {noteRow} from '#home/screen.ts'
import {tagRowId} from '#home/screen.ts'
import {noteLine} from '#rules/web.ts'

const QUIET = 'var(--design-secondary)'
const ERROR = 'var(--design-error)'

// A tag shows its notes in place of the page; More notes and Read on add their rows under the last; Read opens a note under its row and closes it again. Each button waits while it reads, and a read that lands after the page moved on is dropped.
const SCRIPT = `
// A read's rows, out of the view's own wrapper, to stand in the list.
const rows = html => {
  const parsed = document.createElement('template')
  parsed.innerHTML = html
  return [...(parsed.content.querySelector('.mcp-view') ?? parsed.content).childNodes]
}
const busy = async (button, work) => {
  button.disabled = true
  try { await work() } catch (error) { if (button.isConnected) failed(error.message) } finally { button.disabled = false }
}
out.addEventListener('click', event => {
  const button = event.target.closest('button')
  if (!button || button.disabled) return
  const {more, next, note, query, read} = button.dataset
  const item = button.closest('[role=listitem]')
  if (query !== undefined) return busy(button, () => refresh({query}))
  if (more !== undefined) return busy(button, async () => {
    const page = await app.latest(app.call('notes_rows', JSON.parse(more)))
    if (item.isConnected) item.replaceWith(...rows(page.html))
  })
  if (next !== undefined) return busy(button, async () => {
    const text = await app.latest(app.call('note_text', {id: note, offset: Number(next)}))
    if (!item.isConnected) return
    item.after(...rows(text.html))
    button.remove()
  })
  if (read === undefined) return
  if (button.getAttribute('aria-expanded') === 'true') {
    for (const shown of out.querySelectorAll('[data-doc="' + CSS.escape(read) + '"]')) shown.remove()
    return button.setAttribute('aria-expanded', 'false')
  }
  busy(button, async () => {
    const text = await app.latest(app.call('note_text', {id: read}))
    if (!item.isConnected) return
    item.after(...rows(text.html))
    button.setAttribute('aria-expanded', 'true')
  })
})
`

const STYLE = `
[data-doc]{display:block}
.stash-doc{max-height:60vh;overflow:auto;line-height:1.5;overflow-wrap:anywhere}
.stash-doc h3{margin:10px 0 4px;font-size:13px}
.stash-doc p{margin:0 0 8px;white-space:pre-wrap}
`

export const NOTES: AppUri = 'ui://stash/notes'

// How much of a note one Read or Read on shows.
export const NOTE_TEXT = 12_000

export type ReadingBlock = {readonly heading: boolean; readonly text: string}

// Saved posts are untrusted: their Markdown is read as text, headings kept and pictures named, with no links or markup of their own.
export function readingBlocks(markdown: string): readonly ReadingBlock[] {
	return pipe(
		String.split(markdown, /\n{2,}/u),
		Array.map(String.trim),
		Array.filter(String.isNonEmpty),
		Array.map(block =>
			pipe(
				block,
				String.match(/^#{1,6}\s+(?<title>.*)$/su),
				Option.match({
					onNone: () => ({
						heading: false,
						text: pipe(
							block,
							String.replaceAll(/!\[[^\]]*\]\([^)]*\)/gu, '[picture]'),
							String.replaceAll(/\[(?<label>[^\]]+)\]\([^)]*\)/gu, '$<label>')
						)
					}),
					onSome: found => ({heading: true, text: found.groups?.['title'] ?? ''})
				})
			)
		)
	)
}

export type NotesPage = {
	// The arguments that read the next page's rows, when there is one.
	readonly more: Option.Option<string>
	readonly notes: readonly {
		readonly row: ReturnType<typeof noteRow>
		readonly status: NoteItem['status']
		readonly tags: NoteItem['tags']
	}[]
	readonly query: string
	readonly total: number
}

// How a note still being read, or whose read failed, is marked beside its title.
const STATES = {failed: {color: ERROR, value: 'Failed'}, organizing: {color: QUIET, value: 'Reading'}, ready: {}}

// A note's row as the web lists it, without its picture, since the page loads nothing from Stash or elsewhere, and opening its text in place rather than its post. A next page's rows alone take the place of the More notes row.
export function pageRows(h: WebHost, page: NotesPage) {
	return [
		...Array.map(page.notes, note =>
			noteLine(
				h,
				{...note.row, picture: Option.none()},
				{
					action: h.button
						.class('split-button')
						.attrs({'aria-expanded': 'false', 'data-read': note.row.id, type: 'button'})
						.children('Read'),
					...STATES[note.status],
					id: `note:${note.row.id}`
				}
			)
		),
		...Option.toArray(
			Option.map(page.more, more =>
				h.div
					.key(`more:${more}`)
					.class('split-row')
					.attr('role', 'listitem')
					.children(h.button.class('split-button').attrs({'data-more': more, type: 'button'}).children('More notes'))
			)
		)
	]
}

// The page beside search_notes: how many match, the tags they carry, busiest first, each showing its own notes, then the notes as the web lists them.
export function notesView(h: WebHost, page: NotesPage) {
	const query = String.trim(page.query)
	const tags = pipe(
		page.notes,
		Array.flatMap(note => note.tags),
		// The tag asked for is not offered again.
		Array.filter(tag => `#${tag}` !== query),
		Array.groupBy(Function.identity),
		Record.values,
		Array.sort(Order.flip(Order.mapInput(Order.Number, (found: readonly TagName[]) => found.length))),
		Array.map(found =>
			row(h, {
				action: h.button
					.class('split-button')
					.attrs({'data-query': `#${found[0]}`, type: 'button'})
					.children('Show'),
				id: tagRowId(found[0]),
				name: found[0],
				value: countOf(found.length, 'note', 'notes')
			})
		)
	)
	const empty = query === '' ? 'No notes yet' : `No results for “${query}”`
	const total = countOf(page.total, 'note', 'notes')
	const heading = query === '' ? total : `${total} · ${query}`
	return list(h, {
		key: `notes:${query}`,
		rows: Array.isReadonlyArrayEmpty(page.notes)
			? h.p.class('split-caption').children(empty)
			: [
					h.p.key('total').class('split-caption').children(heading),
					Array.isReadonlyArrayNonEmpty(tags) && section(h, 'tags', 'Tags', tags),
					section(h, 'notes', 'Notes', pageRows(h, page))
				]
	})
}

// A piece of a note's text under its row, with Read on while more is left.
export function noteTextView(
	h: WebHost,
	note: {
		readonly blocks: readonly ReadingBlock[]
		readonly id: NoteId
		readonly next: Option.Option<number>
		readonly offset: number
	}
) {
	return h.div
		.key(`doc:${note.id}:${note.offset}`)
		.class('split-row')
		.attrs({'data-doc': note.id, role: 'listitem'})
		.children(
			h.div
				.class('stash-doc')
				.children(
					Array.isReadonlyArrayEmpty(note.blocks)
						? h.p.children('Nothing saved yet')
						: Array.map(note.blocks, (block, index) =>
								block.heading ? h.h3.key(`${index}`).children(block.text) : h.p.key(`${index}`).children(block.text)
							)
				),
			...Option.toArray(
				Option.map(note.next, next =>
					h.button
						.class('split-button')
						.attrs({'data-next': `${next}`, 'data-note': note.id, type: 'button'})
						.children('Read on')
				)
			)
		)
}

// The page T3 shows beside search_notes: the web app's note rows, each read in place, and a tag's notes on tap, without the model reading them.
export const notesResource = layerMcpView({
	name: 'Stash notes',
	read: 'notes_rows',
	script: SCRIPT,
	style: STYLE,
	tool: 'search_notes',
	uri: NOTES
})
