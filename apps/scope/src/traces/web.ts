import {
	Array,
	Duration,
	Effect,
	Function,
	MutableRef,
	Option,
	Predicate,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Mount} from 'effect/ui'

import {appTitle} from '@deslop/components/components'
import {countOf, inZone} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'
import type {Tone} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {AnswerLead} from '@deslop/components/web/answer'
import {Waterfall} from '@deslop/components/web/chart'
import {BlockLabel, ExternalLink, Facts} from '@deslop/components/web/detail'
import {Notice} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {NEXT_PAGE, NextPage} from '@deslop/components/web/place'
import {Cell, Meta, Table, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import {SPAN_STATES, TRACE_WORDS, milliseconds, outcomeOf, timelineOf} from './screen.ts'
import type {Disclosures, TimelineRow} from './screen.ts'
import {SpanDirection, SpanNode, spanInDirection} from './shared.ts'

import {stepsOf} from '#page/screen.ts'
import {
	DiagnosticRead,
	SpanLocator,
	appName,
	type LogLevel,
	type TraceSpan,
	type TraceTree
} from '#telemetry/contract.ts'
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

// Log lines in a table that says what they are: each one's level, its words wrapped beside the time.
export function logTable(
	h: WebHost,
	options: {
		readonly key: string
		readonly rows: readonly {
			readonly failed: boolean
			readonly id: string
			readonly level: LogLevel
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
		rows: Array.map(options.rows, log =>
			TableRow(h, {key: log.id, wrap: true}).children(
				Cell(h, LOG.level).children(levelMark(h, log.level)),
				Cell(h, LOG.message, {code: true, name: true}).children(
					Text(h, {text: String.replace(log.text, /[\r\n]+/gu, ' '), tone: log.failed ? 'error' : undefined})
				),
				Cell(h, LOG.time).children(log.time)
			)
		)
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

// The longest name a step's row shows whole on every page.
const NAME_LETTERS = 24

// A run's open steps by their key, from the page's disclosures or the one step a chat's view opens.
export type StepOptions = {
	readonly more?: Disclosures['more']
	readonly page: Disclosures['page']
	// The cause the page already leads with, which a step then leaves unsaid.
	readonly said?: string
}

// The log entries of a step read so far, oldest first; on the page, while there are others, the place under them reads the next ones as it comes into view.
function logLines(
	h: WebHost,
	page: ReturnType<typeof logRows>,
	more: Option.Option<{readonly key: string; readonly read: Disclosures['more']}>
) {
	return [
		Array.isReadonlyArrayNonEmpty(page.entries) &&
			logTable(h, {key: 'lines', rows: Array.map(page.entries, entry => ({...entry, id: `${entry.id}`}))}),
		page.more &&
			Option.getOrUndefined(
				// Keyed by the pages read, so a page too short to push it out of view still reads the next.
				Option.map(more, next => next.read(NextPage(h, `more:${next.key}:${page.pages}`), NEXT_PAGE, next.key))
			),
		Predicate.isNotUndefined(page.problem) && Notice(h, {text: page.problem, tone: 'warning'}).key('problem')
	]
}

// What an opened span holds: why it failed, when it started, its attributes, a page one names as its link out, and its own log lines.
export function stepDetails(
	h: WebHost,
	span: TraceSpan,
	page: NonNullable<ReturnType<Disclosures['page']>>,
	options: StepOptions
) {
	const fields = spanDetail(
		span,
		Option.getOrElse(page.attributes, () => ({}))
	).fields
	const cause = pipe(
		spanSummary(span, page.attributes),
		Option.liftPredicate(
			found =>
				span.status !== 'ok' &&
				(Option.isSome(found.detail) || !Option.exists(found.error, headline => headline === options.said))
		),
		Option.map(found =>
			Notice(h, {
				text: Array.join(
					[Option.getOrElse(found.error, Function.constant(SPAN_STATES.failed.label)), ...Option.toArray(found.detail)],
					' · '
				),
				tone: 'error'
			}).key('cause')
		)
	)
	const missing = Option.exists(AsyncResult.value(page.result), DiagnosticRead.isAnyOf(['Missing']))
	const lines = logRows(Option.some(page))
	return [
		...Option.toArray(cause),
		missing && Meta(h, TRACE_WORDS.spanMissing).key('missing').attr('role', 'status'),
		Facts(h, 'fields', [
			// Its row may have cut it short.
			...(String.length(span.name) > NAME_LETTERS ? [{label: 'Name', value: span.name}] : []),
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
		...logLines(
			h,
			lines,
			Option.map(Option.fromUndefinedOr(options.more), read => ({key: SpanLocator.key(span), read}))
		)
	]
}

// A span's bar on the trace's clock, its state's ink only where it broke or was refused.
function barOf(row: TimelineRow) {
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

// The steps of a run on the page: each opens what it holds beneath it, the arrow keys walk them and Escape closes one.
export function StepRows(
	h: WebHost,
	rows: readonly TimelineRow[],
	options: {readonly disclosures: Disclosures; readonly said: string}
) {
	return Waterfall.Root(h)
		.onMount(NavigateSpans({spans: Array.map(rows, Struct.get('span'))}))
		.children(
			Array.flatMap(rows, row => {
				const panel = `scope-details-${row.id}`
				const read = options.disclosures.page(row.id)
				return [
					Waterfall.Row(h, barOf(row), button =>
						options.disclosures
							.toggle(button, 'click', SpanLocator.of(row.span))
							.key(row.id)
							.attrs({
								'aria-busy': options.disclosures.pending(row.id) ? 'true' : undefined,
								'aria-controls': panel,
								'aria-expanded': Predicate.isNotUndefined(read) ? 'true' : 'false',
								'aria-label': row.label,
								'data-span-key': row.id
							})
					),
					Predicate.isNotUndefined(read) &&
						Waterfall.More(h, {depth: row.depth, id: panel})
							.key(`more:${row.id}`)
							.children(stepDetails(h, row.span, read, {...options.disclosures, said: options.said}))
				]
			})
		)
}

// A run in a chat: what it came to, then its steps, each opening in place with no script. `asked` starts open; a step that was not read says when it started.
export function traceView(
	h: WebHost,
	trace: TraceTree,
	options: {readonly asked: Option.Option<SpanLocator>; readonly page: Disclosures['page']}
) {
	const outcome = outcomeOf(trace)
	const steps = stepsOf(timelineOf(trace.spans, trace.durationMs, trace.failure), {
		all: false,
		kept: Array.getSomes([
			Option.map(outcome.root, SpanLocator.of),
			Option.map(outcome.failed, SpanLocator.of),
			options.asked
		]),
		omitted: trace.omitted
	})
	const unseen = steps.hidden + steps.omitted
	return [
		AnswerLead(h, {
			note: {
				text: Array.join(
					[
						...Option.toArray(Option.map(outcome.root, root => appTitle(appName(root.service)))),
						inZone(outcome.start, 'second')
					],
					' · '
				),
				tone: Option.none()
			},
			value: {text: outcome.line, tone: Option.as(outcome.failed, 'error' as const)}
		}),
		Waterfall.Root(h)
			.key(trace.id)
			.children(
				Array.map(steps.rows, row => {
					const read = options.page(row.id)
					return Waterfall.Fold(
						h,
						{
							...barOf(row),
							key: row.id,
							label: row.label,
							open: Option.exists(options.asked, asked => SpanLocator.key(asked) === row.id)
						},
						Predicate.isUndefined(read)
							? Facts(h, 'fields', [{label: 'Start', value: `+${milliseconds(Duration.toMillis(row.span.offsetMs))}`}])
							: stepDetails(h, row.span, read, {page: options.page, said: outcome.line})
					)
				})
			),
		unseen > 0 && Meta(h, countOf(unseen, 'more step', 'more steps'))
	]
}
