import {Array, Option, String, pipe} from 'effect'

import type {SpanFailure} from './contract.ts'

// The diagnostic a failed span is remembered by: its exception's message or its status line, first line only, no stack trace.
export function diagnosis(span: SpanFailure) {
	return pipe(
		span.exception,
		Option.orElse(() => span.error),
		Option.map(message => pipe(message, String.split('\n'), Array.headNonEmpty, String.trim, String.slice(0, 300))),
		Option.filter(String.isNonEmpty)
	)
}
