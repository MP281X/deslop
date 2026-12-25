import {Array, Function, Number, Option, Predicate, Record, String, Struct, pipe} from 'effect'
import type {Schema} from 'effect'

import {STATUS} from '@deslop/components/format'

import type {TraceSpan} from './contract.ts'
import type {SpanSaid} from './diagnostics.ts'
import {diagnosticText, failureMessage, httpStatusLabel, plainAddress} from './shared.ts'

function httpDetail(name: string, method: Option.Option<string>, address: string) {
	return pipe(
		Option.fromNullOr(URL.parse(address)),
		// Any other kind of address, such as a mailto, carries more than a host and a path.
		Option.filter(url => Array.contains(['http:', 'https:'], url.protocol)),
		Option.map(url => {
			const path = plainAddress(url.pathname)
			const verb = Option.match(method, {onNone: Function.constant(''), onSome: asked => `${asked} `})
			return name === `${verb}${path}` ? url.host : `${verb}${url.host}${path}`
		})
	)
}

// One failed span's concise error and non-redundant HTTP target detail.
export function spanFailureText(span: TraceSpan, said: Option.Option<SpanSaid>) {
	const attributes = Option.match(said, {onNone: Record.empty<string, Schema.Json>, onSome: Struct.get('attributes')})
	const message = pipe(
		said,
		Option.getOrElse(() => span),
		failureMessage,
		Option.filter(text => String.trim(text) !== span.name)
	)
	function matched(pattern: RegExp) {
		return pipe(
			message,
			Option.flatMap(text => String.match(String.trim(text), pattern)),
			Option.flatMap(found => Option.fromUndefinedOr(found.groups))
		)
	}
	const asked = matched(/^StatusCode error \((?<status>\d{3}) (?<method>\w+) (?<address>https?:\/\/\S+)\)$/u)
	function textOf(key: string) {
		return pipe(attributes, Record.get(key), Option.filter(Predicate.isString))
	}
	return {
		detail: Option.match(asked, {
			onNone: () =>
				Option.flatMap(textOf('url.full'), address => httpDetail(span.name, textOf('http.request.method'), address)),
			onSome: found => httpDetail(span.name, Record.get(found, 'method'), found['address'] ?? '')
		}),
		error: pipe(
			asked,
			Option.orElse(() => matched(/^(?:HTTP\s+)?(?<status>[45]\d{2})$/u)),
			Option.flatMap(Record.get('status')),
			Option.orElse(() =>
				pipe(
					attributes,
					Record.get('http.response.status_code'),
					Option.filter(Predicate.isNumber),
					// A request that got no answer has the code 0.
					Option.filter(Number.between({maximum: 599, minimum: 100})),
					Option.filter(() => Option.isNone(message)),
					Option.map(code => `${code}`)
				)
			),
			Option.match({
				onNone: () => Option.getOrElse(message, Function.constant(STATUS.failed)),
				onSome: httpStatusLabel
			}),
			diagnosticText
		)
	}
}
