import {Array, Duration, Number, Option, Order, Predicate, Record, Schema, String, Struct, pipe} from 'effect'

import {CompactLog, LogRow, RouteRow, RoutesAnswer, ToolAttribute, TraceRow} from './contract.ts'
import type {FoundTrace, ListRoutesParams} from './contract.ts'

import {SpanLocator, appName, sideOf} from '#telemetry/contract.ts'
import type {Attributes, CountedOperation, DiagnosticLog, Log, TraceId} from '#telemetry/contract.ts'
import {diagnosticText, failureMessage, isPrivateAttribute, logLevelOf} from '#telemetry/shared.ts'

// A duration as the tools answer it, to a tenth of a millisecond.
export function tenth(duration: Duration.Duration) {
	return duration.pipe(Duration.toMillis, Number.round(1), Duration.millis)
}

// One flat object of primitive attribute values, without keys that only repeat the span or carry no diagnosis.
export function attributesFlat(attributes: Attributes, name: string) {
	return pipe(
		attributes,
		Record.filter(Schema.is(ToolAttribute)),
		Record.filter(
			(value, key) =>
				!isPrivateAttribute(key) &&
				// The timeline says where a request went, without what its address carries.
				key !== 'url.full' &&
				value !== name &&
				!(key === 'http.request.method' && String.startsWith(name, `${value}`))
		),
		Record.map(value => (Predicate.isString(value) ? diagnosticText(value) : value)),
		Option.liftPredicate(flat => !Record.isEmptyRecord(flat))
	)
}

// One phrase whose last word may be a prefix, so a word still being typed matches.
export function phrase(text: string) {
	return `"${String.replaceAll(text, '"', '""')}"*`
}

export function traceRow(row: FoundTrace) {
	const error = Option.map(failureMessage(row), diagnosticText)
	return TraceRow.make({
		app: appName(row.service),
		at: row.start,
		failure: Option.map(row.broken, broken => {
			const span = diagnosticText(broken)
			return Option.match(error, {onNone: () => span, onSome: message => `${span}: ${message}`})
		}),
		id: row.id,
		ms: tenth(row.duration),
		route: diagnosticText(row.name),
		side: sideOf(row.runtime),
		spans: row.spans,
		version: row.version
	})
}

export function compactLog(log: DiagnosticLog) {
	const message = diagnosticText(log.message)
	return CompactLog.make({
		at: log.time,
		level: logLevelOf(log.severity),
		message,
		span: Option.map(Option.all({spanId: log.spanId, traceId: log.traceId}), SpanLocator.of)
	})
}

// The start of a text, never half a character.
function cutText(text: string, limit: number) {
	return text.length > limit ? `${pipe(text, String.slice(0, limit), String.replace(/[\uD800-\uDBFF]$/u, ''))}…` : text
}

export function logRow(log: Log, limit: number) {
	const message = diagnosticText(log.message)
	return LogRow.make({
		app: appName(log.service),
		at: log.time,
		attrs: Option.map(
			attributesFlat(log.attributes, ''),
			Record.map(value => (Predicate.isString(value) ? cutText(value, limit) : value))
		),
		level: logLevelOf(log.severity),
		message: cutText(message, limit),
		side: sideOf(log.runtime),
		span: log.spanId,
		trace: log.traceId
	})
}

// The rows of a page, read with one more than it holds, and where the next one starts when there is one.
export function pageOf<A>(rows: readonly A[], asked: {readonly limit: number; readonly offset: number}) {
	return {
		items: Array.take(rows, asked.limit),
		nextOffset: Option.liftPredicate(asked.offset + asked.limit, () => rows.length > asked.limit)
	}
}

const routeOrder = pipe(
	Order.mapInput(Order.flip(Duration.Order), (key: CountedOperation) => key.totalMs),
	Order.combine(Order.mapInput(Order.String, key => key.app)),
	Order.combine(Order.mapInput(Order.String, key => key.name)),
	Order.combine(Order.mapInput(Order.String, key => key.runtime))
)

export function pickRoutes(input: ListRoutesParams) {
	return <A extends {readonly operation: CountedOperation}>(counted: readonly A[]) =>
		pageOf(
			pipe(
				counted,
				Array.filter(
					found =>
						Option.getOrElse(input.app, () => found.operation.app) === found.operation.app &&
						Option.getOrElse(input.route, () => found.operation.name) === found.operation.name
				),
				Array.sortWith(Struct.get('operation'), routeOrder),
				Array.drop(input.offset)
			),
			input
		)
}

// A page of routes as the tool answers it, in the page's order.
export function routePage(page: {
	readonly nextOffset: Option.Option<number>
	readonly operations: readonly {
		readonly failure: RouteRow['failure']
		readonly operation: CountedOperation
		readonly slowest: TraceId
	}[]
}) {
	return RoutesAnswer.make({
		nextOffset: page.nextOffset,
		routes: Array.map(page.operations, row =>
			RouteRow.make({
				app: row.operation.app,
				failedTraces: Option.liftPredicate(row.operation.failures, count => count > 0),
				failure: Option.map(row.failure, failure => ({...failure, error: Option.map(failure.error, diagnosticText)})),
				name: row.operation.name,
				p50Ms: tenth(row.operation.p50Ms),
				p95Ms: tenth(row.operation.p95Ms),
				runs: row.operation.count,
				side: sideOf(row.operation.runtime),
				slowest: row.slowest,
				totalMs: tenth(row.operation.totalMs),
				usualMs: Option.map(row.operation.usualMs, tenth)
			})
		)
	})
}
