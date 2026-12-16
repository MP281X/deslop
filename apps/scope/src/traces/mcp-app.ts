import {
	Array,
	DateTime,
	Duration,
	Effect,
	Function,
	Number,
	Option,
	Order,
	Predicate,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'
import type {Record} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {agoOf, countOf, durationOf, inZone} from '@deslop/components/format'
import type {Tone} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {list} from '@deslop/components/web/split'
import {McpFragment, appOnly, appView, layerMcpView, renderMcp} from '@deslop/runtime/server/mcp-app'

import {milliseconds, ownFailure} from './screen.ts'
import {failureLine, waterfall} from './web.ts'

import {appTile} from '#activity/web.ts'
import {CompactLog, ToolAttributes} from '#search/contract.ts'
import {attributesFlat, compactLog} from '#search/results.ts'
import {AppName, SpanId, SpanLocator, TelemetryError, TraceId, appName} from '#telemetry/contract.ts'
import type {DiagnosticLog, TraceSpan, TraceTree} from '#telemetry/contract.ts'
import {failureOf, spanDetail} from '#telemetry/screen.ts'
import {Telemetry, asTelemetryError} from '#telemetry/server.ts'
import {diagnosis} from '#telemetry/shared.ts'

const LOG_TONES: Readonly<Record<string, Tone>> = {error: 'error', warn: 'warning'}
const WATERFALL = 'ui://scope/trace-waterfall'
// The failing span's own lines the model reads; the page shows every span's.
const FAILURE_LOGS = 10
const SPAN_LOGS = 50

// Sub-millisecond spans keep two decimals so they never read as 0 ms.
function rounded(duration: Duration.Duration) {
	const ms = Duration.toMillis(duration)
	return Number.round(ms, ms < 1 ? 2 : 1)
}

class TraceInput extends Schema.Class<TraceInput, {readonly brand: unique symbol}>('scope/TraceInput')({
	id: Schema.annotateEncoded<typeof TraceId>({
		description: 'The full 32-hex trace id from list_operations, search_traces or search_logs.'
	})(TraceId)
}) {}

// A span as show_trace names it: its app, milliseconds, name and id.
class SpanVerdict extends Schema.Class<SpanVerdict, {readonly brand: unique symbol}>('scope/SpanVerdict')({
	app: AppName,
	ms: Schema.Finite,
	name: Schema.String,
	spanId: SpanId
}) {
	static readonly of = (span: TraceSpan) =>
		SpanVerdict.make({app: appName(span.service), ms: rounded(span.durationMs), name: span.name, spanId: span.spanId})
}

class TraceVerdict extends Schema.Class<TraceVerdict, {readonly brand: unique symbol}>('scope/TraceVerdict')({
	failure: Schema.OptionFromOptionalKey(
		Schema.Struct({...SpanVerdict.fields, error: Schema.String, logs: Schema.Array(Schema.String)})
	),
	id: TraceId,
	ms: Schema.Finite,
	slowest: Schema.Array(SpanVerdict),
	spans: Schema.Int
}) {}

export const traceAppTools = Toolkit.make(
	Tool.make('show_trace', {
		description:
			'Read a trace: its duration, span count, the failing span with its error and log lines, and the 3 slowest spans; the inline waterfall reports how many spans it omits. The user can share a span ID explicitly. Use trace_span for its attributes and logs.',
		failure: TelemetryError,
		parameters: TraceInput,
		success: TraceVerdict
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appView(WATERFALL)),
	Tool.make('trace_waterfall', {
		description: 'The trace waterfall with the number of spans omitted.',
		failure: TelemetryError,
		parameters: TraceInput,
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(WATERFALL)),
	Tool.make('trace_span_view', {
		description: 'Inspect one span in the waterfall.',
		failure: TelemetryError,
		parameters: Schema.Struct({...TraceInput.fields, span: SpanLocator}),
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(WATERFALL)),
	Tool.make('trace_span', {
		description: `One span of a trace, by a spanId from show_trace: its attributes and its first ${SPAN_LOGS} log lines; more says it has further lines, which search_logs reads by trace.`,
		failure: TelemetryError,
		parameters: Schema.Struct({...TraceInput.fields, spanId: SpanId}),
		success: Schema.Struct({attributes: ToolAttributes, logs: Schema.Array(CompactLog), more: Schema.Boolean})
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
)

// What the model keeps: the failure with its own lines and where the time went, with the full count even for a partial waterfall.
export function verdictOf(tree: TraceTree, failureLogs: readonly DiagnosticLog[]) {
	return TraceVerdict.make({
		failure: pipe(
			tree.failure,
			Option.flatMap(locator => Array.findFirst(tree.spans, span => SpanLocator.same(span, locator))),
			Option.map(span => ({
				...Struct.pick(SpanVerdict.of(span), ['app', 'ms', 'name', 'spanId']),
				error: Option.getOrElse(diagnosis(span), Function.constant('Failed without a message')),
				logs: Array.map(failureLogs, log => String.slice(log.message, 0, 300))
			}))
		),
		id: tree.id,
		ms: rounded(tree.durationMs),
		slowest: pipe(
			tree.spans,
			Array.filter(span => span.depth > 0),
			Array.sortWith(Struct.get('durationMs'), Order.flip(Duration.Order)),
			Array.take(3),
			Array.map(SpanVerdict.of)
		),
		spans: tree.spans.length + tree.omitted
	})
}

// The trace as the reply shows it: its operation's mark and name with whether it failed, its age, length and spans, why it failed, then the waterfall on the trace's time.
function traceView(h: WebHost, tree: TraceTree, now: DateTime.Utc) {
	const root = Array.findFirst(tree.spans, span => span.depth === 0)
	const failure = Option.flatMap(tree.failure, locator =>
		Array.findFirst(tree.spans, span => SpanLocator.same(span, locator))
	)
	return list(h, {
		key: tree.id,
		rows: [
			h.div
				.key('head')
				.class('scope-trace-head')
				.children(
					...Option.toArray(Option.map(root, span => appTile(h, appName(span.service)))),
					h.code.children(Option.match(root, {onNone: () => String.slice(tree.id, 0, 7), onSome: Struct.get('name')})),
					h.span
						.class('scope-trace-state')
						.children(
							Option.isSome(tree.failure) ? Row.State(h, 'error', 'Failed') : Row.State(h, 'healthy', 'Passed')
						),
					h.span
						.class('scope-trace-facts')
						.children(
							Array.join(
								[
									agoOf(tree.start, now),
									durationOf(tree.durationMs),
									countOf(tree.spans.length + tree.omitted, 'span', 'spans')
								],
								' · '
							)
						)
				),
			...Option.toArray(Option.map(failure, span => failureLine(h, failureOf(span)))),
			Array.isReadonlyArrayEmpty(tree.spans)
				? Row.Root(h, {key: 'empty'}).children(Row.Content(h).children(Row.Title(h, {text: 'No spans recorded'})))
				: waterfall(
						h,
						{
							active: Option.map(tree.failure, SpanLocator.key),
							duration: tree.durationMs,
							failure: Option.map(tree.failure, SpanLocator.key),
							omitted: tree.omitted,
							spans: tree.spans
						},
						{open: false}
					)
						.key('waterfall')
						.attr('data-trace', tree.id)
		]
	})
}

function spanView(
	h: WebHost,
	span: TraceSpan,
	detail: {
		attributes: ToolAttributes
		failure: Option.Option<{readonly code: string; readonly text: string}>
		logs: readonly CompactLog[]
		more: boolean
	}
) {
	const diagnostic = spanDetail(span, detail.attributes)
	return list(h, {
		key: SpanLocator.key(span),
		rows: [
			Row.Root(h, {key: 'selected'}).children(
				Row.Content(h).children(
					Row.Labels(h).children(
						Row.Title(h, {text: diagnostic.title, wrap: true}),
						Row.Line(h, {wrap: true}).children(
							`${appName(span.service)} · +${milliseconds(Duration.toMillis(span.offsetMs))}`
						)
					)
				),
				Row.Action(h)
					.attrs({
						'aria-label': 'Share span ID with agent',
						'data-share': SpanLocator.key(span),
						title: 'Share span ID with agent'
					})
					.children(Icon(h, 'square.and.arrow.up', 16))
			),
			...Option.toArray(Option.map(detail.failure, failure => failureLine(h, failure))),
			...Array.map(diagnostic.fields, field =>
				Row.Root(h, {code: true, key: field.id}).children(
					Row.Content(h).children(
						Row.Title(h, {text: field.label, wrap: true}),
						!String.isEmpty(field.value) && Row.Value(h, {full: field.full, text: field.value, wrap: true})
					)
				)
			),
			...Array.map(detail.logs, (log, i) =>
				Row.Root(h, {code: true, key: `log:${i}`}).children(
					Row.Content(h).children(
						Row.Title(h, {text: log.message, tone: LOG_TONES[log.level], wrap: true}),
						Row.Value(h, {text: `${log.level} · ${inZone(log.at, 'second')}`, wrap: true})
					)
				)
			),
			detail.more &&
				Row.Root(h, {key: 'more'}).children(
					Row.Content(h).children(Row.Title(h, {text: `Showing the first ${detail.logs.length} log lines`}))
				),
			Array.isReadonlyArrayEmpty(diagnostic.fields) &&
				Array.isReadonlyArrayEmpty(detail.logs) &&
				Row.Root(h, {key: 'empty'}).children(Row.Content(h).children(Row.Title(h, {text: 'No attributes or logs'})))
		]
	})
}

export const traceAppHandlers = traceAppTools.toLayer(
	Effect.gen(function* () {
		const telemetry = yield* Telemetry
		function logsOf(ids: readonly TraceId[], span: SpanLocator, limit: number) {
			return telemetry.readLogs(ids, Option.some(span), Option.none(), limit, {orphans: false})
		}
		const readSpan = Effect.fnUntraced(function* (input: {
			readonly id: TraceId
			readonly spanId: SpanId
			readonly traceId?: TraceId
		}) {
			const read = yield* telemetry.readTimeline(input.id, {spanId: input.spanId})
			const found = Array.findFirst(
				read.tree.spans,
				span => span.spanId === input.spanId && (Predicate.isUndefined(input.traceId) || input.traceId === span.traceId)
			)
			if (Option.isNone(found)) {
				return yield* TelemetryError.make({
					message: `Trace ${input.id} has no span ${input.spanId}; take one from show_trace.`
				})
			}
			const span = SpanLocator.of(found.value)
			const kept = yield* telemetry.readAttributes(read.ids, span)
			// The timeline still listed it, so a missing row means retention removed it in between.
			if (Option.isNone(kept)) {
				return yield* TelemetryError.make({
					message: `Span ${input.spanId} is no longer kept; show_trace the trace again.`
				})
			}
			const page = yield* logsOf(read.ids, span, SPAN_LOGS)
			return {
				attributes: Option.getOrElse(
					attributesFlat(kept.value.attributes, kept.value.name, {failedSpan: kept.value.failed}),
					() => ({})
				),
				failure: ownFailure(read.tree, found.value),
				logs: Array.map(page.logs, compactLog),
				more: Option.isSome(page.next),
				selected: found.value
			}
		}, asTelemetryError)
		return traceAppTools.of({
			show_trace: Effect.fnUntraced(function* (input) {
				const read = yield* telemetry.readTimeline(input.id, {slowest: true})
				const logs = yield* Option.match(read.tree.failure, {
					onNone: () => Effect.succeed(Array.empty<DiagnosticLog>()),
					onSome: span => Effect.map(logsOf(read.ids, span, FAILURE_LOGS), Struct.get('logs'))
				})
				return verdictOf(read.tree, logs)
			}, asTelemetryError),
			trace_span: Effect.fnUntraced(function* (input) {
				return Struct.omit(yield* readSpan(input), ['failure', 'selected'])
			}),
			trace_span_view: Effect.fnUntraced(function* (input) {
				const detail = yield* readSpan({id: input.id, spanId: input.span.spanId, traceId: input.span.traceId})
				return yield* renderMcp(h => spanView(h, detail.selected, detail))
			}),
			trace_waterfall: Effect.fnUntraced(function* (input: TraceInput) {
				const read = yield* telemetry.readTimeline(input.id)
				const now = yield* DateTime.now
				return yield* renderMcp(h => traceView(h, read.tree, now))
			}, asTelemetryError)
		})
	})
)

export const traceAppResource = layerMcpView({
	name: 'Trace waterfall',
	read: 'trace_waterfall',
	script: `
out.addEventListener('click', async event => {
  const share = event.target.closest('[data-share]')
  if (share) {
    const [traceId, spanId] = share.dataset.share.split(':')
    share.disabled = true
    try {
      await app.latest(app.tell('Trace ' + traceId + ', span ' + spanId))
      share.setAttribute('aria-label', 'Span ID shared')
      share.title = 'Span ID shared'
      share.textContent = '✓'
    } catch {
      share.disabled = false
      share.textContent = 'Couldn’t share span ID. Retry'
    }
    return
  }
  const fold = event.target.closest('[data-fold]')
  if (fold) {
    const waterfall = fold.parentElement
    const opening = !waterfall.hasAttribute('data-open')
    waterfall.toggleAttribute('data-open', opening)
    fold.setAttribute('aria-expanded', String(opening))
    fold.textContent = opening ? fold.dataset.unfold : fold.dataset.fold
    if (!opening) {
      for (const row of waterfall.querySelectorAll('[data-short][aria-expanded="true"]')) {
        row.setAttribute('aria-expanded', 'false')
        row.removeAttribute('data-inspected')
        row.nextElementSibling.hidden = true
      }
    }
    return
  }
  const button = event.target.closest('[data-span-key]')
  if (!button) return
  const opening = button.getAttribute('aria-expanded') !== 'true'
  button.setAttribute('aria-expanded', String(opening))
  button.toggleAttribute('data-inspected', opening)
  // One pane per row. Collapse keeps the answer, including an in-flight read, until the trace changes.
  const existing = button.nextElementSibling
  if (existing?.hasAttribute('data-span-detail')) {
    existing.hidden = !opening
    if (!opening || !existing.hasAttribute('data-failed')) return
    existing.remove()
  }
  if (!opening) return
  const pane = document.createElement('div')
  pane.setAttribute('data-span-detail', '')
  pane.setAttribute('aria-live', 'polite')
  pane.setAttribute('aria-busy', 'true')
  button.after(pane)
  const wait = setTimeout(() => { pane.textContent = 'Loading…' }, 300)
  const [traceId, spanId] = button.dataset.spanKey.split(':')
  const id = button.closest('[data-trace]').dataset.trace
  try {
    const detail = await app.latest(app.call('trace_span_view', {id, span: {traceId, spanId}}))
    if (typeof detail?.html !== 'string') throw new Error('The span could not be read.')
    if (pane.isConnected) pane.innerHTML = detail.html
  } catch (error) {
    pane.setAttribute('data-failed', '')
    pane.textContent = error.message
  } finally {
    clearTimeout(wait)
    pane.removeAttribute('aria-busy')
  }
})
`,
	tool: 'show_trace',
	uri: WATERFALL
})
