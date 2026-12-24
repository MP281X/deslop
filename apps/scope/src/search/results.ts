import {Array, Duration, Number, Option, Order, Predicate, Record, String, Struct, pipe} from 'effect'

import {CompactLog, LogRow, RouteRow, RoutesAnswer, TraceRow} from './contract.ts'
import type {FoundTrace, ListRoutesParams} from './contract.ts'

import {SpanLocator, appName, sideOf} from '#telemetry/contract.ts'
import type {Attributes, CountedOperation, DiagnosticLog, Log, TraceId} from '#telemetry/contract.ts'
import {diagnosticText, failureMessage, isPrivateAttribute, logLevelOf} from '#telemetry/shared.ts'

// One flat object of primitive attribute values, without keys that only repeat the span or carry no diagnosis.
export function attributesFlat(attributes: Attributes, name: string) {
	const entries = pipe(
		Record.toEntries(attributes),
		Array.flatMap(entry => {
			const value = entry[1]
			if (entry[0] === 'url.full' || isPrivateAttribute(entry[0])) {
				return []
			}
			if (Predicate.isString(value)) return [[entry[0], diagnosticText(value)] as const]
			if (Predicate.isNumber(value) || Predicate.isBoolean(value)) {
				return [[entry[0], value] as const]
			}
			return []
		}),
		Array.filter(entry => {
			const key = entry[0]
			const value = entry[1]
			if (
				Array.contains(
					// HTTP target details are supplied independently of the raw request URL.
					['service.name', 'rpc.system.name', 'url.scheme', 'server.port', 'url.path', 'server.address'],
					key
				) ||
				String.startsWith(key, 'code.')
			) {
				return false
			}
			if (key === 'http.request.method' && String.startsWith(name, `${value}`)) return false
			if (key === 'rpc.method' && value === name) return false
			return value !== name
		})
	)
	return Option.liftPredicate(Record.fromEntries(entries), () => Array.isReadonlyArrayNonEmpty(entries))
}

// One phrase whose last word may be a prefix, so a word still being typed matches.
export function phrase(text: string) {
	return `"${String.replaceAll(text, '"', '""')}"*`
}

export function traceRow(row: FoundTrace) {
	const side = sideOf(row.service, row.runtime)
	const error = Option.map(failureMessage(row), diagnosticText)
	return TraceRow.make({
		app: appName(row.service),
		at: row.start,
		failure: Option.map(row.broken, broken => {
			const span = diagnosticText(broken)
			return Option.match(error, {onNone: () => span, onSome: message => `${span}: ${message}`})
		}),
		id: row.id,
		ms: row.duration.pipe(Duration.toMillis, Number.round(1), Duration.millis),
		route: diagnosticText(row.name),
		side,
		spans: row.spans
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
		id: log.id,
		level: logLevelOf(log.severity),
		message: cutText(message, limit),
		side: sideOf(log.service, log.runtime),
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

// A duration as the tools answer it, to a tenth of a millisecond.
export function tenth(duration: Duration.Duration) {
	return duration.pipe(Duration.toMillis, Number.round(1), Duration.millis)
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
				side: sideOf(row.operation.app, row.operation.runtime),
				slowest: row.slowest,
				totalMs: tenth(row.operation.totalMs),
				usualMs: Option.map(row.operation.usualMs, tenth)
			})
		)
	})
}
