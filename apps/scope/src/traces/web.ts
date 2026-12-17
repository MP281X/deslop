import {Array, Duration, Effect, Function, MutableRef, Option, Predicate, Schema, Stream, String, Struct} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Mount} from 'effect/ui'

import {noneOf} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'
import type {Tone} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {Waterfall} from '@deslop/components/web/chart'
import {Button} from '@deslop/components/web/controls'
import {Block, BlockLabel, ExternalLink, Facts} from '@deslop/components/web/detail'
import {Empty, Notice} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Cell, Meta, RowTarget, Table, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions, Target} from '@deslop/components/web/table'

import type {ScopeScreen} from '#app'

import {milliseconds, SPAN_STATES, type Disclosures} from './screen.ts'
import {SpanDirection, SpanNode, spanInDirection} from './shared.ts'

import {DiagnosticRead, SpanLocator, type LogLevel, type TraceSpan} from '#telemetry/contract.ts'
import {logRows, spanDetail, spanFailureText} from '#telemetry/screen.ts'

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
	level: {label: 'Level', width: '16px'},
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

// Log lines in a table that says what they are: each one's level, its words wrapped whole, and its time; a line written in a trace opens it.
export function logTable(
	h: WebHost,
	options: {
		readonly key: string
		readonly rows: readonly {
			readonly failed: boolean
			readonly id: string
			readonly level: LogLevel
			readonly target: Option.Option<Target<never>>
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
			const text = Text(h, {text: log.text, tone: log.failed ? 'error' : undefined})
			return TableRow(h, {key: log.id, wrap: true}).children(
				Cell(h, LOG.level).children(levelMark(h, log.level)),
				Cell(h, LOG.message, {code: true, name: true}).children(
					Option.match(log.target, {onNone: () => text, onSome: target => RowTarget(h, target).children(text)})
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

// The log entries read so far, oldest first, with More beneath while there are others.
function logLines(h: WebHost, screen: ScopeScreen, page: ReturnType<typeof logRows>, options: {span?: string} = {}) {
	return [
		Array.isReadonlyArrayNonEmpty(page.entries) &&
			logTable(h, {key: 'lines', rows: Array.map(page.entries, entry => ({...entry, target: Option.none()}))}),
		page.more &&
			(Predicate.isUndefined(options.span)
				? screen.logPage(Button(h), 'click', 'trace')
				: screen.disclosures.more(Button(h), 'click', options.span)
			)
				.key('more')
				.children('More logs'),
		Predicate.isNotUndefined(page.problem) && Notice(h, {text: page.problem, tone: 'warning'}).key('problem')
	]
}

// The trace's own log lines, under the waterfall.
export function traceLogs(h: WebHost, screen: ScopeScreen, page: ReturnType<typeof logRows>) {
	if (!Array.isReadonlyArrayNonEmpty(page.entries) && Predicate.isUndefined(page.problem)) return false
	return Block(h, {flush: true, key: 'logs', label: 'Trace logs'}).children(
		BlockLabel(h, {count: page.entries.length, label: 'Trace logs'}),
		logLines(h, screen, page)
	)
}

// What an opened span holds: why it failed, when it started, its attributes, a page one names as its link out, and its own log lines.
function attributes(
	h: WebHost,
	screen: ScopeScreen,
	span: TraceSpan,
	page: NonNullable<ReturnType<Disclosures['page']>>
) {
	const fields = spanDetail(
		span,
		Option.getOrElse(page.attributes, () => ({}))
	).fields
	const cause = span.status === 'ok' ? undefined : spanFailureText(span, page.attributes)
	const missing = Option.exists(AsyncResult.value(page.result), DiagnosticRead.isAnyOf(['Missing']))
	const lines = logRows(Option.some(page))
	return [
		Predicate.isNotUndefined(cause) &&
			Notice(h, {text: Array.join(Array.getSomes([cause.error, cause.detail]), ' · '), tone: 'error'}).key('cause'),
		AsyncResult.isInitial(page.result) && Meta(h, 'Loading details…').key('loading').attr('role', 'status'),
		missing && Meta(h, 'This span is no longer available').key('missing').attr('role', 'status'),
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
		...logLines(h, screen, lines, {span: SpanLocator.key(span)})
	]
}

// The trace's spans on one clock: each row opens what its span holds beneath it, the arrow keys walk the tree and Escape closes a row.
export function spanChart(h: WebHost, screen: ScopeScreen, ready: Extract<ScopeScreen['detail'], {state: 'ready'}>) {
	if (Array.isReadonlyArrayEmpty(ready.chart.rows)) {
		return [Empty(h, {symbol: 'list.bullet', title: noneOf('spans')}).key('none')]
	}
	const spans = Array.map(ready.chart.rows, Struct.get('span'))
	return [
		Option.exists(screen.route.search.span, locator => !Array.some(spans, span => SpanLocator.same(span, locator))) &&
			Notice(h, {text: 'This span is no longer available', tone: 'warning'}).key('gone'),
		Waterfall.Root(h)
			.key(`${ready.traceId}:${ready.page}`)
			.onMount(NavigateSpans({spans}))
			.children(
				Waterfall.Scale(h, {start: ready.chart.start, ticks: ready.chart.ticks, unit: ready.chart.unit}),
				Array.flatMap(ready.chart.rows, row => {
					const panel = `scope-details-${row.id}`
					const read = screen.disclosures.page(row.id)
					const tone = SPAN_STATES[row.state].tone
					return [
						Waterfall.Row(
							h,
							{
								depth: row.depth,
								left: row.left,
								name: row.span.name,
								root: row.span.depth === 0,
								state: tone === 'error' || tone === 'warning' ? tone : undefined,
								value: row.value,
								width: row.fraction
							},
							button =>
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
								.children(attributes(h, screen, row.span, read))
					]
				})
			)
	]
}
