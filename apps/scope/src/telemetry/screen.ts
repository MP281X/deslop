import {Array, Function, Number, Option, Predicate, Record, Schema, String, Struct, pipe} from 'effect'

import {STATUS, inZone, shortHash} from '@deslop/components/format'

import type {Attributes, DiagnosticLog, TraceSpan} from './contract.ts'
import {
	diagnosticText,
	failureMessage,
	failureSummary,
	httpStatusLabel,
	isPrivateAttribute,
	logLevelOf,
	logSummary,
	plainAddress,
	wordsIn
} from './shared.ts'

// The HTTP attributes a failed span's error line already reads, so its details do not repeat them.
const HTTP_ATTRIBUTES = [
	'http.request.method',
	'http.response.status_code',
	'server.address',
	'server.port',
	'url.full',
	'url.path',
	'url.scheme'
] as const

// Log lines as a table draws them, each with its level and the second it was written.
export function logRows(logs: readonly DiagnosticLog[]) {
	return Array.map(logs, log => {
		const level = logLevelOf(log.severity)
		return {
			failed: level === 'error',
			id: `${log.id}`,
			level,
			// One record can be a megabyte: a line is cut to what it can hold.
			text: String.takeLeft(logSummary(log.message, level), 1024),
			time: inZone(log.time, 'second')
		}
	})
}

export type Wrapped = typeof Wrapped.Type
export const Wrapped = Schema.Record(Schema.String, Schema.Json)

function httpUrl(value: string) {
	if (!URL.canParse(value)) return undefined
	const url = new URL(value)
	if (url.protocol === 'http:' || url.protocol === 'https:') return url
	return undefined
}

function httpDetailFromUrl(name: string, method: Option.Option<string>, address: string) {
	return Option.map(Option.fromUndefinedOr(httpUrl(address)), url => {
		const path = plainAddress(url.pathname)
		if (name === Option.match(method, {onNone: () => path, onSome: verb => `${verb} ${path}`})) {
			return url.host
		}
		return Option.match(method, {onNone: () => `${url.host}${path}`, onSome: verb => `${verb} ${url.host}${path}`})
	})
}

function httpStatusFromAttributes(attributes: Attributes) {
	const code = attributes['http.response.status_code']
	if (Schema.is(Schema.Int)(code) && Number.between(code, {maximum: 599, minimum: 100})) return Option.some(`${code}`)
	if (Predicate.isString(code) && Option.isSome(String.match(code, /^[1-5]\d{2}$/u))) return Option.some(code)
	return Option.none<string>()
}

// One failed span's concise error and non-redundant HTTP target detail, shared by web and MCP trace details.
export function spanFailureText(
	span: TraceSpan,
	attributes: Option.Option<Attributes> = Option.none(),
	raw = failureMessage(span)
) {
	const message = Option.filter(raw, text => String.trim(text) !== span.name)
	const trimmed = Option.map(message, String.trim)
	const attrDetail = Option.flatMap(attributes, values => {
		const method = pipe(values, Record.get('http.request.method'), Option.filter(Predicate.isString))
		return pipe(
			Record.get(values, 'url.full'),
			Option.filter(Predicate.isString),
			Option.flatMap(address => httpDetailFromUrl(span.name, method, address))
		)
	})
	const parsedStatus = pipe(
		trimmed,
		Option.flatMap(text =>
			String.match(text, /^StatusCode error \((?<status>\d{3}) (?<method>\w+) (?<address>https?:\/\/\S+)\)$/u)
		),
		Option.map(matched => ({
			detail: httpDetailFromUrl(
				span.name,
				Option.fromUndefinedOr(matched.groups?.['method']),
				matched.groups?.['address'] ?? ''
			),
			error: Option.some(httpStatusLabel(matched.groups?.['status'] ?? ''))
		}))
	)
	const parsedCode = pipe(
		trimmed,
		Option.flatMap(text => String.match(text, /^(?:HTTP\s+)?(?<status>[45]\d{2})$/u)),
		Option.map(matched => ({detail: attrDetail, error: Option.some(httpStatusLabel(matched.groups?.['status'] ?? ''))}))
	)
	return pipe(
		parsedStatus,
		Option.orElse(() => parsedCode),
		Option.getOrElse(() =>
			Option.match(message, {
				onNone: () => ({
					detail: attrDetail,
					error: Option.some(
						pipe(
							attributes,
							Option.flatMap(httpStatusFromAttributes),
							Option.match({onNone: Function.constant(STATUS.failed), onSome: httpStatusLabel})
						)
					)
				}),
				onSome: text => ({
					detail: attrDetail,
					error: Option.some(String.replaceAll(text, /https?:\/\/\S+/giu, '[URL]'))
				})
			})
		)
	)
}

// Only human-facing views condense process output. The tool result keeps the diagnostic.
export function spanSummary(span: TraceSpan, attributes: Option.Option<Attributes>) {
	const cause = spanFailureText(span, attributes)
	const summary = Option.map(cause.error, failureSummary)
	return {
		detail: pipe(
			cause.detail,
			Option.map(String.slice(0, 72)),
			Option.orElse(() => Option.flatMap(summary, Struct.get('detail')))
		),
		error: Option.map(summary, Struct.get('headline'))
	}
}

// A span's attributes, without what its failure already says, and its name.
export function spanDetail(span: TraceSpan, values: Attributes) {
	const failing = span.status === 'failed'
	const attributes = pipe(
		Record.toEntries(values),
		Array.filter(
			entry =>
				entry[0] !== 'service.name' &&
				Option.isNone(String.match(entry[0], /(?:^|[._-])(?:parent[._-]?)?span[._-]?id$/iu))
		),
		Array.map(entry => {
			if (Predicate.isString(entry[1]) || Predicate.isNumber(entry[1]) || Predicate.isBoolean(entry[1])) {
				return {key: entry[0], value: `${entry[1]}`}
			}
			return {
				key: entry[0],
				value: pipe(
					Schema.decodeUnknownOption(Wrapped)(entry[1]),
					Option.flatMap(wrapped => Array.head(Record.values(wrapped))),
					Option.filter(inner => Predicate.isString(inner) || Predicate.isNumber(inner) || Predicate.isBoolean(inner)),
					Option.match({onNone: () => wordsIn(entry[1]), onSome: inner => `${inner}`})
				)
			}
		})
	)
	return {
		fields: pipe(
			attributes,
			Array.filter(
				attribute =>
					attribute.value !== span.name &&
					attribute.value !== span.spanId &&
					Option.isNone(
						String.match(
							attribute.key,
							/(?:^|[._-])(?:stderr|stacktrace|stack|cause|exception\.message|error\.message)$/iu
						)
					) &&
					!isPrivateAttribute(attribute.key) &&
					// A value of several lines is a dump, and one that carries something private stays with the agents' tools.
					Option.isNone(String.match(attribute.value, /[\r\n]/u)) &&
					!String.includes(diagnosticText(attribute.value), '[private]') &&
					!Option.contains(failureMessage(span), attribute.value) &&
					!(failing && Array.contains(HTTP_ATTRIBUTES, attribute.key)) &&
					(attribute.key !== 'error.type' ||
						!pipe(
							attributes,
							Array.findFirst(found => found.key === 'http.response.status_code'),
							Option.exists(code => code.value === attribute.value)
						))
			),
			Array.map(attribute => {
				if (attribute.key === 'url.full') {
					const url = httpUrl(attribute.value)
					if (Predicate.isNotUndefined(url)) {
						// Its query can carry a key, so neither the words nor the link keep it.
						const address = plainAddress(url.href)
						return {
							full: address,
							id: 'attribute:url.full',
							label: 'URL',
							url: address,
							value: String.replace(address, `${url.protocol}//`, '')
						}
					}
				}
				const value = plainAddress(attribute.value)
				return {
					full: value,
					id: `attribute:${attribute.key}`,
					label: attribute.key,
					url: undefined,
					value: shortHash(value)
				}
			})
		),
		title: span.name
	}
}
