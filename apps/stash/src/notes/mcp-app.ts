import {Array, Option, Predicate, String, pipe} from 'effect'

import {countFormat} from '@deslop/components/format'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {list} from '@deslop/components/web/split'
import {caption} from '@deslop/components/web/styles'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {NoteId, NoteItem} from './contract.ts'

import type {noteRow} from '#home/screen.ts'

// A note still being read, or whose read failed, says so in place of its source.
const STATES = {failed: 'Failed', organizing: 'Reading', ready: undefined} as const

// The rest of the notes and Read on add their rows under the last; a note's row reads it under itself and closes it again. Each button waits while it reads, and a read that lands after the page moved on is dropped.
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
  const {more, next, note, read} = button.dataset
  const item = button.closest('[role=listitem]')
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
	readonly notes: readonly {readonly row: ReturnType<typeof noteRow>; readonly status: NoteItem['status']}[]
	readonly query: string
	// How many match after these rows.
	readonly remaining: number
}

// A note as one row: its title, where it is from and the day it was saved, the source and day in columns that fold under the title in a narrow reply. The row reads the note in place, since the page loads nothing from Stash or elsewhere. A next page's rows alone take the place of the row that counts the rest.
export function pageRows(h: WebHost, page: NotesPage) {
	return [
		...Array.map(page.notes, note => {
			const state = STATES[note.status]
			return Row.Root(h, {key: `note:${note.row.id}`}).children(
				h.button
					.class('stash-note')
					.attrs({'aria-expanded': 'false', 'data-read': note.row.id, type: 'button'})
					.children(
						h.span.class('stash-note-title').children(note.row.title),
						h.span
							.class('stash-note-meta')
							.children(
								h.span
									.attr('data-tone', Predicate.isUndefined(state) ? undefined : note.status)
									.children(state ?? note.row.mark.label),
								h.span.children(note.row.day)
							)
					)
			)
		}),
		...Option.toArray(
			Option.map(page.more, more =>
				Row.Root(h, {key: `more:${more}`}).children(
					h.button
						.class('stash-note stash-more')
						.attrs({'data-more': more, type: 'button'})
						.children(`${countFormat.format(page.remaining)} more`)
				)
			)
		)
	]
}

// The page beside search_notes: the notes it found, newest first, each read in place, and how many more match.
export function notesView(h: WebHost, page: NotesPage) {
	const query = String.trim(page.query)
	const empty = String.isEmpty(query) ? 'No notes yet' : `No results for “${query}”`
	return list(h, {
		key: `notes:${query}`,
		rows: Array.isReadonlyArrayEmpty(page.notes)
			? h.p.style(caption).children(empty)
			: h.div.attr('role', 'list').children(pageRows(h, page))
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
	return Row.Root(h, {key: `doc:${note.id}:${note.offset}`})
		.attr('data-doc', note.id)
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
					Row.Action(h)
						.attrs({'data-next': `${next}`, 'data-note': note.id})
						.children('Read on')
				)
			)
		)
}

// The page T3 shows beside search_notes: the notes it found, each read in place, without the model reading them.
export const notesResource = layerMcpView({
	name: 'Stash notes',
	read: 'notes_rows',
	script: SCRIPT,
	style: `
.stash-note{display:grid;grid-template-columns:minmax(0,1fr) 64px 56px;column-gap:12px;align-items:center;width:100%;min-height:28px;padding:0;border:0;background:none;color:inherit;font:inherit;letter-spacing:inherit;text-align:start;cursor:pointer}
.stash-note:focus-visible{outline:2px solid var(--ink);outline-offset:2px;border-radius:4px}
.stash-note:disabled{cursor:default;color:var(--ink3)}
.stash-note-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.stash-note-meta{display:contents;color:var(--ink3)}
.stash-note-meta>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.stash-note-meta>:last-child{text-align:end}
.stash-note-meta>[data-tone=failed]{color:var(--warning)}
.stash-more{grid-template-columns:1fr;color:var(--ink3)}
[data-doc]{display:block}
.stash-doc{max-height:60vh;overflow:auto;overflow-wrap:anywhere}
.stash-doc h3{margin:8px 0 4px;font:600 13px/20px var(--font-sans)}
.stash-doc p{margin:0 0 8px;white-space:pre-wrap}
@container view (width < 560px){
.stash-note{grid-template-columns:minmax(0,1fr);padding:4px 0}
.stash-note-title{white-space:normal;text-wrap:pretty}
.stash-note-meta{display:flex;font-size:12px;line-height:16px}
.stash-note-meta>:first-child{flex:0 1 auto}
.stash-note-meta>span+span{flex:none}
.stash-note-meta>span+span::before{content:'·';padding:0 .3em}
}
`,
	tool: 'search_notes',
	uri: NOTES
})
