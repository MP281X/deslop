import {
	Array,
	DateTime,
	Duration,
	Function,
	Number,
	Option,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Runtime} from '@deslop/runtime/shared/activity'

import {Nano} from './contract.ts'
import type {Attribute, LogsRequest, Resource, TracesRequest} from './contract.ts'

import {ArrivingLog, ReleaseVersion, ServiceName, Span, SpanLink, SpanLocator} from '#telemetry/contract.ts'
import type {Attributes} from '#telemetry/contract.ts'
import {publicText, wordsIn} from '#telemetry/shared.ts'

// How a connection breaks once open: not one that never opened, nor 4408, the clients' own code for a call never answered.
const DROPPED = /^Socket(?:CloseError(?!: 4408)|ReadError)/u

// OTLP's attribute list as one object, each primitive unwrapped; an array or map keeps the shape OTLP sent.
export function attributesOf(attributes: readonly Attribute[]) {
	return Record.fromIterableWith<Attribute, string, Schema.Json>(attributes, attribute => {
		// An OTLP attribute's one primitive value, unwrapped; an integer past what a number holds exactly stays the string OTLP sent.
		const integer = attribute.value['intValue']
		if (Predicate.isNumber(integer)) return Tuple.make(attribute.key, integer)
		if (Predicate.isString(integer)) {
			return Tuple.make(
				attribute.key,
				pipe(
					Number.parse(integer),
					Option.filter(parsed => Math.abs(parsed) <= Number.decrement(2 ** 53)),
					Option.getOrElse(() => integer)
				)
			)
		}
		const double = attribute.value['doubleValue']
		if (Predicate.isNumber(double)) return Tuple.make(attribute.key, double)
		const bool = attribute.value['boolValue']
		if (Predicate.isBoolean(bool)) return Tuple.make(attribute.key, bool)
		const string = attribute.value['stringValue']
		if (Predicate.isString(string)) return Tuple.make(attribute.key, string)
		return Tuple.make(attribute.key, attribute.value)
	})
}

function textOf(attributes: Attributes, key: string) {
	return pipe(attributes, Record.get(key), Option.filter(Predicate.isString))
}

// The stored encoding truncates epoch nanoseconds to microseconds, then represents them as fractional milliseconds. A clock that runs fast dates nothing more than ten minutes past its receipt.
function instantOf(nanos: Duration.Duration, receivedAt: DateTime.Utc) {
	return pipe(
		DateTime.makeUnsafe(0),
		DateTime.mapEpochMillis(() => Duration.toMillis(Duration.micros(Duration.toNanosUnsafe(nanos) / 1000n))),
		DateTime.min(DateTime.addDuration(receivedAt, Duration.minutes(10)))
	)
}

// Who sent a record: its service, the side it runs on, the run its process started and the release it built.
export function senderOf(resource: Option.Option<Resource>) {
	const attributes = pipe(
		resource,
		Option.flatMap(Struct.get('attributes')),
		Option.map(attributesOf),
		Option.getOrElse(() => ({}))
	)
	return {
		run: pipe(
			textOf(attributes, 'scope.run.started_unix_nano'),
			Option.flatMap(Schema.decodeOption(Nano)),
			Option.map(started => DateTime.makeUnsafe(Math.floor(Duration.toMillis(started))))
		),
		runtime: pipe(
			textOf(attributes, 'scope.runtime'),
			Option.filter(Schema.is(Runtime)),
			Option.getOrElse(Function.constant('unknown' as const))
		),
		service: ServiceName.make(
			pipe(
				textOf(attributes, 'service.name'),
				Option.filter(String.isNonEmpty),
				Option.getOrElse(Function.constant('unknown'))
			)
		),
		version: pipe(
			textOf(attributes, 'service.version'),
			Option.filter(String.isNonEmpty),
			Option.map(version => ReleaseVersion.make(version))
		)
	}
}

// Effect names an HTTP span by its method alone, and our apps a handshake by its whole name: the route it reached, or a client's path, says which request it was; unrouted server hits, mostly scanners, share one name.
function requestName(
	name: string,
	kind: Option.Option<number>,
	method: Option.Option<string>,
	route: Option.Option<string>,
	path: Option.Option<string>
) {
	const isServer = Option.contains(kind, 2)
	if (!isServer && !Option.contains(method, name)) return name
	return Option.match(
		Option.all({asked: method, found: Option.orElse(route, () => (isServer ? Option.some('(no route)') : path))}),
		{onNone: () => name, onSome: request => `${request.asked} ${request.found}`}
	)
}

// The rows an OTLP traces export stores: one per span, and one per link into another trace.
export function spansOf(payload: TracesRequest, receivedAt: DateTime.Utc) {
	// One record for each span of one trace, however often an export names it: the last sent.
	const latest = pipe(
		payload.resourceSpans,
		Option.getOrElse(Array.empty),
		Array.map(group => ({
			records: pipe(
				group.scopeSpans,
				Option.getOrElse(Array.empty),
				Array.flatMap(scope => Array.getSomes(Option.getOrElse(scope.spans, Array.empty)))
			),
			// All spans in the group share one sender, regardless of instrumentation scope.
			sender: senderOf(group.resource)
		})),
		Array.flatMap(group =>
			Array.map(group.records, span => {
				// Which session asked is no one's to read later.
				const attributes = Record.remove(attributesOf(Option.getOrElse(span.attributes, Array.empty)), 'mcp.session.id')
				const method = textOf(attributes, 'http.request.method')
				const route = Option.filter(textOf(attributes, 'http.route'), String.isNonEmpty)
				const exceptions = Option.match(span.events, {
					onNone: () => [],
					onSome: events =>
						pipe(
							events,
							Array.filter(event => event.name === 'exception'),
							Array.map(event => attributesOf(Option.getOrElse(event.attributes, Array.empty)))
						)
				})
				// A subscription whose connection dropped ended, as every one does; its error still says how.
				const dropped =
					attributes['rpc.stream'] === true &&
					Array.isReadonlyArrayNonEmpty(exceptions) &&
					Array.every(exceptions, exception =>
						Option.isSome(Option.flatMap(textOf(exception, 'exception.message'), String.match(DROPPED)))
					)
				const failed = !dropped && Option.exists(span.status, status => Option.contains(status.code, 2))
				// A span is denied when every exception event is an AuthError, or its HTTP response is 401 or 403.
				const failure =
					attributes['http.response.status_code'] === 401 ||
					attributes['http.response.status_code'] === 403 ||
					(Array.isReadonlyArrayNonEmpty(exceptions) &&
						Array.every(exceptions, exception => Option.contains(textOf(exception, 'exception.type'), 'AuthError')))
						? ('denied' as const)
						: ('failed' as const)
				return {
					links: pipe(
						span.links,
						Option.getOrElse(() => []),
						Array.flatMap(link =>
							link.traceId === span.traceId
								? []
								: [
										SpanLink.make({
											linkedSpanId: link.spanId,
											linkedTraceId: link.traceId,
											spanId: span.spanId,
											traceId: span.traceId
										})
									]
						)
					),
					// Every field comes from the decoded export, so the constructor skips checking it again.
					span: Span.make({
						...group.sender,
						attributes,
						// Subtract before rounding the start so short spans at modern epochs retain their duration.
						duration: pipe(
							Duration.subtract(span.endTimeUnixNano, span.startTimeUnixNano),
							Duration.max(Duration.zero),
							Duration.toMillis,
							Duration.millis,
							Option.some
						),
						error: pipe(
							span.status,
							Option.flatMap(Struct.get('message')),
							Option.filter(Predicate.isString),
							Option.filter(message => (failed || dropped) && String.isNonEmpty(message))
						),
						exception: pipe(
							Array.head(exceptions),
							Option.flatMap(exception => textOf(exception, 'exception.message')),
							Option.filter(String.isNonEmpty)
						),
						// Nor does a name keep what an address or a private key in it carries.
						name: publicText(requestName(span.name, span.kind, method, route, textOf(attributes, 'url.path'))),
						parentSpanId: span.parentSpanId,
						spanId: span.spanId,
						start: instantOf(span.startTimeUnixNano, receivedAt),
						status: failed ? failure : ('ok' as const),
						traceId: span.traceId
					})
				}
			})
		),
		items => Record.values(Record.fromIterableBy(items, item => SpanLocator.key(item.span)))
	)
	return {links: Array.flatMap(latest, Struct.get('links')), spans: Array.map(latest, Struct.get('span'))}
}

// The rows an OTLP logs export stores; all of a group share its sender, regardless of instrumentation scope.
export function logsOf(payload: LogsRequest, receivedAt: DateTime.Utc) {
	return pipe(
		payload.resourceLogs,
		Option.getOrElse(Array.empty),
		Array.flatMap(group => {
			const sender = senderOf(group.resource)
			return pipe(
				group.scopeLogs,
				Option.getOrElse(Array.empty),
				Array.flatMap(scope => Array.getSomes(Option.getOrElse(scope.logRecords, Array.empty))),
				Array.map(log =>
					// Every field comes from the decoded record, so the constructor skips checking it again.
					ArrivingLog.make({
						...sender,
						attributes: attributesOf(Option.getOrElse(log.attributes, Array.empty)),
						message: Option.match(log.body, {onNone: Function.constant(''), onSome: wordsIn}),
						receivedAt,
						severity: log.severityNumber,
						spanId: log.spanId,
						time: instantOf(log.timeUnixNano, receivedAt),
						traceId: log.traceId
					})
				)
			)
		})
	)
}
