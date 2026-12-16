import {Number, Array, Option, Schema, Struct, pipe} from 'effect'

import {SpanLocator, TraceSpan} from '#telemetry/contract.ts'

export type SpanNode = typeof SpanNode.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- Encodes the navigation subset of each TraceSpan for the page; a class would refuse the wider spans.
export const SpanNode = Schema.Struct(Struct.pick(TraceSpan.fields, ['parent', 'spanId', 'traceId']))

export type SpanDirection = typeof SpanDirection.Type
export const SpanDirection = Schema.Literals(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'])

// Up and Down visit every visible row. Left and Right follow the trace tree.
export function spanInDirection(spans: readonly SpanNode[], key: string, direction: SpanDirection) {
	return pipe(
		spans,
		Array.findFirstWithIndex(item => SpanLocator.key(item) === key),
		Option.flatMap(found => {
			if (direction === 'ArrowUp') return Array.get(spans, Number.decrement(found[1]))
			if (direction === 'ArrowDown') return Array.get(spans, Number.increment(found[1]))
			if (direction === 'ArrowRight') {
				return Array.findFirst(spans, item => Option.exists(item.parent, parent => SpanLocator.key(parent) === key))
			}
			return Option.flatMap(found[0].parent, parent => Array.findFirst(spans, item => SpanLocator.same(item, parent)))
		})
	)
}
