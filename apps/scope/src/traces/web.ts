import {Array, Duration, Function, Option, Predicate, String, pipe} from 'effect'
import type {Record} from 'effect'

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
import {Cell, Meta, Table, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import {SPAN_STATES, milliseconds, stepsOf, timelineOf} from './screen.ts'
import type {TimelineRow} from './screen.ts'
import {outcomeOf} from './shared.ts'

import {SpanLocator, appName} from '#telemetry/contract.ts'
import type {Attributes, DiagnosticLog, LogLevel, TraceSpan, TraceTree} from '#telemetry/contract.ts'
import {logRows, spanDetail, spanSummary} from '#telemetry/screen.ts'

// Each level's mark.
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
				Cell(h, LOG.level).children(
					Icon(h, LEVELS[log.level], 14).attrs({
						'aria-hidden': undefined,
						'aria-label': String.capitalize(log.level),
						'data-tone': LEVEL_TONES[log.level],
						role: 'img',
						title: String.capitalize(log.level)
					})
				),
				Cell(h, LOG.message, {code: true, name: true}).children(
					Text(h, {text: String.replace(log.text, /[\r\n]+/gu, ' '), tone: log.failed ? 'error' : undefined})
				),
				Cell(h, LOG.time).children(log.time)
			)
		)
	})
}

// The longest name a step's row shows whole on every page.
const NAME_LETTERS = 24

function startOf(span: TraceSpan) {
	return `+${milliseconds(Duration.toMillis(span.offsetMs))}`
}

// One step read whole: its attributes and its own first log lines.
export type StepRead = {readonly attributes: Attributes; readonly logs: readonly DiagnosticLog[]}

// What an opened step holds: why it failed, when it started, its attributes, a page one names as its link out, and its own log lines. `said` is the cause the answer already leads with, which a step then leaves unsaid.
function stepDetails(h: WebHost, span: TraceSpan, read: StepRead, said: string) {
	return [
		...Option.toArray(
			pipe(
				spanSummary(span, Option.some(read.attributes)),
				Option.liftPredicate(
					found =>
						span.status !== 'ok' &&
						(Option.isSome(found.detail) || !Option.exists(found.error, headline => headline === said))
				),
				Option.map(found =>
					Notice(h, {
						text: Array.join(
							[
								Option.getOrElse(found.error, Function.constant(SPAN_STATES.failed.label)),
								...Option.toArray(found.detail)
							],
							' · '
						),
						tone: 'error'
					}).key('cause')
				)
			)
		),
		Facts(h, 'fields', [
			// Its row may have cut it short.
			...(String.length(span.name) > NAME_LETTERS ? [{label: 'Name', value: span.name}] : []),
			{label: 'Start', value: startOf(span)},
			...Array.map(spanDetail(span, read.attributes).fields, field => ({
				label: field.label,
				// A field that names a page is its link out, marked as leaving the app.
				value: Predicate.isUndefined(field.url)
					? Text(h, {full: field.full, text: field.value})
					: ExternalLink(h, {href: field.url, title: field.full}).children(field.value, Icon(h, 'arrow.up.right', 14))
			}))
		]),
		Array.isReadonlyArrayNonEmpty(read.logs) && BlockLabel(h, {count: read.logs.length, label: 'Logs'}),
		Array.isReadonlyArrayNonEmpty(read.logs) && logTable(h, {key: 'lines', rows: logRows(read.logs)})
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

// A run in a chat: what it came to, then its steps, each opening in place with no script. `asked` starts open and `read` is the one step read whole; every other says when it started.
export function traceView(
	h: WebHost,
	trace: TraceTree,
	options: {readonly asked: Option.Option<SpanLocator>; readonly read: Option.Option<StepRead & {readonly key: string}>}
) {
	const outcome = outcomeOf(trace)
	const steps = stepsOf(timelineOf(trace.spans, trace.durationMs, trace.failure), {
		kept: Array.getSomes([
			Option.map(outcome.root, SpanLocator.of),
			Option.map(outcome.failed, SpanLocator.of),
			options.asked
		]),
		omitted: trace.omitted
	})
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
				Array.map(steps.rows, row =>
					Waterfall.Fold(
						h,
						{
							...barOf(row),
							key: row.id,
							label: row.label,
							open: Option.exists(options.asked, asked => SpanLocator.key(asked) === row.id)
						},
						pipe(
							options.read,
							Option.filter(read => read.key === row.id),
							Option.match({
								onNone: () => [Facts(h, 'fields', [{label: 'Start', value: startOf(row.span)}])],
								onSome: read => stepDetails(h, row.span, read, outcome.line)
							})
						)
					)
				)
			),
		steps.hidden > 0 && Meta(h, countOf(steps.hidden, 'more step', 'more steps'))
	]
}
