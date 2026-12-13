import {mcpAppDocument} from '@deslop/runtime/server/mcp-app'

const STYLE = `
.head{display:flex;align-items:baseline;gap:12px;padding-bottom:8px;flex-wrap:wrap}
.head b{font-size:14px}.head span,.axis,.ms{color:var(--muted);font:12px var(--mono)}
.failure,.error{color:var(--bad);overflow-wrap:anywhere;padding-block:6px}
.failure{border-top:1px solid var(--rule)}.failure div{color:var(--fg)}
details{border-top:1px solid var(--rule)}
summary,.axis{display:grid;grid-template-columns:minmax(0,43%) minmax(0,1fr) 64px;gap:8px;align-items:center}
.axis{min-height:26px;font-size:11px}.axis span{display:flex;justify-content:space-between}
summary{cursor:pointer;min-height:32px;font:12px var(--mono)}
summary::-webkit-details-marker{display:none}
summary:focus-visible,button:focus-visible{outline:2px solid currentColor;outline-offset:-2px}
details[open] summary{background:color-mix(in oklch,var(--fg) 7%,transparent)}
.name{display:flex;min-width:0;gap:4px;padding-left:min(25%,var(--indent))}
.name::before{content:'▸';color:var(--muted)}details[open] .name::before{content:'▾'}
.name span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.failed .name{color:var(--bad);font-weight:600}.failed .name::before{content:'!';color:inherit}
.track{height:12px;position:relative;overflow:hidden;background:color-mix(in oklch,var(--fg) 5%,transparent)}
.track i{position:absolute;height:100%;min-width:2px;border-radius:2px;background:var(--color-text-info,#588bd3)}
.failed i{background:var(--bad)}.ms{text-align:right;font-size:11px}
.detail{font:12px/1.5 var(--mono);overflow-wrap:anywhere;padding:4px 0 10px}
.detail span{color:var(--muted)}.detail .warn{color:var(--bad)}
button{font:inherit;color:inherit;background:transparent;border:1px solid var(--rule);padding:6px 10px;cursor:pointer;border-radius:6px;margin-block:6px}
@media(pointer:coarse){summary,button{min-height:44px}}
`

const SCRIPT = `
const out = document.getElementById('out')
const esc = text => String(text).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c])
const ms = n => n >= 1000 ? (n / 1000).toFixed(1) + ' s' : n > 0 && n < 0.1 ? '&lt;0.1 ms' : (n >= 10 ? Math.round(n) : n) + ' ms'
const failed = message => '<div class="note bad" role="alert">' + esc(message) + '</div>'
let generation = 0

// Each verdict owns its DOM and pending calls, even when the host replays the same trace ID.
app.onResult(async result => {
  const request = ++generation
  const v = result?.structuredContent
  if (result?.isError || typeof v?.id !== 'string') {
    out.innerHTML = failed(app.textOf(result) || 'The trace could not be read.')
    return
  }
  out.innerHTML = '<div class="head"><b>' + Number(v.spans) + (v.spans === 1 ? ' span' : ' spans') + '</b><span>' + ms(Number(v.ms)) + '</span><span>' + esc(v.id.slice(0, 8)) + '</span></div>'
    + (v.failure ? '<div class="failure">Failed in <b>' + esc(v.failure.name) + '</b> · ' + esc(v.failure.app) + '<div>' + esc(v.failure.error) + '</div></div>' : '')
    + '<div id="rows"><div class="note">Loading spans…</div></div>'
  const rows = document.getElementById('rows')
  try {
    const trace = await app.call('trace_waterfall', {id: v.id})
    if (generation !== request) return
    if (trace?.id !== v.id) throw new Error('The trace changed. Open the trace again.')
    if (!trace.spans.length) {
      rows.innerHTML = '<div class="note">No spans recorded</div>'
      return
    }
    const pct = n => Math.max(0, Math.min(100, n * 100 / Math.max(trace.ms, 0.001)))
    rows.innerHTML = '<div class="axis">Span<span>0 <b>' + ms(Number(trace.ms)) + '</b></span></div>'
      + trace.spans.map(span =>
        '<details' + (span.failed ? ' class="failed"' : '') + '><summary title="' + esc(span.app + ' · ' + span.name) + '">'
        + '<div class="name" style="--indent:' + Number(span.depth) * 8 + 'px"><span>' + esc(span.name) + '</span></div>'
        + '<div class="track"><i style="left:min(calc(100% - 2px),' + pct(span.at) + '%);width:' + pct(span.ms) + '%"></i></div>'
        + '<div class="ms">' + ms(Number(span.ms)) + '</div></summary>'
        + (span.error && span.error !== v.failure?.error ? '<div class="error">' + esc(span.error) + '</div>' : '')
        + '<div class="detail"></div></details>'
      ).join('')
    rows.querySelectorAll('details').forEach((row, i) => {
      const span = trace.spans[i]
      let version = 0
      row.ontoggle = async () => {
        const opening = ++version
        const pane = row.querySelector('.detail')
        pane.replaceChildren()
        if (!row.open || generation !== request) return
        const current = () => generation === request && version === opening && row.open
        pane.textContent = 'Loading…'
        try {
          const detail = await app.call('trace_span', {id: trace.id, spanId: span.spanId})
          if (!current()) return
          const attrs = Object.entries(detail.attributes).map(([key, value]) => '<div><span>' + esc(key) + '</span> ' + esc(value) + '</div>')
          const logs = detail.logs.map(log => '<div class="' + (log.level === 'error' || log.level === 'warn' ? 'warn' : '') + '"><span>' + esc(log.level) + '</span> ' + esc(log.message) + '</div>')
          pane.innerHTML = '<div>' + esc(span.app) + ' · ' + esc(span.name) + ' · +' + ms(Number(span.at)) + '</div>'
            + '<button type="button">Share span ID with agent</button>'
            + (attrs.join('') + logs.join('') || '<div>No attributes or logs</div>')
            + (detail.more ? '<span>Showing the first ' + logs.length + ' log lines</span>' : '')
          const share = pane.querySelector('button')
          share.onclick = async () => {
            if (!current()) return
            share.disabled = true
            try {
              await app.tell('Trace ' + trace.id + ', span ' + span.spanId)
              if (current()) share.textContent = 'Span ID shared'
            } catch {
              if (!current()) return
              share.disabled = false
              share.textContent = 'Couldn’t share span ID. Retry'
            }
          }
        } catch (error) {
          if (current()) pane.innerHTML = failed(error.message)
        }
      }
    })
  } catch (error) {
    if (generation === request) rows.innerHTML = failed(error.message)
  }
})
app.started.catch(error => { generation++; out.innerHTML = failed('The host did not start the app. ' + error.message) })
`

export const WATERFALL_HTML = mcpAppDocument({
	body: '<div id="out"><div class="note">Loading the trace…</div></div>',
	script: SCRIPT,
	style: STYLE,
	title: 'Trace waterfall',
	tool: 'show_trace'
})
