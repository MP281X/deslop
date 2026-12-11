import {Array, DateTime, Duration, Function, Number, Option, Order, Predicate, Record, String, pipe} from 'effect'

import {McpServerName, McpToolName} from './contract.ts'
import type {
	CompactLog,
	ListOperationsParams,
	OperationCursor,
	OperationRow,
	OperationsAnswer,
	TraceRow,
	FoundTrace
} from './contract.ts'

import {appName, sideOf} from '#telemetry/contract.ts'
import type {
	AppName,
	Attributes,
	CountedOperation,
	DiagnosticLog,
	LogLevel,
	Operation,
	OperationTrace,
	Overview,
	Runtime
} from '#telemetry/contract.ts'
import {diagnosis} from '#telemetry/shared.ts'

export const LEVELS = {debug: 5, error: 17, info: 9, warn: 13}

export function levelOf(severity: number): LogLevel {
	if (severity >= 17) return 'error'
	if (severity >= 13) return 'warn'
	if (severity >= 9) return 'info'
	if (severity >= 5) return 'debug'
	return 'trace'
}

// One flat object of primitive attribute values, without keys that only repeat the span or carry no diagnosis.
export function attributesFlat(attributes: Attributes, name: string, options: {readonly failedSpan: boolean}) {
	const entries = pipe(
		Record.toEntries(attributes),
		Array.flatMap(entry => {
			const value = entry[1]
			if (Predicate.isString(value) || Predicate.isNumber(value) || Predicate.isBoolean(value)) {
				return [[entry[0], value] as const]
			}
			return []
		}),
		Array.filter(entry => {
			const key = entry[0]
			const value = entry[1]
			if (
				Array.contains(
					// `url.full` already holds the path, query and host.
					['service.name', 'rpc.system.name', 'url.scheme', 'server.port', 'url.path', 'url.query', 'server.address'],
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

// Failing traces above the rest, then the newest: the largest is an operation's newest failure when it has one.
const newestFailureLast = pipe(
	Order.Boolean,
	Order.mapInput((trace: OperationTrace) => Option.isSome(trace.failure)),
	Order.combine(Order.mapInput(DateTime.Order, (trace: OperationTrace) => trace.start))
)

export function traceRow(row: FoundTrace) {
	const side = sideOf(row.service, row.runtime)
	const relay = Option.flatMap(row.relay, attributes => attributesFlat(attributes, 'Gateway.call', {failedSpan: false}))
	const error = diagnosis(row)
	return {
		app: appName(row.service),
		at: row.start,
		failure: Option.map(row.broken, span =>
			Option.match(error, {onNone: () => span, onSome: message => `${span}: ${message}`})
		),
		id: row.id,
		ms: Duration.millis(Number.round(Duration.toMillis(row.duration), 1)),
		operation: row.name,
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
	} satisfies TraceRow
}

export function compactLog(log: DiagnosticLog) {
	return {
		at: log.time,
		level: levelOf(log.severity),
		message: log.message,
		span: Option.all({spanId: log.spanId, traceId: log.traceId})
	} satisfies CompactLog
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
	return {
		app,
		failed: operation.failures > 0,
		name: operation.name,
		side: Option.getOrElse(sideOf(app, operation.runtime), Function.constant(''))
	} satisfies OperationCursor
}

export function pickOperations(input: ListOperationsParams) {
	return (groups: readonly CountedOperation[]) =>
		pageOf(
			pipe(
				groups,
				Array.filter(
					group => !Option.exists(input.cursor, cursor => operationOrder(operationPlace(group.app, group), cursor) <= 0)
				),
				Array.sort(Order.mapInput(operationOrder, (group: CountedOperation) => operationPlace(group.app, group)))
			),
			input.limit
		)
}

export function operationPage(overview: Overview, last: Option.Option<CountedOperation>) {
	return {
		apps: Array.flatMap(overview.apps, entry => {
			if (Array.isReadonlyArrayEmpty(entry.operations)) return []
			const operations = Array.sort(
				entry.operations,
				Order.mapInput(operationOrder, (row: Operation) => operationPlace(entry.name, row))
			)
			return [
				{
					app: entry.name,
					operations: Array.map(operations, operation => {
						// The newest failing trace an operation keeps, whose span and message the tools show; its kept traces hold its newest failures.
						const newest = Array.max(operation.traces, newestFailureLast)
						return {
							failedTraces: Option.liftPredicate(operation.failures, count => count > 0),
							failure: Option.map(newest.failure, failure => ({...failure, trace: newest.id})),
							name: operation.name,
							p50Ms: Duration.millis(Number.round(Duration.toMillis(operation.p50Ms), 1)),
							p95Ms: Duration.millis(Number.round(Duration.toMillis(operation.p95Ms), 1)),
							runs: operation.count,
							side: sideOf(entry.name, operation.runtime),
							slowest: Array.headNonEmpty(operation.traces).id
						} satisfies OperationRow
					})
				}
			]
		}),
		nextCursor: Option.map(last, row => operationPlace(row.app, row))
	} satisfies OperationsAnswer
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
		String.charCodeAt(offset + limit - 1),
		Option.exists(Number.between({maximum: 0xdb_ff, minimum: 0xd8_00}))
	)
	return String.slice(text, offset + (startsInside ? 1 : 0), offset + limit + (endsInside ? 1 : 0))
}

// The leading rows whose text fits 64,000 characters, always at least one; past it, a page ends early and its continuation picks up the rest.
export function withinBudget<A>(rows: readonly A[], size: (row: A) => number) {
	const [, kept] = Array.mapAccum(rows, 0, (used, row, index) => {
		const total = used + size(row)
		return [total, Option.liftPredicate(row, () => index === 0 || total <= 64_000)] as const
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
		Array.sort(Order.mapInput(Order.String, (entry: readonly [string, string | number | boolean]) => entry[0])),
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
					return [entry[0], sliceWhole(entry[1], input.textOffset, input.textLimit)] as const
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
