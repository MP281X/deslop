import {Function, Number, Option, Predicate, Record, Schema, String, pipe} from 'effect'

import {STATUS} from '@deslop/components/format'

import type {Attributes, TraceSpan} from './contract.ts'
import {failureMessage, httpStatusLabel, plainAddress} from './shared.ts'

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

// One failed span's concise error and non-redundant HTTP target detail.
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
