import {Array, Duration, Effect, Function, MutableRef, Option, Predicate, Schema, Stream, String, Struct} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Component, Mount} from 'effect/ui'

import {READING} from '@deslop/components/format'
import type {Press, SymbolName} from '@deslop/components/model'
import {sectionOf} from '@deslop/components/sections'
import type {Tone} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {Waterfall} from '@deslop/components/web/chart'
import {Block, BlockLabel, ExternalLink, Facts} from '@deslop/components/web/detail'
import {Empty, Notice} from '@deslop/components/web/feedback'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {NEXT_PAGE, NextPage} from '@deslop/components/web/place'
import {Cell, Meta, Table, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import type {ScopeScreen} from '#app'

import {milliseconds, traceNotes, SPAN_STATES, TRACE_WORDS, type Disclosures} from './screen.ts'
import {SpanDirection, SpanNode, spanInDirection} from './shared.ts'

import {SECTIONS} from '#activity/shared.ts'
import {DiagnosticRead, SpanLocator, type LogLevel, type TraceSpan} from '#telemetry/contract.ts'
import {logRows, spanDetail, spanSummary} from '#telemetry/screen.ts'

// Each level's mark, the same as the iPhone's.
const LEVELS = {
	debug: 'ant',
	error: 'xmark.octagon',
	info: 'info.circle',
	trace: 'point.topleft.down.to.point.bottomright.curvepath',
	warn: 'exclamationmark.triangle'
} as const satisfies Record<LogLevel, SymbolName>

// Only an error or a warning takes its hue.
const LEVEL_TONES: Partial<Record<LogLevel, Tone>> = {error: 'error', warn: 'warning'}

const LOG = {
	level: {label: 'Level', width: 'max-content'},
	message: {label: 'Message', width: 'minmax(0, 1fr)'},
	time: {end: true, label: 'Time', width: 'max-content'}
} satisfies Record<string, ColumnOptions>

// A log entry's level as its mark: red for an error, amber for a warning, quiet otherwise, and named for a screen reader.
export function levelMark(h: WebHost, level: LogLevel) {
	const name = String.capitalize(level)
	return Icon(h, LEVELS[level], 14).attrs({
		'aria-hidden': undefined,
		'aria-label': name,
		'data-tone': LEVEL_TONES[level],
		role: 'img',
		title: name
	})
}

export type LogTarget = {readonly current: boolean; readonly href: string; readonly open: Press}

// The text owns its native scroll and selection. Forward a click to the real link only when it didn't finish a selection.
const OpenLog = Mount.make('Scope/OpenLog', {}, (message: HTMLElement) =>
	Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				function open(event: MouseEvent) {
					if (event.button > 1 || window.getSelection()?.isCollapsed === false) return
					const link = message.closest('[role="listitem"]')?.querySelector('a')
					link?.dispatchEvent(new MouseEvent(event.type, event))
				}
				message.addEventListener('click', open)
				message.addEventListener('auxclick', open)
				return () => {
					message.removeEventListener('click', open)
					message.removeEventListener('auxclick', open)
				}
			}),
			() => Effect.never,
			cleanup => Effect.sync(cleanup)
		),
		Component.noop
	)
)

// Log lines in a table that says what they are: each one's level, its words on one scrollable line, and its time; a line written in a trace opens it.
export function logTable(
	h: WebHost,
	options: {
		readonly key: string
		readonly rows: readonly {
			readonly failed: boolean
			readonly id: string
			readonly level: LogLevel
			readonly target: Option.Option<LogTarget>
			readonly text: string
			readonly time: string
		}[]
	}
) {
	return Table(h, {
		columns: [LOG.level, LOG.message, LOG.time],
		headless: true,
		key: options.key,
		label: 'Logs',
		rows: Array.map(options.rows, log => {
			const text = Text(h, {text: String.replace(log.text, /[\r\n]+/gu, ' '), tone: log.failed ? 'error' : undefined})
			return TableRow(h, {key: log.id}).children(
				// Keep the link on the level mark. A full-row link would cover the message's scroll surface.
				Cell(h, LOG.level).children(
					Option.match(log.target, {
						onNone: () => levelMark(h, log.level),
						onSome: target =>
							target
								.open(
									RowLink(h, Option.some(target.href)).attrs({
										'aria-current': target.current ? 'true' : undefined,
										'aria-label': `${log.level}, ${log.text}, ${log.time}`,
										'data-row-link': ''
									}),
									ROW_OPEN
								)
								.children(levelMark(h, log.level))
					})
				),
				Cell(h, LOG.message, {code: true, name: true, scroll: true}).children(
					Option.isSome(log.target) ? text.onMount(OpenLog({})) : text
				),
				Cell(h, LOG.time).children(log.time)
			)
		})
	})
}

const NavigateSpans = Mount.makeStream(
	'NavigateScopeSpans',
	{args: {spans: Schema.Array(SpanNode)}},
	(node: HTMLElement, initial, changes) =>
		Stream.scoped(
			Stream.unwrap(
				Effect.gen(function* () {
					const current = MutableRef.make(initial.spans)
					function onKeyDown(event: KeyboardEvent) {
						if (
							event.key === 'Escape' &&
							event.target instanceof HTMLButtonElement &&
							event.target.matches('[data-span-key][aria-expanded="true"]')
						) {
							event.preventDefault()
							event.stopPropagation()
							event.target.click()
							return
						}
						if (!Schema.is(SpanDirection)(event.key)) return
						if (
							!(event.target instanceof HTMLButtonElement) ||
							Predicate.isUndefined(event.target.dataset['spanKey'])
						) {
							return
						}
						event.preventDefault()
						const next = Option.getOrUndefined(
							spanInDirection(MutableRef.get(current), event.target.dataset['spanKey'], event.key)
						)
						if (Predicate.isNotUndefined(next)) {
							node.querySelector<HTMLButtonElement>(`[data-span-key="${SpanLocator.key(next)}"]`)?.focus()
						}
					}
					const remove = Effect.sync(() => node.removeEventListener('keydown', onKeyDown))
					yield* Effect.acquireRelease(
						Effect.sync(() => node.addEventListener('keydown', onKeyDown)),
						Function.constant(remove)
					)
					return Stream.drain(Stream.map(changes, next => MutableRef.set(current, next.spans)))
				})
			)
		)
)

// A trace's screen model beside its spans: the open span's details by its key, from the page's disclosures or the one span an MCP view opens, and the page's handlers where it can be pressed.
export type TraceContentOptions = {readonly page: Disclosures['page']; readonly screen?: ScopeScreen}

// The log entries read so far, oldest first; while there are others, the place under them reads the next page as it comes into view.
function logLines(
	h: WebHost,
	page: ReturnType<typeof logRows>,
	options: {readonly screen?: ScopeScreen; readonly span?: string}
) {
	const key = options.span ?? 'trace'
	return [
		Array.isReadonlyArrayNonEmpty(page.entries) &&
			logTable(h, {key: 'lines', rows: Array.map(page.entries, entry => ({...entry, target: Option.none()}))}),
		Option.match(Option.fromUndefinedOr(options.screen), {
			onNone: Function.constUndefined,
			onSome: screen =>
				page.more &&
				// Keyed by the pages read, so a page too short to push it out of view still reads the next.
				Option.match(Option.fromUndefinedOr(options.span), {
					onNone: () => screen.logPage(NextPage(h, `more:${key}:${page.pages}`), NEXT_PAGE, 'trace'),
					onSome: span => screen.disclosures.more(NextPage(h, `more:${key}:${page.pages}`), NEXT_PAGE, span)
				})
		}),
		Predicate.isNotUndefined(page.problem) && Notice(h, {text: page.problem, tone: 'warning'}).key('problem')
	]
}

// The trace's own log lines, under the waterfall.
function traceLogs(h: WebHost, page: ReturnType<typeof logRows>, options: TraceContentOptions) {
	if (!page.more && !Array.isReadonlyArrayNonEmpty(page.entries) && Predicate.isUndefined(page.problem)) return false
	return Block(h, {flush: true, key: 'logs', label: 'Trace logs'}).children(
		BlockLabel(h, {count: page.entries.length, label: TRACE_WORDS.traceLogs}),
		logLines(h, page, {...(Predicate.isNotUndefined(options.screen) && {screen: options.screen})})
	)
}

function failureNotice(h: WebHost, cause: ReturnType<typeof spanSummary>) {
	return [
		Notice(h, {text: Option.getOrElse(cause.error, Function.constant(SPAN_STATES.failed.label)), tone: 'error'}).key(
			'cause'
		),
		Option.getOrUndefined(Option.map(cause.detail, text => Meta(h, text).key('excerpt')))
	]
}

// What an opened span holds: why it failed, when it started, its attributes, a page one names as its link out, and its own log lines.
function attributes(
	h: WebHost,
	span: TraceSpan,
	page: NonNullable<ReturnType<Disclosures['page']>>,
	options: TraceContentOptions
) {
	const fields = spanDetail(
		span,
		Option.getOrElse(page.attributes, () => ({}))
	).fields
	const cause = span.status === 'ok' ? undefined : spanSummary(span, page.attributes)
	const missing = Option.exists(AsyncResult.value(page.result), DiagnosticRead.isAnyOf(['Missing']))
	const lines = logRows(Option.some(page))
	return [
		...(Predicate.isUndefined(cause) ? [] : failureNotice(h, cause)),
		AsyncResult.isInitial(page.result) && Meta(h, READING).key('loading').attr('role', 'status'),
		missing && Meta(h, TRACE_WORDS.spanMissing).key('missing').attr('role', 'status'),
		Facts(h, 'fields', [
			{label: 'Start', value: `+${milliseconds(Duration.toMillis(span.offsetMs))}`},
			...Array.map(fields, field => ({
				label: field.label,
				// A field that names a page is its link out, marked as leaving the app.
				value: Predicate.isUndefined(field.url)
					? Text(h, {full: field.full, text: field.value})
					: ExternalLink(h, {href: field.url, title: field.full}).children(field.value, Icon(h, 'arrow.up.right', 14))
			}))
		]),
		(Array.isReadonlyArrayNonEmpty(lines.entries) || Predicate.isNotUndefined(lines.problem)) &&
			BlockLabel(h, {count: lines.entries.length, label: 'Logs'}),
		...logLines(h, lines, {
			...(Predicate.isNotUndefined(options.screen) && {screen: options.screen}),
			span: SpanLocator.key(span)
		})
	]
}

// A span's bar on the trace's clock, its state's ink only where it broke or was refused.
function barOf(row: TraceReady['chart']['rows'][number]) {
	const tone = SPAN_STATES[row.state].tone
	return {
		depth: row.depth,
		left: row.left,
		name: row.span.name,
		root: row.span.depth === 0,
		state: tone === 'error' || tone === 'warning' ? tone : undefined,
		value: row.value,
		width: row.fraction
	}
}

// The trace's spans on one clock: each row opens what its span holds beneath it, the arrow keys walk the tree and Escape closes a row. A read-only view opens each span in place with no script: the one it read with all it holds, the others with when they started.
function spanChart(h: WebHost, ready: TraceReady, options: TraceContentOptions) {
	if (Array.isReadonlyArrayEmpty(ready.chart.rows)) {
		return [Empty(h, {symbol: sectionOf(SECTIONS, 'overview').symbol, title: TRACE_WORDS.noSpans}).key('none')]
	}
	const spans = Array.map(ready.chart.rows, Struct.get('span'))
	const screen = options.screen
	return [
		Option.exists(Option.fromUndefinedOr(screen), found =>
			Option.exists(found.route.search.span, locator => !Array.some(spans, span => SpanLocator.same(span, locator)))
		)
			? Notice(h, {text: TRACE_WORDS.spanMissing, tone: 'warning'}).key('gone')
			: undefined,
		Waterfall.Root(h)
			.key(`${ready.traceId}:${ready.page}`)
			.onMount(NavigateSpans({spans}))
			.children(
				Waterfall.Scale(h, {start: ready.chart.start, ticks: ready.chart.ticks, unit: ready.chart.unit}),
				Predicate.isUndefined(screen) &&
					Array.map(ready.chart.rows, row => {
						const read = options.page(row.id)
						return Waterfall.Fold(
							h,
							{...barOf(row), key: row.id, label: row.label, open: Predicate.isNotUndefined(read)},
							Predicate.isUndefined(read)
								? Facts(h, 'fields', [
										{label: 'Start', value: `+${milliseconds(Duration.toMillis(row.span.offsetMs))}`}
									])
								: attributes(h, row.span, read, options)
						)
					}),
				Predicate.isNotUndefined(screen) &&
					Array.flatMap(ready.chart.rows, row => {
						const panel = `scope-details-${row.id}`
						const read = options.page(row.id)
						return [
							Waterfall.Row(h, barOf(row), button =>
								screen.disclosures
									.toggle(button, 'click', SpanLocator.of(row.span))
									.key(row.id)
									.attrs({
										'aria-controls': panel,
										'aria-expanded': Predicate.isNotUndefined(read) ? 'true' : 'false',
										'aria-label': row.label,
										'data-span-key': row.id
									})
							),
							Predicate.isNotUndefined(read) &&
								Waterfall.More(h, {depth: row.depth, id: panel})
									.key(`more:${row.id}`)
									.children(attributes(h, row.span, read, options))
						]
					})
			)
	]
}

// A trace's ready screen model: its spans on one clock, its logs, and where it broke.
export type TraceReady = Extract<ScopeScreen['detail'], {state: 'ready'}>

// A trace's spans on one clock with its own log lines beneath, as its page draws them.
export function traceContent(h: WebHost, ready: TraceReady, options: TraceContentOptions) {
	const notes = traceNotes(ready, options.page)
	return [
		...spanChart(h, ready, options),
		...Array.map(Option.toArray(notes.failure), cause => Block(h, {key: 'failure'}).children(failureNotice(h, cause))),
		traceLogs(h, notes.logs, options)
	] as const
}
