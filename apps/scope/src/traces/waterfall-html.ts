import {mcpAppDocument} from '@deslop/runtime/server/mcp-app'

const STYLE = `
.head{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;padding-bottom:8px}
.head b{font-size:14px;font-weight:600}.head span{color:var(--muted);font:12px var(--mono)}
.fail{display:flex;gap:8px;align-items:baseline;padding:8px 0;border-top:1px solid var(--rule);color:var(--bad)}
.fail i{font-style:normal;color:var(--fg);overflow-wrap:anywhere}
.grid{display:grid;grid-template-columns:minmax(110px,36%) 1fr;column-gap:10px;border-top:1px solid var(--rule)}
.ax{display:contents}.ax>div{position:relative;height:22px;border-bottom:1px solid var(--rule);font:10.5px/22px var(--mono);color:var(--muted)}
.ax em{position:absolute;top:0;font-style:normal;transform:translateX(-50%)}.ax em:first-child{transform:none}
.row{display:contents;cursor:pointer}
.row>div{min-width:0;height:22px;border-bottom:1px solid color-mix(in oklch,var(--rule) 55%,transparent)}
.row.on>div{background:color-mix(in oklch,var(--fg) 7%,transparent)}
@media(hover:hover){.row:hover>div{background:color-mix(in oklch,var(--fg) 4%,transparent)}}
.name{display:flex;align-items:center;gap:6px;white-space:nowrap;overflow:hidden;font:12px var(--mono)}
.name s{text-decoration:none;overflow:hidden;text-overflow:ellipsis}.name u{text-decoration:none;color:var(--muted);flex:none}
.row.bad .name s{color:var(--bad)}
.track{position:relative;background:repeating-linear-gradient(90deg,transparent 0 calc(25% - 1px),color-mix(in oklch,var(--rule) 50%,transparent) calc(25% - 1px) 25%)}
.bar{position:absolute;top:6px;height:10px;min-width:2px;border-radius:2px;background:var(--c)}
.row.bad .bar{background:var(--bad)}
.ms{position:absolute;top:0;font:10.5px/22px var(--mono);color:var(--muted);white-space:nowrap}
.ms.over{top:4px;right:0;padding:0 4px;line-height:14px;border-radius:2px;background:var(--color-background-primary,Canvas)}
.err,.det{grid-column:1/-1;padding:3px 0 6px;font-size:12px;overflow-wrap:anywhere;border-bottom:1px solid color-mix(in oklch,var(--rule) 55%,transparent)}
.err{color:var(--bad)}
.det{display:grid;gap:2px;font:11.5px/1.4 var(--mono)}.det i{font-style:normal;color:var(--muted)}.det .warn{color:var(--bad)}
@media(max-width:480px){.grid{grid-template-columns:44% 1fr;column-gap:6px}}
`

const SCRIPT = `
const out = document.getElementById('out')
const PALETTE = ['oklch(0.68 0.14 250)', 'oklch(0.7 0.13 160)', 'oklch(0.74 0.13 75)', 'oklch(0.66 0.17 320)', 'oklch(0.7 0.12 200)', 'oklch(0.68 0.15 30)']
const colors = new Map()
const colorOf = name => colors.get(name) ?? (colors.set(name, PALETTE[colors.size % PALETTE.length]), colors.get(name))
const esc = text => String(text).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c])
const ms = value => value >= 1000 ? (value / 1000).toFixed(value >= 10000 ? 0 : 1) + ' s' : value > 0 && value < 0.1 ? '<0.1 ms' : (value >= 10 ? Math.round(value) : value) + ' ms'
const failed = message => { out.innerHTML = '<div class="note bad">' + esc(message) + '</div>' }

let traceId, current, head = '', rows = []
const open = new Map()
let opens = 0

// The waterfall starts from a successful verdict, so a failed read never turns into a grid.
app.onResult(result => {
  if (result?.isError) return failed(app.textOf(result) || 'The trace could not be read.')
  const v = result?.structuredContent
  if (typeof v?.id !== 'string' || v.id === traceId) return
  traceId = v.id
  const spans = Number(v.spans)
  head = '<div class="head"><b>' + spans + (spans === 1 ? ' span' : ' spans') + '</b><span>' + ms(Number(v.ms)) + '</span><span>' + esc(v.id.slice(0, 8)) + '</span></div>'
    + (v.failure ? '<div class="fail">●<span>Failed in <b>' + esc(v.failure.name) + '</b> · ' + esc(v.failure.app) + ' <i>' + esc(v.failure.error) + '</i></span></div>' : '')
  out.innerHTML = head + '<div class="note">Loading spans…</div>'
  app.call('trace_waterfall', {id: v.id}).then(draw).catch(error => failed(error.message))
})

// Spans arrive in tree order with their depth; repeated healthy siblings of one app fold into one row so a retry loop reads as one line.
function treeOf(spans) {
  const roots = [], stack = []
  for (const span of spans) {
    const node = {...span, kids: []}
    while (stack.length && stack.at(-1).depth >= span.depth) stack.pop()
    ;(stack.at(-1)?.kids ?? roots).push(node)
    stack.push(node)
  }
  return roots
}
const broken = node => node.failed || node.kids.some(broken)
const size = node => 1 + node.kids.reduce((sum, kid) => sum + size(kid), 0)
function rowsOf(nodes, level, parentApp, found = []) {
  for (let i = 0; i < nodes.length;) {
    let j = i + 1
    while (j < nodes.length && nodes[j].name === nodes[i].name && nodes[j].app === nodes[i].app && !broken(nodes[i]) && !broken(nodes[j])) j++
    const group = nodes.slice(i, j), node = group[0]
    found.push({app: node.app, error: node.kids.some(kid => kid.error === node.error) ? undefined : node.error, failed: node.failed, level, name: node.name, nested: group.length > 1 ? group.reduce((sum, n) => sum + size(n) - 1, 0) : 0, segments: group, showApp: node.app !== parentApp})
    if (group.length === 1) rowsOf(node.kids, level + 1, node.app, found)
    i = j
  }
  return found
}
function ticks(total) {
  // A sub-millisecond trace would label every tick <0.1 ms.
  if (total < 1) return [0]
  const wanted = total / 4, magnitude = 10 ** Math.floor(Math.log10(wanted))
  const step = [1, 2, 5, 10].map(m => m * magnitude).find(c => c >= wanted)
  return Array.from({length: Math.floor(total / step) + 1}, (_, i) => i * step)
}
const slowest = row => row.segments.reduce((a, b) => (b.ms > a.ms ? b : a))

function draw(trace) {
  current = trace
  const total = Math.max(trace.ms, 0.001), pct = value => Math.min(100, (value / total) * 100)
  rows = rowsOf(treeOf(trace.spans), 0, undefined)
  const axis = '<div class="ax"><div></div><div>' + ticks(trace.ms).map(t => '<em style="left:' + pct(t) + '%">' + ms(t) + '</em>').join('') + '</div></div>'
  const body = rows.map((row, index) => {
    const end = Math.max(...row.segments.map(s => s.at + s.ms))
    const label = row.segments.length > 1 ? row.segments.length + '× ≤' + ms(slowest(row).ms) : ms(slowest(row).ms)
    const start = pct(Math.min(...row.segments.map(s => s.at))), pad = 'padding-left:' + row.level * 8 + 'px'
    // The duration sits after the bar, before it when the bar reaches the end, and on it when the bar fills the track.
    const place = pct(end) <= 78 ? '" style="left:' + pct(end) + '%;padding-left:6px' : start >= 22 ? '" style="right:' + (100 - start) + '%;padding-right:6px' : ' over'
    return '<div class="row' + (row.failed ? ' bad' : '') + (open.has(index) ? ' on' : '') + '" data-i="' + index + '" title="' + esc(row.name) + '">'
      + '<div class="name" style="' + pad + '"><s>' + esc(row.name) + '</s>'
      + (row.segments.length > 1 ? '<u>×' + row.segments.length + (row.nested ? ' +' + row.nested : '') + '</u>' : '')
      + (row.showApp ? '<u>' + esc(row.app) + '</u>' : '') + '</div>'
      + '<div class="track" style="--c:' + colorOf(row.app) + '">'
      + row.segments.map(s => '<span class="bar" style="left:' + pct(s.at) + '%;width:' + pct(s.ms) + '%"></span>').join('')
      + '<span class="ms' + place + '">' + label + '</span>'
      + '</div></div>'
      + (row.failed && row.error ? '<div class="err" style="' + pad + '">' + esc(row.error) + '</div>' : '')
      + (open.has(index) ? '<div class="det" style="' + pad + '">' + open.get(index) + '</div>' : '')
  }).join('')
  out.innerHTML = head + '<div class="grid">' + axis + body + '</div><div class="note">Tap a span for its attributes and logs; the agent is told which ones you open.</div>'
}

// Opening a span shows its attributes and logs here and tells the agent which span the user means, with those lines.
out.addEventListener('click', async event => {
  const element = event.target.closest('.row')
  if (!element) return
  const index = Number(element.dataset.i), row = rows[index], span = slowest(row)
  const redraw = () => draw(current)
  if (open.has(index)) { open.delete(index); return redraw() }
  // Each open carries its own marker, so only the latest read of a row lands.
  const loading = '<i data-open="' + ++opens + '">Loading…</i>'
  open.set(index, loading)
  redraw()
  try {
    const detail = await app.call('trace_span', {id: traceId, spanId: span.spanId})
    // A row closed or reopened while it loaded keeps its newer state, and the agent is told only once.
    if (open.get(index) !== loading) return
    const attributes = Object.entries(detail.attributes).map(([key, value]) => '<div><i>' + esc(key) + '</i> ' + esc(value) + '</div>')
    const logs = detail.logs.map(log => '<div class="' + (log.level === 'error' || log.level === 'warn' ? 'warn' : '') + '"><i>' + esc(log.level) + '</i> ' + esc(log.message) + '</div>')
    const rest = detail.more ? '<i>The first ' + detail.logs.length + ' lines; the agent reads the rest with search_logs.</i>' : ''
    open.set(index, (attributes.join('') + logs.join('') + rest) || '<i>No attributes or logs</i>')
    app.tell('In trace ' + traceId + ' the user opened ' + span.name + ' (span ' + span.spanId + ', ' + span.app + ', ' + ms(span.ms) + ' at ' + ms(span.at) + ')' + (detail.logs.length ? '; its logs: ' + detail.logs.slice(0, 10).map(log => log.level + ' ' + log.message.slice(0, 200)).join(' | ') : '; it has no logs') + '.')
      .catch(error => out.insertAdjacentHTML('beforeend', '<div class="note bad">Could not tell the agent: ' + esc(error.message) + '</div>'))
  } catch (error) {
    if (open.get(index) !== loading) return
    open.set(index, '<span class="warn">' + esc(error.message) + '</span>')
  }
  redraw()
})
app.started.catch(error => failed('The host did not start the app: ' + error.message))
`

// The page T3 shows beside show_trace: it reads the spans itself, so they never enter the model's context.
export const WATERFALL_HTML = mcpAppDocument({
	body: '<div id="out"><div class="note">Loading the trace…</div></div>',
	script: SCRIPT,
	style: STYLE,
	title: 'Trace waterfall',
	tool: 'show_trace'
})
