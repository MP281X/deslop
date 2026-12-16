import {
	Array,
	Duration,
	Effect,
	Formatter,
	Function,
	HashSet,
	Layer,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {APP_TITLES} from '@deslop/components/apps'
import {appMarks} from '@deslop/components/marks'
import {appView, layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {CompactLog, ToolAttributes} from '#search/contract.ts'
import {attributesFlat, compactLog} from '#search/results.ts'
import {AppName, SpanId, SpanLocator, TelemetryError, TraceId, appName} from '#telemetry/contract.ts'
import type {Attributes, DiagnosticLog, TraceSpan, TraceTree} from '#telemetry/contract.ts'
import {HTTP_REASONS} from '#telemetry/screen.ts'
import {Telemetry, asTelemetryError} from '#telemetry/server.ts'
import {brokenSpans, diagnosis} from '#telemetry/shared.ts'

const WATERFALL: AppUri = 'ui://scope/trace-waterfall'
const SPAN_VIEW: AppUri = 'ui://scope/trace-span'
// The failing span's own lines the model reads; the page shows every span's.
const FAILURE_LOGS = 10
const SPAN_LOGS = 50
// Bound inline waterfall rows so one show_trace answer carries all key failures and timing offsets without extra calls or token bloat.
const TIMELINE_CAP = 12
const FAILURE_CAP = 8

const INLINE_STYLE = `
#out .scope-mcp{font:400 13px/20px var(--font-sans,system-ui,sans-serif);color:var(--ink);font-variant-numeric:tabular-nums;min-width:0}
#out .scope-mcp [hidden]{display:none}
#out .scope-head{display:flex;align-items:center;gap:8px;min-height:36px;border-bottom:1px solid var(--hairline);font-weight:500;min-width:0}
#out .scope-head-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#out .scope-head-meta{margin-inline-start:auto;color:var(--ink3);font-weight:400;white-space:nowrap;flex:none}
#out .scope-logo{width:16px;height:16px;display:block;flex:none;image-rendering:pixelated;object-fit:contain}
#out .scope-rows{display:flex;flex-direction:column}
#out .scope-spanrow,#out .scope-tracerow{appearance:none;background:none;border:0;color:inherit;cursor:pointer;display:grid;align-items:center;width:100%;min-width:0;text-align:start;font:400 13px/20px var(--font-sans,system-ui,sans-serif);letter-spacing:inherit;padding:0 4px;border-radius:4px;min-height:32px}
#out .scope-spanrow{grid-template-columns:clamp(88px,26%,156px) minmax(0,1fr);gap:8px}
#out .scope-spanrow>span:first-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#out .scope-spanrow:hover,#out .scope-spanrow[aria-expanded='true'],#out .scope-tracerow:hover,#out .scope-tracerow[aria-expanded='true']{background:var(--hover)}
#out .scope-spanrow:focus-visible,#out .scope-tracerow:focus-visible{outline:2px solid var(--ink);outline-offset:-2px}
#out .scope-scale{height:10px;position:relative;display:block;min-width:0;background:linear-gradient(to right,var(--hairline) 1px,transparent 1px) 0 0/25% 100%,var(--track);border-inline-end:1px solid var(--hairline)}
#out .scope-scale>i{display:block;position:absolute;top:1px;bottom:1px;min-width:4px;background:var(--ink3);border-radius:4px}
#out .scope-scale>i.scope-failed-bar{background:repeating-linear-gradient(120deg,var(--error) 0 4px,color-mix(in srgb,var(--error) 55%,transparent) 4px 5px)}
#out .scope-attr{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:4px 12px;min-height:28px;padding:4px;font:400 12px/16px var(--font-mono,ui-monospace,monospace);color:var(--ink2);min-width:0}
#out .scope-attr>b{margin-inline-end:auto;font-weight:500;color:var(--error);overflow-wrap:anywhere}
#out .scope-attr>.scope-detail{color:var(--ink3);overflow-wrap:anywhere}
#out .scope-tracerow{grid-template-columns:minmax(0,1fr) auto 76px;gap:8px;border-top:1px solid var(--hairline);border-radius:0;font:400 12px/20px var(--font-mono,ui-monospace,monospace)}
#out .scope-tracerow:first-child{border-top:0}
#out .scope-tracerow>.scope-trace-main{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#out .scope-tracerow>.scope-trace-sub{color:var(--ink3);font:400 12px/16px var(--font-sans,system-ui,sans-serif);white-space:nowrap}
#out .scope-tracerow>.scope-trace-dur{text-align:end;font-weight:500;white-space:nowrap}
#out .scope-tracerow[data-failed]>.scope-trace-dur{color:var(--error)}
#out .scope-err-line{padding:8px 0 4px;font-weight:500;color:var(--error);overflow-wrap:anywhere}
#out .scope-kv{display:grid;grid-template-columns:minmax(88px,32%) minmax(0,1fr);gap:4px 8px;padding:4px 0;border-top:1px solid var(--hairline);font:400 12px/16px var(--font-mono,ui-monospace,monospace);align-items:baseline}
#out .scope-kv:first-child{border-top:0}
#out .scope-kv>span:first-child{color:var(--ink3);overflow-wrap:anywhere}
#out .scope-kv>span:last-child{color:var(--ink);overflow-wrap:anywhere}
#out .scope-log{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 8px;padding:4px 0;border-top:1px solid var(--hairline);font:400 12px/16px var(--font-mono,ui-monospace,monospace);align-items:baseline}
#out .scope-log>span:first-child{color:var(--ink3);white-space:nowrap}
#out .scope-log>span:last-child{overflow-wrap:anywhere}
#out .scope-log[data-level='error']>span:last-child{color:var(--error)}
#out .scope-log[data-level='warn']>span:last-child{color:var(--warning)}
#out .scope-note{margin:4px 0 0;padding:4px;color:var(--ink3);font:400 12px/16px var(--font-sans,system-ui,sans-serif)}
@container view (width < 385px){
#out .scope-mcp,#out .scope-spanrow{font-size:12px}
#out .scope-attr{gap:4px 8px}
#out .scope-tracerow{grid-template-columns:minmax(0,1fr) auto 64px;gap:4px}
#out .scope-kv{grid-template-columns:minmax(0,1fr)}
}
@media (pointer:coarse){
#out .scope-spanrow,#out .scope-tracerow{min-height:44px}
}
`

const INLINE_HELPERS = `
const MARKS = ${Formatter.formatJson(appMarks)}
const TITLES = ${Formatter.formatJson(APP_TITLES)}
const REASONS = ${Formatter.formatJson(HTTP_REASONS)}
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
const NBSP = '\\u00a0'
const el = (tag, cls, text) => {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (text !== undefined) node.textContent = text
  return node
}
const appKey = name => typeof name === 'string' ? name.replace(/-(?:server|web|iphone|client|ios)$/u, '') : ''
const titleOf = name => {
  const key = appKey(name)
  return TITLES[key] ?? (key ? key[0].toUpperCase() + key.slice(1) : '')
}
const logoOf = (name, label) => {
  const src = MARKS[appKey(name)]
  if (!src) return null
  const img = el('img', 'scope-logo')
  img.src = src
  img.width = 16
  img.height = 16
  img.alt = label ?? ''
  return img
}
const fmtNum = (value, decimals) => Number(value.toFixed(decimals)).toLocaleString('en-US', {maximumFractionDigits: decimals})
const exactTime = ms => (ms > 0 && ms < 0.001 ? '<0.001' : Number(ms.toFixed(3))) + NBSP + 'ms'
const fmtDur = raw => {
  const ms = Number(raw)
  if (!Number.isFinite(ms) || ms <= 0) return '0' + NBSP + 'ms'
  if (ms < 0.1) return '<0.1' + NBSP + 'ms'
  if (ms < 1000) return fmtNum(ms, ms < 1 ? 2 : 1) + NBSP + 'ms'
  if (ms < 60000) return fmtNum(ms / 1000, 1) + NBSP + 's'
  if (ms < 3600000) {
    const mins = Math.floor(ms / 60000)
    const secs = Math.round((ms % 60000) / 1000)
    return secs > 0 ? mins + NBSP + 'min ' + secs + NBSP + 's' : mins + NBSP + 'min'
  }
  return fmtNum(ms / 3600000, 1) + NBSP + 'h'
}
const fmtUtc = iso => {
  const m = typeof iso === 'string' && /^(\\d{4})-(\\d{2})-(\\d{2})T(\\d{2}:\\d{2}:\\d{2})/u.exec(iso)
  if (!m) return String(iso ?? '')
  const day = Number(m[3])
  const month = MONTHS[Number(m[2]) - 1] ?? m[2]
  return day + ' ' + month + ' · ' + m[4]
}
const fmtTime = iso => {
  const m = typeof iso === 'string' && /T(\\d{2}:\\d{2}:\\d{2})/u.exec(iso)
  return m ? m[1] : String(iso ?? '')
}
const fmtHttp = code => {
  const text = String(code)
  return REASONS[text] ? 'HTTP ' + text + ' · ' + REASONS[text] : 'HTTP ' + text
}
const fmtFailure = (text, operation) => {
  if (typeof text !== 'string' || !text) return ''
  let span = '', body = text
  const sep = text.indexOf(': ')
  if (sep > 0) { span = text.slice(0, sep); body = text.slice(sep + 2) }
  const http = /^StatusCode error \\((\\d{3}) (\\w+) (https?:\\/\\/[^\\s)]+)\\)$/u.exec(body)
  if (http) {
    const status = fmtHttp(http[1])
    return span && span !== operation ? span + ' · ' + status : status
  }
  if (span && span === operation) return body
  return text
}
const bindExpandable = root => {
  root.addEventListener('click', event => {
    const button = event.target.closest('button[aria-controls]')
    if (!button) return
    const pane = document.getElementById(button.getAttribute('aria-controls'))
    if (!pane) return
    const opening = pane.hidden
    pane.hidden = !opening
    button.setAttribute('aria-expanded', String(opening))
  })
  root.addEventListener('keydown', event => {
    const button = event.target.closest('button[aria-controls]')
    if (!button) return
    if (event.key === 'Escape') {
      const pane = document.getElementById(button.getAttribute('aria-controls'))
      if (pane && !pane.hidden) {
        pane.hidden = true
        button.setAttribute('aria-expanded', 'false')
        event.preventDefault()
      }
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const buttons = [...root.querySelectorAll('button[aria-controls]')]
      const idx = buttons.indexOf(button)
      const next = buttons[idx + (event.key === 'ArrowDown' ? 1 : -1)]
      if (next) { next.focus(); event.preventDefault() }
    }
  })
}
bindExpandable(out)
`

const WATERFALL_SCRIPT = `
${INLINE_HELPERS}
function render(data) {
  const root = el('div', 'scope-mcp')
  const title = data.operation || (typeof data.id === 'string' ? data.id.slice(0, 7) : 'Trace')
  const head = el('header', 'scope-head')
  const appLabel = titleOf(data.app)
  const logo = logoOf(data.app, appLabel && !title.toLowerCase().startsWith(appLabel.toLowerCase()) ? appLabel : '')
  if (logo) head.append(logo)
  const titleNode = el('span', 'scope-head-title', title)
  titleNode.title = title
  head.append(titleNode, el('span', 'scope-head-meta', fmtDur(data.ms)))
  root.append(head)
  const rows = Array.isArray(data.timeline) ? data.timeline : []
  if (rows.length === 0) {
    root.append(el('p', 'scope-note', 'No spans recorded'))
    return root
  }
  const total = Number(data.ms) > 0 ? Number(data.ms) : 0
  const list = el('div', 'scope-rows')
  list.setAttribute('role', 'group')
  list.setAttribute('aria-label', 'Spans')
  rows.forEach((span, index) => {
    const id = 'scope-attr-' + index
    const offset = Math.max(0, Number(span.offsetMs) || 0)
    const ms = Math.max(0, Number(span.ms) || 0)
    const left = total > 0 ? Math.min(100, Math.max(0, (offset / total) * 100)) : 0
    const width = total > 0 ? Math.min(100 - left, Math.max(0, (ms / total) * 100)) : (ms > 0 ? 100 : 0)
    const button = el('button', 'scope-spanrow')
    button.type = 'button'
    button.setAttribute('aria-expanded', 'false')
    button.setAttribute('aria-controls', id)
    const aria = span.name + ', ' + exactTime(ms) + ' at +' + exactTime(offset) + (span.error ? ', ' + span.error : '')
    button.setAttribute('aria-label', aria)
    const nameNode = el('span', '', span.name)
    nameNode.title = span.name
    const scale = el('span', 'scope-scale')
    scale.setAttribute('aria-hidden', 'true')
    const bar = el('i', span.error ? 'scope-failed-bar' : '')
    bar.style.left = 'min(' + left.toFixed(2) + '%, calc(100% - 4px))'
    bar.style.width = width.toFixed(2) + '%'
    scale.append(bar)
    button.append(nameNode, scale)
    const attr = el('div', 'scope-attr')
    attr.id = id
    attr.hidden = true
    if (span.error) attr.append(el('b', '', span.error))
    for(const log of span.logs ?? []) attr.append(el('span','scope-detail',log))
    if (span.detail) attr.append(el('span', 'scope-detail', span.detail))
    if (span.app && span.app !== data.app) attr.append(el('span', 'scope-detail', titleOf(span.app)))
    attr.append(el('span', '', '+' + exactTime(offset)), el('span', '', exactTime(ms)))
    list.append(button, attr)
  })
  root.append(list)
  if (Number(data.omitted) > 0) {
    const omitted = Number(data.omitted)
    const note = el('p', 'scope-note', omitted.toLocaleString('en-US') + ' ' + (omitted === 1 ? 'span' : 'spans') + ' omitted')
    note.setAttribute('role', 'note')
    root.append(note)
  }
  return root
}
`

const TRACES_SCRIPT = `
${INLINE_HELPERS}
function render(data) {
  const root = el('div', 'scope-mcp')
  const traces = Array.isArray(data.traces) ? data.traces : []
  if (traces.length === 0) {
    root.append(el('p', 'scope-note', 'No matching traces'))
    return root
  }
  const firstApp = traces[0].app
  const firstOp = traces[0].operation
  const sameApp = traces.every(row => row.app === firstApp)
  const sameOp = sameApp && traces.every(row => row.operation === firstOp)
  const head = el('header', 'scope-head')
  const headerTitle = sameOp ? firstOp : (sameApp ? titleOf(firstApp) : 'Traces')
  if (sameApp) {
    const appLabel = titleOf(firstApp)
    const logo = logoOf(firstApp, sameOp && appLabel && !firstOp.toLowerCase().startsWith(appLabel.toLowerCase()) ? appLabel : '')
    if (logo) head.append(logo)
  }
  const titleNode = el('span', 'scope-head-title', headerTitle)
  titleNode.title = headerTitle
  head.append(titleNode, el('span', 'scope-head-meta', 'UTC'))
  root.append(head)
  const list = el('div', 'scope-rows')
  list.setAttribute('role', 'list')
  traces.forEach((row, index) => {
    const id = 'scope-trace-' + index
    const when = fmtUtc(row.at)
    const dur = fmtDur(row.ms)
    const spanCount = Number(row.spans) + ' ' + (Number(row.spans) === 1 ? 'span' : 'spans')
    const button = el('button', 'scope-tracerow')
    button.type = 'button'
    button.setAttribute('role', 'listitem')
    button.setAttribute('aria-expanded', 'false')
    button.setAttribute('aria-controls', id)
    if (row.failure) button.setAttribute('data-failed', '')
    const mainText = sameOp ? when : (sameApp ? row.operation : (titleOf(row.app) + ' · ' + row.operation))
    const subText = sameOp ? spanCount : when
    const mainNode = el('span', 'scope-trace-main', mainText)
    mainNode.title = mainText
    button.append(mainNode, el('span', 'scope-trace-sub', subText), el('span', 'scope-trace-dur', dur))
    const failureText = fmtFailure(row.failure, row.operation)
    button.setAttribute('aria-label', (sameOp ? when : mainText + ', ' + when) + ', ' + spanCount + ', ' + dur + (failureText ? ', failed: ' + failureText : ''))
    const attr = el('div', 'scope-attr')
    attr.id = id
    attr.hidden = true
    if (failureText) attr.append(el('b', '', failureText))
    const relay = [row.server, row.tool].filter(Boolean).join('/')
    if (relay) attr.append(el('span', 'scope-detail', relay))
    if (!sameOp) attr.append(el('span', 'scope-detail', spanCount))
    const idNode = el('span', 'scope-detail', typeof row.id === 'string' ? row.id.slice(0, 8) : '')
    if (row.id) idNode.title = row.id
    attr.append(idNode)
    list.append(button, attr)
  })
  root.append(list)
  if (data.nextCursor) {
    const note = el('p', 'scope-note', 'More available')
    note.setAttribute('role', 'note')
    root.append(note)
  }
  return root
}
`

const SPAN_SCRIPT = `
${INLINE_HELPERS}
function render(data) {
  const root = el('div', 'scope-mcp')
  const title = data.name || 'Span'
  const head = el('header', 'scope-head')
  const appLabel = titleOf(data.app)
  const logo = logoOf(data.app, appLabel && !title.toLowerCase().startsWith(appLabel.toLowerCase()) ? appLabel : '')
  if (logo) head.append(logo)
  const titleNode = el('span', 'scope-head-title', title)
  titleNode.title = title
  const timing = (Number(data.offsetMs) > 0 ? '+' + exactTime(data.offsetMs) + ' · ' : '') + exactTime(data.ms)
  head.append(titleNode, el('span', 'scope-head-meta', timing))
  root.append(head)
  const attrs = data.attributes && typeof data.attributes === 'object' ? data.attributes : {}
  const statusCode = attrs['http.response.status_code']
  const headline = data.error || (Number(statusCode) >= 400 ? fmtHttp(statusCode) : '')
  if (headline) root.append(el('div', 'scope-err-line', headline))
  const statusText = statusCode !== undefined ? String(statusCode) : ''
  const entries = Object.entries(attrs).filter(([key, value]) => {
    if (!headline || !statusText) return true
    if (key === 'http.response.status_code' && headline.includes(statusText)) return false
    if (key === 'error.type' && String(value) === statusText && headline.includes(statusText)) return false
    return true
  })
  if (entries.length > 0) {
    const list = el('div', 'scope-rows')
    for (const [key, value] of entries) {
      const row = el('div', 'scope-kv')
      row.append(el('span', '', key), el('span', '', String(value)))
      list.append(row)
    }
    root.append(list)
  }
  const logs = Array.isArray(data.logs) ? data.logs : []
  if (logs.length > 0) {
    const list = el('div', 'scope-rows')
    for (const log of logs) {
      const row = el('div', 'scope-log')
      if (log.level) row.setAttribute('data-level', log.level)
      row.append(el('span', '', fmtTime(log.at)), el('span', '', String(log.message ?? '')))
      list.append(row)
    }
    root.append(list)
  }
  if (data.more) {
    const note = el('p', 'scope-note', 'Showing first ' + logs.length + ' logs · More available')
    note.setAttribute('role', 'note')
    root.append(note)
  }
  if (!headline && entries.length === 0 && logs.length === 0) {
    root.append(el('p', 'scope-note', 'No attributes or logs'))
  }
  return root
}
`

export const TRACES: AppUri = 'ui://scope/traces'

function httpStatusLabel(code: string) {
	const reason = HTTP_REASONS[code]
	return Predicate.isUndefined(reason) ? `HTTP ${code}` : `HTTP ${code} · ${reason}`
}

function httpAddress(value: string) {
	if (!URL.canParse(value)) return Option.none<{readonly host: string; readonly pathname: string}>()
	const url = new URL(value)
	return url.protocol === 'http:' || url.protocol === 'https:'
		? Option.some({host: url.host, pathname: url.pathname})
		: Option.none()
}

function httpDetailFromUrl(name: string, method: Option.Option<string>, address: string) {
	return Option.map(httpAddress(address), url => {
		if (name === Option.match(method, {onNone: () => url.pathname, onSome: verb => `${verb} ${url.pathname}`})) {
			return url.host
		}
		return Option.match(method, {
			onNone: () => `${url.host}${url.pathname}`,
			onSome: verb => `${verb} ${url.host}${url.pathname}`
		})
	})
}

function httpStatusFromAttributes(attributes: Attributes) {
	const code = attributes['http.response.status_code']
	if (Schema.is(Schema.Int)(code) && Number.between(code, {maximum: 599, minimum: 100})) return Option.some(`${code}`)
	if (Predicate.isString(code) && Option.isSome(String.match(code, /^[1-5]\d{2}$/u))) return Option.some(code)
	return Option.none<string>()
}

// One failed span's concise error and non-redundant HTTP target detail, shared by show_trace timeline rows and trace_span.
export function spanFailureText(span: TraceSpan, attributes: Option.Option<Attributes> = Option.none()) {
	const message = diagnosis(span)
	const attrDetail = Option.flatMap(attributes, values => {
		const method = pipe(values, Record.get('http.request.method'), Option.filter(Predicate.isString))
		return pipe(
			Record.get(values, 'url.full'),
			Option.filter(Predicate.isString),
			Option.flatMap(address => httpDetailFromUrl(span.name, method, address))
		)
	})
	const parsedStatus = pipe(
		message,
		Option.flatMap(text =>
			String.match(text, /^StatusCode error \((?<status>\d{3}) (?<method>\w+) (?<address>https?:\/\/\S+)\)$/u)
		),
		Option.map(matched => ({
			detail: httpDetailFromUrl(
				span.name,
				Option.fromUndefinedOr(matched.groups?.['method']),
				matched.groups?.['address'] ?? ''
			),
			error: Option.some(httpStatusLabel(matched.groups?.['status'] ?? ''))
		}))
	)
	const parsedCode = pipe(
		message,
		Option.flatMap(text => String.match(text, /^(?:HTTP\s+)?(?<status>[45]\d{2})$/u)),
		Option.map(matched => ({detail: attrDetail, error: Option.some(httpStatusLabel(matched.groups?.['status'] ?? ''))}))
	)
	return pipe(
		parsedStatus,
		Option.orElse(() => parsedCode),
		Option.getOrElse(() =>
			Option.match(message, {
				onNone: () => ({
					detail: attrDetail,
					error: Option.some(
						pipe(
							attributes,
							Option.flatMap(httpStatusFromAttributes),
							Option.match({onNone: Function.constant('Failed'), onSome: httpStatusLabel})
						)
					)
				}),
				onSome: text => ({
					detail: attrDetail,
					error: Option.some(String.replaceAll(text, /https?:\/\/\S+/giu, '[URL]'))
				})
			})
		)
	)
}

class TraceInput extends Schema.Class<TraceInput, {readonly brand: unique symbol}>('scope/TraceInput')({
	id: Schema.annotateEncoded<typeof TraceId>({
		description: 'The full 32-hex trace id from list_operations, search_traces or search_logs.'
	})(TraceId)
}) {}

// One bounded span on the trace's timeline: timing offset, duration, failure detail when broken, and its spanId for trace_span.
class TimelineSpan extends Schema.Class<TimelineSpan, {readonly brand: unique symbol}>('scope/TimelineSpan')({
	app: Schema.OptionFromOptionalKey(AppName),
	detail: Schema.OptionFromOptionalKey(Schema.String),
	error: Schema.OptionFromOptionalKey(Schema.String),
	logs: Schema.OptionFromOptionalKey(Schema.Array(Schema.String)),
	ms: Schema.Finite,
	name: Schema.String,
	offsetMs: Schema.Finite,
	spanId: SpanId,
	traceId: Schema.OptionFromOptionalKey(TraceId)
}) {}

class TraceVerdict extends Schema.Class<TraceVerdict, {readonly brand: unique symbol}>('scope/TraceVerdict')({
	app: Schema.OptionFromOptionalKey(AppName),
	id: TraceId,
	ms: Schema.Finite,
	omitted: Schema.OptionFromOptionalKey(Schema.Int),
	operation: Schema.OptionFromOptionalKey(Schema.String),

	spans: Schema.Int,
	timeline: Schema.Array(TimelineSpan)
}) {}

class SpanDetail extends Schema.Class<SpanDetail, {readonly brand: unique symbol}>('scope/SpanDetail')({
	app: AppName,
	attributes: ToolAttributes,
	error: Schema.OptionFromOptionalKey(Schema.String),
	logs: Schema.Array(CompactLog),
	more: Schema.Boolean,
	ms: Schema.Finite,
	name: Schema.String,
	offsetMs: Schema.Finite
}) {}

export const traceAppTools = Toolkit.make(
	Tool.make('show_trace', {
		description:
			'Trace timeline in ms, prioritizing failed and slow spans. Primary failure includes logs. Use trace_span for attributes or more logs.',
		failure: TelemetryError,
		parameters: TraceInput,
		success: TraceVerdict
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appView(WATERFALL)),
	Tool.make('trace_span', {
		description: `One span from show_trace. Use its traceId as id when present, otherwise the top-level id. Returns its timing, failure text, attributes and first ${SPAN_LOGS} log lines; more says it has further lines, which search_logs reads by trace.`,
		failure: TelemetryError,
		parameters: Schema.Struct({...TraceInput.fields, spanId: SpanId}),
		success: SpanDetail
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appView(SPAN_VIEW))
)

const chronologicalOrder: Order.Order<TraceSpan> = pipe(
	Order.mapInput(Duration.Order, (span: TraceSpan) => span.offsetMs),
	Order.combine(Order.mapInput(Order.Number, (span: TraceSpan) => span.depth)),
	Order.combine(Order.mapInput(Order.flip(Duration.Order), (span: TraceSpan) => span.durationMs)),
	Order.combine(Order.mapInput(Order.String, (span: TraceSpan) => SpanLocator.key(span)))
)

const significantOrder: Order.Order<TraceSpan> = pipe(
	Order.mapInput(Order.flip(Duration.Order), (span: TraceSpan) => span.durationMs),
	Order.combine(Order.mapInput(Order.Number, (span: TraceSpan) => span.depth)),
	Order.combine(Order.mapInput(Duration.Order, (span: TraceSpan) => span.offsetMs)),
	Order.combine(Order.mapInput(Order.String, (span: TraceSpan) => SpanLocator.key(span)))
)

function brokenSetOf(tree: TraceTree) {
	const origins = brokenSpans(tree.spans)
	return Option.match(tree.failure, {
		onNone: () => origins,
		onSome: locator => HashSet.add(origins, SpanLocator.key(locator))
	})
}

function selectTimeline(tree: TraceTree) {
	const root = pipe(
		tree.spans,
		Array.findFirst(span => span.depth === 0),
		Option.orElse(() => Array.head(tree.spans))
	)
	const broken = brokenSetOf(tree)
	const rootKey = Option.map(root, SpanLocator.key)
	// Exclude a non-broken root wrapper when children exist so the waterfall never duplicates the header operation.
	const rootExcluded = Option.exists(root, span => tree.spans.length > 1 && !HashSet.has(broken, SpanLocator.key(span)))
	const candidates = rootExcluded
		? Array.filter(tree.spans, span => !Option.contains(rootKey, SpanLocator.key(span)))
		: tree.spans
	if (candidates.length <= TIMELINE_CAP) {
		const selected = Array.sort(candidates, chronologicalOrder)
		return {
			broken,
			omitted: Number.max(0, tree.spans.length + tree.omitted - selected.length - (rootExcluded ? 1 : 0)),
			root,
			selected
		}
	}
	const primary = Option.flatMap(tree.failure, locator =>
		Array.findFirst(candidates, span => SpanLocator.same(span, locator))
	)
	const otherFailures = pipe(
		candidates,
		Array.filter(
			span =>
				HashSet.has(broken, SpanLocator.key(span)) && !Option.exists(primary, found => SpanLocator.same(span, found))
		),
		Array.sort(chronologicalOrder)
	)
	const allFailures = [...Option.toArray(primary), ...otherFailures]
	const primaryFailures = Array.take(allFailures, FAILURE_CAP)
	const extraFailures = Array.drop(allFailures, FAILURE_CAP)
	const context = pipe(
		candidates,
		Array.filter(span => !HashSet.has(broken, SpanLocator.key(span))),
		Array.sort(significantOrder)
	)
	const selected = pipe(
		[...primaryFailures, ...Array.take(context, TIMELINE_CAP - primaryFailures.length), ...extraFailures],
		Array.take(TIMELINE_CAP),
		Array.sort(chronologicalOrder)
	)
	return {
		broken,
		omitted: Number.max(0, tree.spans.length + tree.omitted - selected.length - (rootExcluded ? 1 : 0)),
		root,
		selected
	}
}

// What the model and inline waterfall share: a single chronological timeline with errors and logs attached to the relevant spans.
export function verdictOf(
	tree: TraceTree,
	failureLogs: readonly DiagnosticLog[],
	spanAttributes: Readonly<Record<string, Attributes>> = {}
) {
	const plan = selectTimeline(tree)
	const traceApp = Option.map(plan.root, span => appName(span.service))
	return TraceVerdict.make({
		app: traceApp,
		id: tree.id,
		ms: Duration.toMillis(tree.durationMs),
		omitted: Option.liftPredicate(plan.omitted, count => count > 0),
		operation: Option.map(plan.root, Struct.get('name')),
		spans: tree.spans.length + tree.omitted,
		timeline: Array.map(plan.selected, span => {
			const key = SpanLocator.key(span)
			const failed = HashSet.has(plan.broken, key)
			const spanApp = appName(span.service)
			const failure = failed ? spanFailureText(span, Record.get(spanAttributes, key)) : undefined
			return TimelineSpan.make({
				app: Option.liftPredicate(spanApp, value => !Option.contains(traceApp, value)),
				detail: Predicate.isUndefined(failure) ? Option.none() : failure.detail,
				error: Predicate.isUndefined(failure) ? Option.none() : failure.error,
				logs: pipe(
					tree.failure,
					Option.filter(locator => SpanLocator.same(span, locator) && Array.isReadonlyArrayNonEmpty(failureLogs)),
					Option.map(() =>
						Array.map(failureLogs, log =>
							pipe(log.message, String.replaceAll(/https?:\/\/\S+/giu, '[URL]'), String.slice(0, 300))
						)
					)
				),
				ms: Duration.toMillis(span.durationMs),
				name: span.name,
				offsetMs: Number.max(0, Duration.toMillis(span.offsetMs)),
				spanId: span.spanId,
				traceId: Option.liftPredicate(span.traceId, id => id !== tree.id)
			})
		})
	})
}

export const traceAppHandlers = traceAppTools.toLayer(
	Effect.gen(function* () {
		const telemetry = yield* Telemetry
		function logsOf(ids: readonly TraceId[], span: SpanLocator, limit: number) {
			return telemetry.readLogs(ids, Option.some(span), Option.none(), limit, {orphans: false})
		}
		const failureAttributes = Effect.fnUntraced(function* (ids: readonly TraceId[], span: SpanLocator) {
			return yield* Effect.map(
				telemetry.readAttributes(ids, span),
				Option.map(row => Tuple.make(SpanLocator.key(span), row.attributes))
			)
		})
		const showTrace = Effect.fnUntraced(function* (input: TraceInput) {
			const read = yield* telemetry.readTimeline(input.id, {slowest: true})
			const logs = yield* Option.match(read.tree.failure, {
				onNone: () => Effect.succeed(Array.empty<DiagnosticLog>()),
				onSome: span => Effect.map(logsOf(read.ids, span, FAILURE_LOGS), Struct.get('logs'))
			})
			const plan = selectTimeline(read.tree)
			// Enrich failed timeline spans that lack an explicit StatusCode error message with their HTTP attributes.
			const [attributeRows, attributeErrors] = yield* pipe(
				plan.selected,
				Array.filter(
					span =>
						HashSet.has(plan.broken, SpanLocator.key(span)) &&
						!Option.exists(diagnosis(span), String.startsWith('StatusCode error ('))
				),
				Effect.partition(span => failureAttributes(read.ids, SpanLocator.of(span)), {concurrency: 4})
			)
			if (Array.isArrayNonEmpty(attributeErrors)) {
				yield* Effect.logWarning('Failed to read timeline span attributes', attributeErrors)
			}
			return verdictOf(read.tree, logs, Record.fromEntries(Array.getSomes(attributeRows)))
		}, asTelemetryError)
		return traceAppTools.of({
			show_trace: showTrace,
			trace_span: Effect.fnUntraced(function* (input) {
				const read = yield* telemetry.readTimeline(input.id, {spanId: input.spanId})
				const found = Array.findFirst(
					read.tree.spans,
					span => span.spanId === input.spanId && span.traceId === input.id
				)
				if (Option.isNone(found)) {
					return yield* TelemetryError.make({
						message: `Trace ${input.id} has no span ${input.spanId}; take one from show_trace.`
					})
				}
				const span = SpanLocator.of(found.value)
				const kept = yield* telemetry.readAttributes(read.ids, span)
				if (Option.isNone(kept)) {
					return yield* TelemetryError.make({
						message: `Span ${input.spanId} is no longer kept; show_trace the trace again.`
					})
				}
				const page = yield* logsOf(read.ids, span, SPAN_LOGS)
				const broken = brokenSetOf(read.tree)
				const failed = found.value.status === 'failed' || HashSet.has(broken, SpanLocator.key(found.value))
				return SpanDetail.make({
					app: appName(found.value.service),
					attributes: Option.getOrElse(
						attributesFlat(kept.value.attributes, kept.value.name, {failedSpan: kept.value.failed}),
						() => ({})
					),
					error: failed ? spanFailureText(found.value, Option.some(kept.value.attributes)).error : Option.none(),
					logs: Array.map(page.logs, compactLog),
					more: Option.isSome(page.next),
					ms: Duration.toMillis(found.value.durationMs),
					name: found.value.name,
					offsetMs: Number.max(0, Duration.toMillis(found.value.offsetMs))
				})
			}, asTelemetryError)
		})
	})
)

export const traceAppResource = Layer.mergeAll(
	layerMcpView({name: 'Scope traces', script: TRACES_SCRIPT, style: INLINE_STYLE, tool: 'search_traces', uri: TRACES}),
	layerMcpView({
		name: 'Trace waterfall',
		script: WATERFALL_SCRIPT,
		style: INLINE_STYLE,
		tool: 'show_trace',
		uri: WATERFALL
	}),
	layerMcpView({name: 'Trace span', script: SPAN_SCRIPT, style: INLINE_STYLE, tool: 'trace_span', uri: SPAN_VIEW})
)
