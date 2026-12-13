import {layerMcpApp, mcpAppDocument} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

const STYLE = `
.doc{font-size:13px;line-height:1.5;max-height:60vh;overflow:auto;padding-right:4px}
.doc h3{margin:10px 0 4px;font-size:13px}.doc p{margin:0 0 8px;white-space:pre-wrap}
.tags{display:flex;flex-wrap:wrap;gap:4px;padding-top:2px}
.tag{padding:0 6px;border:1px solid var(--rule);border-radius:10px;background:none;color:var(--muted);font:11.5px/18px var(--font-sans,system-ui);cursor:pointer}
.more{display:flex;gap:8px;padding:8px 0}
`

const SCRIPT = `
const out = document.getElementById('out'), esc = app.esc
let query, notes = [], total = 0, cursor, open = new Map(), opens = 0, loadingMore = false, problem
const failed = message => { out.innerHTML = '<div class="note bad" role="alert">' + esc(message) + '</div>' }

app.onResult(result => {
  if (result?.isError) return failed(app.textOf(result) || 'Stash could not search its notes.')
  const page = result?.structuredContent
  if (!Array.isArray(page?.notes)) return
  query = undefined
  show(page)
})
function show(page) {
  notes = page.notes; total = page.total; cursor = page.nextCursor; open = new Map(); problem = undefined
  draw()
}

// Saved posts are untrusted: their Markdown is drawn as text, with headings and pictures named but no links or markup of their own.
function documentHtml(markdown) {
  return markdown.split(/\\n{2,}/).map(block => {
    const heading = block.match(/^#{1,6}\\s+(.*)$/s)
    if (heading) return '<h3>' + esc(heading[1]) + '</h3>'
    return '<p>' + esc(block.replace(/!\\[[^\\]]*\\]\\([^)]*\\)/g, '[picture]').replace(/\\[([^\\]]+)\\]\\([^)]*\\)/g, '$1')) + '</p>'
  }).join('')
}
function draw() {
  out.innerHTML = '<div class="x-head"><b>' + total + (total === 1 ? ' note' : ' notes') + '</b>' + (query ? '<span>' + esc(query) + '</span>' : '') + '</div>'
    + (problem ? '<div class="note bad" role="alert">' + esc(problem) + '</div>' : '')
    + (notes.length ? '<ul class="x-list">' + notes.map(note => {
      const detail = open.get(note.id)
      return '<li><button class="x-row" data-id="' + esc(note.id) + '" aria-expanded="' + (detail !== undefined) + '"><span class="x-main"><span>' + esc(note.title) + '</span><small>' + esc(note.saved) + (note.status === 'ready' ? '' : ' · ' + esc(note.status)) + ' · ' + esc(note.summary) + '</small></span></button>'
        + (note.tags.length ? '<div class="tags">' + note.tags.map(tag => '<button class="tag" data-tag="' + esc(tag) + '">#' + esc(tag) + '</button>').join('') + '</div>' : '')
        + (detail !== undefined ? '<div class="x-detail">' + detail.html + '</div>' : '') + '</li>'
    }).join('') + '</ul>' : '<div class="note">No notes match.</div>')
    + (cursor ? '<div class="more"><button class="x-btn" data-more' + (loadingMore ? ' disabled' : '') + '>' + (loadingMore ? 'Loading…' : 'More notes') + '</button></div>' : '')
}

async function readNote(id, offset) {
  const before = open.get(id)
  const marker = {html: (before?.body ?? '') + '<div class="x-dim" data-open="' + ++opens + '">Loading…</div>', body: before?.body ?? ''}
  open.set(id, marker)
  draw()
  try {
    const read = await app.latest(app.call('read_note', {id, limit: 12000, offset}))
    if (open.get(id) !== marker) return
    const body = marker.body + documentHtml(read.markdown)
    open.set(id, {body, html: '<div class="doc">' + body + '</div>' + (read.nextOffset ? '<div class="more"><button class="x-btn" data-next="' + read.nextOffset + '" data-note="' + esc(id) + '">Read on</button></div>' : '')})
  } catch (error) {
    if (open.get(id) !== marker) return
    open.set(id, {body: marker.body, html: marker.body + '<span class="x-bad">' + esc(error.message) + '</span>'})
  }
  draw()
}

out.addEventListener('click', async event => {
  const next = event.target.closest('[data-next]')
  if (next) return readNote(next.dataset.note, Number(next.dataset.next))
  const tag = event.target.closest('[data-tag]')
  if (tag || event.target.closest('[data-more]')) {
    const asked = tag ? '#' + tag.dataset.tag : query
    loadingMore = !tag
    draw()
    try {
      const page = await app.latest(app.call('search_notes', tag ? {query: asked} : {cursor, ...(query ? {query} : {})}))
      if (tag) { query = asked; show(page) } else { notes = [...notes, ...page.notes]; cursor = page.nextCursor; total = page.total }
    } catch (error) { problem = error.message }
    loadingMore = false
    return draw()
  }
  const row = event.target.closest('[data-id]')
  if (!row) return
  if (open.has(row.dataset.id)) { open.delete(row.dataset.id); return draw() }
  readNote(row.dataset.id, 0)
})
app.started.catch(error => failed('The host did not start the app: ' + error.message))
`

export const NOTES: AppUri = 'ui://stash/notes'

// The page T3 shows beside search_notes: the matching notes, each read in place, and a tag's notes on tap, without the model reading them.
export const notesResource = layerMcpApp({
	document: mcpAppDocument({
		body: '<div id="out" aria-live="polite"><div class="note">Loading notes…</div></div>',
		script: SCRIPT,
		style: STYLE,
		title: 'Stash notes',
		tool: 'search_notes'
	}),
	name: 'Stash notes',
	uri: NOTES
})
