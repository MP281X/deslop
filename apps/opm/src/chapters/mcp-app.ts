import {layerMcpApp, mcpAppDocument} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

const SCRIPT = `
const out = document.getElementById('out'), esc = app.esc
let latest = [], recent, busy = new Set(), problem
const STATE = {read: 'Read', reading: 'Reading', unread: 'Unread'}
const failed = message => { out.innerHTML = '<div class="note bad" role="alert">' + esc(message) + '</div>' }
const day = at => at ? new Date(at).toLocaleDateString(undefined, {day: 'numeric', month: 'short'}) : ''
const key = c => c.series + ':' + c.number

app.onResult(result => {
  if (result?.isError) return failed(app.textOf(result) || 'OPM could not read its chapters.')
  if (!Array.isArray(result?.structuredContent?.series)) return
  latest = result.structuredContent.series
  recent = undefined; problem = undefined; busy.clear()
  draw()
  app.latest(app.call('recent_chapters', {})).then(value => { recent = value.chapters; draw() }).catch(error => { problem = error.message; draw() })
})

function row(c) {
  const k = key(c), off = !recent || busy.has(k) ? ' disabled' : ''
  return '<li><div class="x-row"><span class="x-dot ' + (c.reading === 'read' ? 'x-ok' : c.reading === 'reading' ? 'x-warn' : '') + '" aria-hidden="true"></span><span class="x-main"><span>' + esc(c.number) + ' · ' + esc(c.title) + '</span><small>' + STATE[c.reading] + (c.reading === 'reading' ? ' p. ' + (c.page + 1) + '/' + c.pages : '') + (c.posted ? ' · ' + day(c.posted) : '') + '</small></span>'
    + '<button class="x-btn" data-key="' + esc(k) + '" data-read="' + (c.reading !== 'read') + '"' + off + ' aria-label="Mark ' + esc(c.title) + (c.reading === 'read' ? ' unread' : ' read') + '">' + (c.reading === 'read' ? 'Mark unread' : 'Mark read') + '</button></div></li>'
}
function draw() {
  out.innerHTML = latest.map(s => {
    const own = recent ? recent.filter(c => c.series === s.series) : s.latest ? [s.latest] : []
    return '<div class="x-head"><b>' + esc(s.name) + '</b><span>' + (s.newer ? s.newer + ' new' : 'Nothing new') + '</span></div>'
      + (own.length ? '<ul class="x-list">' + own.map(row).join('') + '</ul>' : '<div class="note">No chapters yet.</div>')
  }).join('<div style="height:10px"></div>')
    + (problem ? '<div class="note bad" role="alert">' + esc(problem) + '</div>' : !recent ? '<div class="note">Loading recent chapters…</div>' : '')
}

// A mark is the user's own tap; OPM saves it against the position it read, like the reader does.
out.addEventListener('click', async event => {
  const button = event.target.closest('[data-key]')
  if (!button) return
  const k = button.dataset.key, read = button.dataset.read === 'true'
  const [series, number] = [k.slice(0, k.indexOf(':')), Number(k.slice(k.indexOf(':') + 1))]
  if (busy.has(k)) return
  busy.add(k); problem = undefined; draw()
  try {
    const updated = await app.latest(app.call('mark_chapter', {number, read, series}))
    const swap = c => key(c) === k ? updated : c
    if (recent) recent = recent.map(swap)
    latest = latest.map(s => s.series !== series ? s : {...s, latest: s.latest && swap(s.latest), newer: updated.newer})
  } catch (error) { problem = error.message }
  busy.delete(k)
  draw()
})
app.started.catch(error => failed('The host did not start the app: ' + error.message))
`

export const LATEST: AppUri = 'ui://opm/latest'

// The page T3 shows beside latest_chapters: each series' recent chapters, marked read or unread with one tap.
export const latestResource = layerMcpApp({
	document: mcpAppDocument({
		body: '<div id="out" aria-live="polite"><div class="note">Loading chapters…</div></div>',
		script: SCRIPT,
		style: '',
		title: 'Latest chapters',
		tool: 'latest_chapters'
	}),
	name: 'Latest chapters',
	uri: LATEST
})
