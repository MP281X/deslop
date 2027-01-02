import {isIP} from 'node:net'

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

import type {AttributeWire, LogsWire, ResourceWire, TracesWire} from './contract.ts'

import {ArrivingLog, ReleaseVersion, Runtime, ServiceName, Span, SpanLink, SpanLocator} from '#telemetry/contract.ts'
import type {Attributes} from '#telemetry/contract.ts'
import {isPrivateAttribute, publicText, wordsIn} from '#telemetry/shared.ts'

// How a connection breaks once open: not one that never opened, nor 4408, the clients' own code for a call never answered.
const DROPPED = /^Socket(?:CloseError(?!: 4408)|ReadError)/u

// The receiver also takes older and anonymous exports. Clean before sampling, statement interning or indexing.
function storedText(text: string) {
	// oxlint-disable-next-line effecttsgo/prefer-effect-string -- Only a replacer callback can distinguish an IP from a timestamp.
	return publicText(text).replaceAll(
		/(?<!\d)(?:\d{1,3}\.){3}\d{1,3}(?!\d)|(?<![\w:])(?:[\da-f]{0,4}:){2,7}(?:(?:\d{1,3}\.){3}\d{1,3}|[\da-f]{0,4})(?![\w:])/giu,
		address => (isIP(address) === 0 ? address : '[private]')
	)
}

function clean(value: Schema.Json): Schema.Json {
	if (Predicate.isString(value)) return storedText(value)
	if (Array.isArray<Schema.Json>(value)) return Array.map(value, clean)
	if (Predicate.isNull(value) || Predicate.isNumber(value) || Predicate.isBoolean(value)) return value
	if (Predicate.isString(value['key']) && isPrivateAttribute(value['key'])) return {}
	return pipe(
		value,
		Record.filter((_, key) => !isPrivateAttribute(key)),
		Record.map(clean)
	)
}

// OTLP's attribute list as one object, each primitive unwrapped; an array or map keeps the shape OTLP sent.
export function attributesOf(attributes: readonly AttributeWire[]) {
	return pipe(
		attributes,
		Array.filter(attribute => !isPrivateAttribute(attribute.key)),
		Record.fromIterableWith<AttributeWire, string, Schema.Json>(attribute => {
			// An OTLP attribute's one primitive value, unwrapped; an integer past what a number holds exactly stays the string OTLP sent.
			const integer = attribute.value['intValue']
			if (Predicate.isNumber(integer)) return Tuple.make(attribute.key, integer)
			if (Predicate.isString(integer)) {
				return Tuple.make(
					attribute.key,
					pipe(
						Number.parse(integer),
						Option.filter(parsed => Math.abs(parsed) <= Number.decrement(2 ** 53)),
						Option.getOrElse(() => storedText(integer))
					)
				)
			}
			const double = attribute.value['doubleValue']
			if (Predicate.isNumber(double)) return Tuple.make(attribute.key, double)
			const bool = attribute.value['boolValue']
			if (Predicate.isBoolean(bool)) return Tuple.make(attribute.key, bool)
			const string = attribute.value['stringValue']
			if (Predicate.isString(string)) return Tuple.make(attribute.key, storedText(string))
			return Tuple.make(attribute.key, clean(attribute.value))
		})
	)
}

function textOf(attributes: Attributes, key: string) {
	return pipe(attributes, Record.get(key), Option.filter(Predicate.isString))
}

// The stored encoding truncates epoch nanoseconds to microseconds, then represents them as fractional milliseconds.
function millisOf(nanos: Duration.Duration) {
	return Duration.toMillis(Duration.micros(Duration.toNanosUnsafe(nanos) / 1000n))
}

// Dates what one sender exported together, by the last moment each record tells of. Nothing can have happened after it arrived, so a clock that runs more than a minute fast is set back by as much, and all it dated stays as far apart.
function instantsOf(dated: readonly Duration.Duration[], receivedAt: DateTime.Utc) {
	const ahead =
		Array.reduce(dated, 0, (latest, nanos) => Number.max(latest, millisOf(nanos))) - DateTime.toEpochMillis(receivedAt)
	const back = ahead > Duration.toMillis('1 minute') ? ahead : 0
	return (nanos: Duration.Duration) => DateTime.mapEpochMillis(DateTime.makeUnsafe(0), () => millisOf(nanos) - back)
}

// Who sent a record: its service, the side it runs on and the release it built.
export function senderOf(resource: Option.Option<ResourceWire>) {
	const attributes = attributesOf(Option.match(resource, {onNone: () => [], onSome: Struct.get('attributes')}))
	return {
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
function requestName(name: string, kind: Option.Option<number>, attributes: Attributes) {
	const method = textOf(attributes, 'http.request.method')
	const route = Option.filter(textOf(attributes, 'http.route'), String.isNonEmpty)
	const isServer = Option.contains(kind, 2)
	if (!isServer && !Option.contains(method, name)) return name
	return Option.match(
		Option.all({
			asked: method,
			found: Option.orElse(route, () => (isServer ? Option.some('(no route)') : textOf(attributes, 'url.path')))
		}),
		{onNone: () => name, onSome: request => `${request.asked} ${request.found}`}
	)
}

// The rows an OTLP traces export stores: one per span, and one per link into another trace.
export function spansOf(payload: TracesWire, receivedAt: DateTime.Utc) {
	// One record for each span of one trace, however often an export names it: the last sent.
	return pipe(
		payload.resourceSpans,
		Array.flatMap(group => {
			// All spans in the group share one sender, regardless of instrumentation scope.
			const sender = senderOf(group.resource)
			const spans = Array.flatMap(group.scopeSpans, scope => Array.getSomes(scope.spans))
			const instantOf = instantsOf(
				Array.map(spans, span => Duration.max(span.startTimeUnixNano, span.endTimeUnixNano)),
				receivedAt
			)
			return Array.map(spans, span => {
				const attributes = attributesOf(span.attributes)
				const exceptions = pipe(
					span.events,
					Array.filter(event => event.name === 'exception'),
					Array.map(event => attributesOf(event.attributes))
				)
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
						Array.filter(link => link.traceId !== span.traceId),
						Array.map(link =>
							SpanLink.make({
								...Struct.pick(span, ['spanId', 'traceId']),
								linkedSpanId: link.spanId,
								linkedTraceId: link.traceId
							})
						)
					),
					server: Option.contains(span.kind, 2),
					// Every field comes from the decoded export, so the constructor skips checking it again.
					span: Span.make({
						...sender,
						attributes,
						// Subtract before rounding the start so short spans at modern epochs retain their duration.
						duration: pipe(
							Duration.subtract(span.endTimeUnixNano, span.startTimeUnixNano),
							Duration.max(Duration.zero),
							Duration.toMillis,
							Duration.millis
						),
						error: pipe(
							span.status,
							Option.flatMap(Struct.get('message')),
							Option.filter(Predicate.isString),
							Option.filter(message => (failed || dropped) && String.isNonEmpty(message)),
							Option.map(storedText)
						),
						exception: pipe(
							Array.head(exceptions),
							Option.flatMap(exception => textOf(exception, 'exception.message')),
							Option.filter(String.isNonEmpty)
						),
						// Nor does a name keep what an address or a private key in it carries.
						name: storedText(requestName(span.name, span.kind, attributes)),
						...Struct.pick(span, ['parentSpanId', 'spanId', 'traceId']),
						start: instantOf(span.startTimeUnixNano),
						status: failed ? failure : ('ok' as const)
					}),
					warned: pipe(
						span.events,
						Array.flatMap(Struct.get('attributes')),
						Array.some(
							attribute =>
								attribute.key === 'effect.logLevel' &&
								Array.contains(['WARN', 'ERROR', 'FATAL'], attribute.value['stringValue'])
						)
					)
				}
			})
		}),
		items => Record.values(Record.fromIterableBy(items, item => SpanLocator.key(item.span)))
	)
}

// The rows an OTLP logs export stores; all of a group share its sender, regardless of instrumentation scope.
export function logsOf(payload: LogsWire, receivedAt: DateTime.Utc) {
	return Array.flatMap(payload.resourceLogs, group => {
		const sender = senderOf(group.resource)
		const logs = Array.flatMap(group.scopeLogs, scope => Array.getSomes(scope.logRecords))
		const instantOf = instantsOf(Array.map(logs, Struct.get('timeUnixNano')), receivedAt)
		return Array.map(logs, log =>
			// Every field comes from the decoded record, so the constructor skips checking it again.
			ArrivingLog.make({
				...sender,
				attributes: Record.remove(attributesOf(log.attributes), 'url.path'),
				message: Option.match(log.body, {onNone: Function.constant(''), onSome: body => storedText(wordsIn(body))}),
				severity: log.severityNumber,
				...Struct.pick(log, ['spanId', 'traceId']),
				time: instantOf(log.timeUnixNano)
			})
		)
	})
}
