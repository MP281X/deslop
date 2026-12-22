import {Array, Duration, Function, Number, Option, Order, Predicate, Record, String, Tuple, pipe} from 'effect'

import type {AppName, Runtime} from '@deslop/runtime/shared/activity'

import {
	CompactLog,
	McpServerName,
	McpToolName,
	OperationCursor,
	OperationRow,
	OperationsAnswer,
	TraceRow
} from './contract.ts'
import type {FoundTrace, ListOperationsParams} from './contract.ts'

import {SpanLocator, appName, sideOf} from '#telemetry/contract.ts'
import type {Attributes, CountedOperation, DiagnosticLog, TraceId} from '#telemetry/contract.ts'
import {diagnosticText, failureMessage, logLevelOf} from '#telemetry/shared.ts'

// One flat object of primitive attribute values, without keys that only repeat the span or carry no diagnosis.
export function attributesFlat(attributes: Attributes, name: string, options: {readonly failedSpan: boolean}) {
	const entries = pipe(
		Record.toEntries(attributes),
		Array.flatMap(entry => {
			const value = entry[1]
			if (
				Option.isSome(
					String.match(
						entry[0],
						/(?:authorization|cookie|token|secret|password|api[_-]?key|^url\.(?:full|query|fragment|user|password)$)/iu
					)
				)
			) {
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
			if (key === 'client.address' && (value === '127.0.0.1' || value === '::1')) return false
			if (key === 'rpc.method' && value === name) return false
			if (key === 'user_agent.original' && !options.failedSpan) return false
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
	const relay = Option.flatMap(row.relay, attributes => attributesFlat(attributes, 'Gateway.call', {failedSpan: false}))
	const error = Option.map(failureMessage(row), diagnosticText)
	return TraceRow.make({
		app: appName(row.service),
		at: row.start,
		failure: Option.map(row.broken, span =>
			Option.match(error, {onNone: () => span, onSome: message => `${span}: ${message}`})
		),
		id: row.id,
		ms: row.duration.pipe(Duration.toMillis, Number.round(1), Duration.millis),
		operation: diagnosticText(row.name),
		server: pipe(
			relay,
			Option.flatMap(Record.get('mcp.server')),
			Option.filter(Predicate.isString),
			Option.map(name => McpServerName.make(name))
		),
		side,
		spans: row.spans,
		tool: pipe(
			relay,
			Option.flatMap(Record.get('mcp.tool')),
			Option.filter(Predicate.isString),
			Option.map(name => McpToolName.make(name))
		)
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

export function pageOf<A>(rows: readonly A[], limit: number) {
	const items = Array.take(rows, limit)
	return {items, last: Option.filter(Array.last(items), () => rows.length > limit)}
}

const operationOrder = pipe(
	Order.mapInput(Order.flip(Order.Boolean), (key: OperationCursor) => key.failed),
	Order.combine(Order.mapInput(Order.String, (key: OperationCursor) => key.app)),
	Order.combine(Order.mapInput(Order.String, (key: OperationCursor) => key.name)),
	Order.combine(Order.mapInput(Order.String, (key: OperationCursor) => key.side))
)

function operationPlace(app: AppName, operation: {failures: number; name: string; runtime: Runtime}) {
	return OperationCursor.make({
		app,
		failed: operation.failures > 0,
		name: operation.name,
		side: Option.getOrElse(sideOf(app, operation.runtime), Function.constant(''))
	})
}

export function pickOperations(input: ListOperationsParams) {
	return (groups: readonly CountedOperation[]) =>
		pageOf(
			pipe(
				groups,
				Array.filter(
					group =>
						Option.getOrElse(input.app, () => group.app) === group.app &&
						Option.getOrElse(input.operation, () => group.name) === group.name &&
						!Option.exists(input.cursor, cursor => operationOrder(operationPlace(group.app, group), cursor) <= 0)
				),
				Array.sortWith(group => operationPlace(group.app, group), operationOrder)
			),
			input.limit
		)
}

// A duration as the tools answer it, to a tenth of a millisecond.
function tenth(duration: Duration.Duration) {
	return duration.pipe(Duration.toMillis, Number.round(1), Duration.millis)
}

// A page of operations as the tool answers it, each app's in the page's order.
export function operationPage(page: {
	readonly apps: readonly {
		readonly name: AppName
		readonly operations: readonly {
			readonly failure: OperationRow['failure']
			readonly operation: CountedOperation
			readonly slowest: TraceId
		}[]
	}[]
	readonly last: Option.Option<CountedOperation>
}) {
	return OperationsAnswer.make({
		apps: Array.flatMap(page.apps, entry => {
			if (Array.isReadonlyArrayEmpty(entry.operations)) return []
			const rows = Array.sortWith(entry.operations, row => operationPlace(entry.name, row.operation), operationOrder)
			return [
				{
					app: entry.name,
					operations: Array.map(rows, row =>
						OperationRow.make({
							failedTraces: Option.liftPredicate(row.operation.failures, count => count > 0),
							failure: Option.map(row.failure, failure => ({
								...failure,
								error: Option.map(failure.error, diagnosticText)
							})),
							name: row.operation.name,
							p50Ms: tenth(row.operation.p50Ms),
							p95Ms: tenth(row.operation.p95Ms),
							runs: row.operation.count,
							side: sideOf(entry.name, row.operation.runtime),
							slowest: row.slowest,
							state: row.operation.state,
							usualMs: Option.map(row.operation.usualMs, tenth)
						})
					)
				}
			]
		}),
		nextCursor: Option.map(page.last, row => operationPlace(row.app, row))
	})
}

// Offsets count UTF-16 units; a window that would split a character takes all of it, and the next window skips the half already given.
export function sliceWhole(text: string, offset: number, limit: number) {
	const startsInside = pipe(
		text,
		String.charCodeAt(offset),
		Option.exists(Number.between({maximum: 0xdf_ff, minimum: 0xdc_00}))
	)
	const endsInside = pipe(
		text,
		String.charCodeAt(Number.decrement(offset + limit)),
		Option.exists(Number.between({maximum: 0xdb_ff, minimum: 0xd8_00}))
	)
	return String.slice(text, offset + (startsInside ? 1 : 0), offset + limit + (endsInside ? 1 : 0))
}

// The leading rows whose text fits 64,000 characters, always at least one; past it, a page ends early and its continuation picks up the rest.
export function withinBudget<A>(rows: readonly A[], size: (row: A) => number) {
	const [, kept] = Array.mapAccum(rows, 0, (used, row, index) => {
		const total = used + size(row)
		return Tuple.make(
			total,
			Option.liftPredicate(row, () => index === 0 || total <= 64_000)
		)
	})
	return Array.getSomes(Array.takeWhile(kept, Option.isSome))
}

export function attributeWindow(
	attrs: Readonly<Record<string, string | number | boolean>>,
	input: {
		attribute: Option.Option<string>
		attributeCursor: Option.Option<string>
		textLimit: number
		textOffset: number
	}
) {
	const entries = pipe(
		attrs,
		Record.toEntries,
		Array.sortWith(entry => entry[0], Order.String),
		Array.filter(
			entry =>
				Option.match(input.attribute, {onNone: Function.constTrue, onSome: key => entry[0] === key}) &&
				Option.match(input.attributeCursor, {onNone: Function.constTrue, onSome: cursor => entry[0] > cursor})
		)
	)
	const page = Array.take(entries, 20)
	return {
		attributes: pipe(
			page,
			Array.map(entry => {
				if (Predicate.isString(entry[1])) {
					return Tuple.make(entry[0], sliceWhole(entry[1], input.textOffset, input.textLimit))
				}
				return entry
			}),
			Record.fromEntries
		),
		nextAttribute: pipe(
			page,
			Array.last,
			Option.filter(() => entries.length > page.length),
			Option.map(entry => entry[0])
		),
		nextTextOffset: Option.liftPredicate(input.textOffset + input.textLimit, () =>
			Array.some(page, entry => Predicate.isString(entry[1]) && entry[1].length > input.textOffset + input.textLimit)
		)
	}
}
