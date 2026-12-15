import {Array, Option, Predicate, String, pipe} from 'effect'

import {countFormat} from '@deslop/components/format'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {list} from '@deslop/components/web/split'
import {caption} from '@deslop/components/web/styles'
import {LogoTile} from '@deslop/components/web/tile'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {NoteId} from './contract.ts'
import {RETRY, type libraryRow} from './screen.ts'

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
out.addEventListener('click', async event => {
  const button = event.target.closest('button')
  if (!button || button.disabled) return
  const {more, next, note, read, retry} = button.dataset
  let item = button.closest('[role=listitem]')
  if (retry !== undefined) {
    button.disabled = true
    problemBox.textContent = ''
    try {
      let method = 'retry_note'
      do {
        const view = await app.latest(app.call(method, {id: retry}))
        if (!item.isConnected) return
        const fresh = rows(view.html).find(row => row.matches?.('[role=listitem]'))
        if (!fresh) throw new Error('The save could not be refreshed.')
        const focused = item.contains(document.activeElement)
        for (const shown of out.querySelectorAll('[data-doc="' + CSS.escape(retry) + '"]')) shown.remove()
        item.replaceWith(fresh)
        item = fresh
        if (focused) item.querySelector('[data-read]').focus({preventScroll:true})
        method = 'note_row'
      } while (item.hasAttribute('data-reading'))
    } catch (error) {
      if (item.isConnected) failed(error.message)
    } finally { button.disabled = false }
    return
  }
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
	readonly notes: readonly {
		// The note's picture as a data URL, since the page loads nothing from Stash or elsewhere.
		readonly picture: Option.Option<string>
		readonly row: ReturnType<typeof libraryRow>
	}[]
	readonly query: string
	// How many match after these rows.
	readonly remaining: number
}

// The first read and a retry draw the same row, including its picture and failure reason.
export function noteView(h: WebHost, note: NotesPage['notes'][number]) {
	const failed = note.row.status === 'failed'
	const state = Predicate.isUndefined(note.row.indicator)
		? undefined
		: Row.State(h, note.row.indicator.state, note.row.indicator.label)
	return Row.Root(h, {key: `note:${note.row.id}`})
		.attrs({'data-reading': note.row.status === 'organizing' ? '' : undefined})
		.children(
			h.button
				.class('stash-note')
				.attrs({'aria-expanded': 'false', 'data-read': note.row.id, type: 'button'})
				.children(
					h.span
						.class('stash-mark')
						.attr('aria-hidden', 'true')
						.children(
							Option.match(note.picture, {
								onNone: () => LogoTile(h, {...note.row.mark, symbol: note.row.mark.symbol ?? 'link'}),
								onSome: source => h.img.attrs({alt: '', src: source})
							})
						),
					h.span.class('stash-note-words').children(
						h.span.class('stash-note-title').children(note.row.title),
						failed
							? h.span.class('stash-reason').children(note.row.line)
							: h.span.class('stash-note-line').children(note.row.description),
						// Where it is from and when, then its state, so a new or failed note keeps its source.
						h.span.class('stash-note-short').children(`${note.row.mark.label} · ${note.row.day}`, state)
					),
					h.span.class('stash-note-from').children(h.span.children(note.row.byline), state),
					h.span.class('stash-note-day').children(note.row.day)
				),
			failed && Row.Action(h).attr('data-retry', note.row.id).children(RETRY)
		)
}

export function pageRows(h: WebHost, page: NotesPage) {
	return [
		...Array.map(page.notes, note => noteView(h, note)),
		...Option.toArray(
			Option.map(page.more, more =>
				Row.Root(h, {key: `more:${more}`})
					.class('stash-more')
					.children(
						h.button
							.class('stash-note')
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

// The page T3 shows beside search_notes: the notes it found, each with its picture and read in place, without the model reading them.
export const notesResource = layerMcpView({
	name: 'Stash notes',
	read: 'notes_rows',
	script: SCRIPT,
	style: `
.stash-note{display:grid;min-width:0;grid-template-columns:44px minmax(0,1fr) minmax(80px,.5fr) 96px;column-gap:12px;align-items:center;width:100%;min-height:44px;padding:4px 0;border:0;background:none;color:inherit;font:inherit;letter-spacing:inherit;text-align:start;cursor:pointer}
.stash-note:focus-visible{outline:2px solid var(--ink);outline-offset:2px;border-radius:4px}
.stash-note:disabled{cursor:default;color:var(--ink3)}
.stash-mark{display:grid;place-items:center;width:44px;height:33px;border-radius:4px;overflow:hidden;background:var(--tile)}
.stash-mark>img{width:100%;height:100%;object-fit:cover}
#out .stash-mark>.design-tile{width:100%;height:100%;border-radius:4px}
.stash-note-words{display:grid;min-width:0}
.stash-note-words>span:where(:not(.stash-reason)),.stash-note-from>span:first-child,.stash-note-day{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.stash-note-from{display:grid;justify-items:start;min-width:0}
.stash-note-line,.stash-note-short{color:var(--ink3);font-size:12px;line-height:16px}
.stash-note-short{display:none}
.stash-note-from,.stash-note-day{color:var(--ink3)}
.stash-note-day{text-align:end}
.stash-more{border-top:1px solid var(--hairline);margin-top:4px}
.stash-more>.stash-note{grid-template-columns:1fr;min-height:32px;color:var(--ink3)}
[data-doc]{display:block}
.stash-doc{max-height:60vh;overflow:auto;overflow-wrap:anywhere}
.stash-doc h3{margin:8px 0 4px;font:600 13px/20px var(--font-sans)}
.stash-doc p{margin:0 0 8px;white-space:pre-wrap}
@container view (width >= 560px){
#out [role=list]:has([data-retry]) .design-row:has(>[data-read]){display:grid;grid-template-columns:minmax(0,1fr) 64px}
#out [data-retry]{margin-inline-end:0}
}
@container view (width < 560px){
.stash-note{grid-template-columns:44px minmax(0,1fr);padding:4px 0}
.stash-note-words>.stash-note-title{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;white-space:normal}
.stash-note-line,.stash-note-from,.stash-note-day{display:none}
.stash-note-short{display:flex;align-items:center;gap:4px}
}
`,
	tool: 'search_notes',
	uri: NOTES
})
