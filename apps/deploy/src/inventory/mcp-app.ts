import {layerMcpApp, mcpAppDocument} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

const STYLE = `
.hist{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;padding:4px 0 8px}
.hist figure{margin:0}.hist figcaption{display:flex;justify-content:space-between;font-size:12px;color:var(--muted)}
.hist figcaption b{color:var(--fg);font-weight:600}
.hist svg{display:block;width:100%;height:36px;overflow:visible}
.hist polyline{fill:none;stroke:currentColor;stroke-width:1.5;vector-effect:non-scaling-stroke}
.top{font:11.5px/1.5 var(--mono);color:var(--muted);padding-bottom:6px}
h2{margin:8px 0 2px;font-size:12px;font-weight:600;color:var(--muted)}
.tree{font:11.5px/1.5 var(--mono)}
@media(max-width:420px){.hist{grid-template-columns:1fr}}
`

const SCRIPT = `
const out = document.getElementById('out'), esc = app.esc
let list, history, minutes = 60, requests = 0, open = new Map(), opens = 0
const WINDOWS = [[60, '1 h'], [1440, '24 h'], [10080, '7 d']]
const failed = message => { out.innerHTML = '<div class="note bad" role="alert">' + esc(message) + '</div>' }
// Deploy names a failure only for an item that is not quiet, so it alone marks a row.
const rank = item => item.failure ? 0 : 1
const dot = item => '<span class="x-dot ' + (item.failure ? 'x-bad' : 'x-ok') + '" aria-hidden="true"></span>'

app.onResult(result => {
  if (result?.isError) return failed(app.textOf(result) || 'Deploy could not list the machine.')
  if (!Array.isArray(result?.structuredContent?.apps)) return
  list = result.structuredContent
  open = new Map()
  draw()
  readHistory()
})

function readHistory() {
  const request = ++requests
  history = undefined
  draw()
  app.latest(app.call('read_resource_history', {minutes, series: true}))
    .then(value => { if (request === requests) { history = value; draw() } })
    .catch(error => { if (request === requests) { history = {failed: error.message}; draw() } })
}

function spark(values) {
  const points = [], width = 100
  values.forEach((value, i) => { if (value !== null && value !== undefined) points.push((i / Math.max(1, values.length - 1)) * width + ',' + (36 - (Math.min(100, value) / 100) * 34)) })
  return '<svg viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true"><polyline points="' + points.join(' ') + '"/></svg>'
}
function chart(label, summary, values) {
  const pct = value => value === undefined ? '–' : Math.round(value) + '%'
  return '<figure aria-label="' + label + ' ' + pct(summary.last) + ', peak ' + pct(summary.max) + '"><figcaption><span>' + label + '</span><b>' + pct(summary.last) + '</b></figcaption>'
    + spark(values ?? []) + '<figcaption><span>min ' + pct(summary.min) + '</span><span>max ' + pct(summary.max) + '</span></figcaption></figure>'
}
function historyHtml() {
  const tabs = '<div class="x-tabs" role="group" aria-label="History window">' + WINDOWS.map(([value, label]) => '<button class="x-btn" data-window="' + value + '" aria-pressed="' + (value === minutes) + '">' + label + '</button>').join('') + '</div>'
  if (!history) return tabs + '<div class="note" aria-live="polite">Loading history…</div>'
  if (history.failed) return tabs + '<div class="note bad">' + esc(history.failed) + '</div>'
  const s = history.series ?? {}
  return tabs + (history.stale ? '<div class="note bad">Readings stopped; this history is stale.</div>' : '') + (history.error ? '<div class="note bad">' + esc(history.error) + '</div>' : '')
    + '<div class="hist">' + chart('CPU', history.cpuPct, s.cpuPct) + chart('Memory', history.memoryPct, s.memoryPct) + chart('Disk', history.diskPct, s.diskPct) + '</div>'
    + (history.apps.length ? '<div class="top">' + history.apps.slice(0, 6).map(a => esc(a.name) + ' ' + a.mib + ' MiB' + (a.cpu === undefined ? '' : ' ' + Math.round(a.cpu) + '%')).join(' · ') + '</div>' : '')
}
function tree(nodes, depth = 0) {
  return (nodes ?? []).map(n => '<div style="padding-left:' + depth * 10 + 'px">' + esc(n.name) + ' <span class="x-dim">' + n.mib + ' MiB' + (n.cpu === undefined ? '' : ' · ' + Math.round(n.cpu) + '%') + '</span></div>' + tree(n.children, depth + 1)).join('')
}
function row(kind, item, sub) {
  const key = kind + ':' + item.id, detail = open.get(key)
  return '<li><button class="x-row" data-key="' + esc(key) + '" aria-expanded="' + (detail !== undefined) + '">' + dot(item)
    + '<span class="x-main"><span>' + esc(item.name) + '</span><small>' + esc(sub) + '</small></span></button>'
    + (detail !== undefined ? '<div class="x-detail">' + detail + '</div>' : '') + '</li>'
}
function since(item) { return item.since ? ' · since ' + new Date(item.since).toLocaleString(undefined, {dateStyle: 'short', timeStyle: 'short'}) : '' }
function draw() {
  if (!list) return
  const apps = [...list.apps].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
  const jobs = [...(list.jobs ?? [])].sort((a, b) => rank(a) - rank(b))
  const bad = apps.filter(a => a.failure).length + jobs.filter(j => j.failure).length + (list.exposures ?? []).filter(e => e.failure).length
  out.innerHTML = '<div class="x-head"><b>' + (bad ? bad + ' failing' : 'All healthy') + '</b><span>' + apps.length + ' apps · ' + jobs.length + ' jobs · ' + (list.exposures ?? []).length + ' exposures</span></div>'
    + historyHtml()
    + (list.errors ?? []).map(e => '<div class="note bad">' + esc(e) + '</div>').join('')
    + '<h2>Apps</h2><ul class="x-list">' + apps.map(a => row('app', a, a.failure ?? (a.state + (a.ports?.length ? ' · :' + a.ports.join(' :') : '') + since(a)))).join('') + '</ul>'
    + (jobs.length ? '<h2>Jobs</h2><ul class="x-list">' + jobs.map(j => row('job', j, j.failure ?? ((j.running ? 'running' : 'idle') + (j.next ? ' · next ' + new Date(j.next).toLocaleString(undefined, {dateStyle: 'short', timeStyle: 'short'}) : '')))).join('') + '</ul>' : '')
    + (list.exposures?.length ? '<h2>HTTPS</h2><ul class="x-list">' + list.exposures.map(e => row('exposure', e, e.failure ?? (e.access + (e.port ? ' → :' + e.port : '')))).join('') + '</ul>' : '')
    + (list.nextCursor ? '<div class="note">More rows on the next page; ask the agent to continue.</div>' : '')
}

out.addEventListener('click', async event => {
  const windowButton = event.target.closest('[data-window]')
  if (windowButton) { minutes = Number(windowButton.dataset.window); return readHistory() }
  const button = event.target.closest('[data-key]')
  if (!button) return
  const key = button.dataset.key
  if (open.has(key)) { open.delete(key); return draw() }
  const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)]
  const item = [...list.apps, ...(list.jobs ?? []), ...(list.exposures ?? [])].find(i => String(i.id) === id)
  const facts = [item.failure && '<div class="x-bad">' + esc(item.failure) + '</div>', item.url && '<div>' + esc(item.url) + '</div>'].filter(Boolean).join('')
  if (kind !== 'app') { open.set(key, facts || '<span class="x-dim">Nothing more to show</span>'); return draw() }
  if (item.processes) { open.set(key, facts + '<div class="tree">' + tree(item.processes) + '</div>'); return draw() }
  const loading = facts + '<span class="x-dim" data-open="' + ++opens + '">Loading processes…</span>'
  open.set(key, loading)
  draw()
  try {
    const focused = await app.latest(app.call('list_apps', {app: item.name, limit: 5, processLimit: 30}))
    if (open.get(key) !== loading) return
    const found = focused.apps.find(a => a.id === item.id)
    open.set(key, facts + (found?.processes?.length ? '<div class="tree">' + tree(found.processes) + '</div>' : '<span class="x-dim">No processes</span>'))
  } catch (error) {
    if (open.get(key) !== loading) return
    open.set(key, facts + '<span class="x-bad">' + esc(error.message) + '</span>')
  }
  draw()
})
app.started.catch(error => failed('The host did not start the app: ' + error.message))
`

export const HEALTH: AppUri = 'ui://deploy/health'

// The page T3 shows beside list_apps: what is failing first, the machine's recent CPU, memory and disk, and an app's processes on tap, read by the page so they never enter the model's context.
export const healthResource = layerMcpApp({
	document: mcpAppDocument({
		body: '<div id="out" aria-live="polite"><div class="note">Loading the machine…</div></div>',
		script: SCRIPT,
		style: STYLE,
		title: 'Deploy health',
		tool: 'list_apps'
	}),
	name: 'Deploy health',
	uri: HEALTH
})
