import {layerMcpApp, mcpAppDocument} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

const SCRIPT = `
const out = document.getElementById('out'), esc = app.esc
let summary, days
const failed = message => { out.innerHTML = '<div class="note bad" role="alert">' + esc(message) + '</div>' }
const MODE = {flight: 'Flight', train: 'Train', bus: 'FlixBus'}

app.onResult(result => {
  if (result?.isError) return failed(app.textOf(result) || 'Trips could not read the itinerary.')
  if (typeof result?.structuredContent?.coming !== 'number') return
  summary = result.structuredContent
  days = undefined
  draw()
  app.latest(app.call('itinerary_legs', {})).then(value => { days = value.days; draw() }).catch(error => { days = {failed: error.message}; draw() })
})

function leg(l) {
  return '<li><div class="x-row"><span class="x-dot ' + (l.status === 'error' ? 'x-bad' : l.status === 'warning' ? 'x-warn' : 'x-ok') + '" aria-hidden="true"></span><span class="x-main"><span>' + esc(l.route) + '</span>'
    + '<small>' + (l.was ? '<s>' + esc(l.was) + '</s> ' : '') + esc(l.departs) + '–' + esc(l.arrives) + ' · ' + MODE[l.mode] + ' ' + esc(l.number) + '</small>'
    + l.changes.map(c => '<small class="' + (l.status === 'error' ? 'x-bad' : '') + '">' + esc(c) + '</small>').join('') + '</span></div></li>'
}
function draw() {
  const head = '<div class="x-head"><b>' + (summary.coming ? summary.coming + (summary.coming === 1 ? ' leg ahead' : ' legs ahead') : 'Nothing ahead') + '</b><span>' + (summary.changed.length ? summary.changed.length + ' changed' : 'No changes') + '</span></div>'
  if (!days) {
    out.innerHTML = head + (summary.changed.length ? '<ul class="x-list">' + summary.changed.map(c => '<li><div class="x-row"><span class="x-dot x-warn" aria-hidden="true"></span><span class="x-main"><span>' + esc(c.route) + '</span><small>' + esc(c.date) + ' · ' + c.changes.map(esc).join(' · ') + '</small></span></div></li>').join('') + '</ul>' : '') + '<div class="note">Loading the itinerary…</div>'
    return
  }
  if (days.failed) { out.innerHTML = head + '<div class="note bad" role="alert">' + esc(days.failed) + '</div>'; return }
  out.innerHTML = head + days.map(d => '<h2 style="margin:8px 0 2px;font-size:12px;color:var(--muted)">' + esc(d.title) + '</h2><ul class="x-list">' + d.legs.map(leg).join('') + '</ul>').join('')
}
app.started.catch(error => failed('The host did not start the app: ' + error.message))
`

export const ITINERARY: AppUri = 'ui://trips/itinerary'

// The page T3 shows beside show_itinerary: every coming leg by day, with what changed marked where it happened.
export const itineraryResource = layerMcpApp({
	document: mcpAppDocument({
		body: '<div id="out" aria-live="polite"><div class="note">Loading the itinerary…</div></div>',
		script: SCRIPT,
		style: '',
		title: 'Itinerary',
		tool: 'show_itinerary'
	}),
	name: 'Itinerary',
	uri: ITINERARY
})
