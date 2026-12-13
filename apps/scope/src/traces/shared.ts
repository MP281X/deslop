import {Number, Array, Option, Schema, Struct, pipe} from 'effect'

import {SpanLocator, TraceSpan} from '#telemetry/contract.ts'

export type SpanNode = typeof SpanNode.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- Encodes the navigation subset of each TraceSpan for the page; a class would refuse the wider spans.
export const SpanNode = Schema.Struct(Struct.pick(TraceSpan.fields, ['depth', 'parent', 'spanId', 'traceId']))

export type SpanDirection = typeof SpanDirection.Type
export const SpanDirection = Schema.Literals(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'])

// Use trace order, not the packed lanes, for peers at the same depth.
export function spanInDirection(spans: readonly SpanNode[], key: string, direction: SpanDirection) {
	return pipe(
		spans,
		Array.findFirst(item => SpanLocator.key(item) === key),
		Option.flatMap(current => {
			if (direction === 'ArrowUp') {
				return Option.flatMap(current.parent, parent => Array.findFirst(spans, item => SpanLocator.same(item, parent)))
			}
			if (direction === 'ArrowDown') {
				return Array.findFirst(spans, item => Option.exists(item.parent, parent => SpanLocator.key(parent) === key))
			}
			const peers = Array.filter(spans, item => item.depth === current.depth)
			return pipe(
				peers,
				Array.findFirstIndex(item => item === current),
				Option.flatMap(index =>
					Array.get(peers, direction === 'ArrowLeft' ? Number.decrement(index) : Number.increment(index))
				)
			)
		})
	)
}
