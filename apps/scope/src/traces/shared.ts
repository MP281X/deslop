import {Array, Boolean, Option, Schema, Struct, pipe} from 'effect'

import {TraceSpan, spanKey} from '#telemetry/contract.ts'

type SpanNode = typeof SpanNode.Type
export const SpanNode = Schema.Struct(Struct.pick(TraceSpan.fields, ['depth', 'parent', 'spanId', 'traceId']))

type SpanDirection = typeof SpanDirection.Type
export const SpanDirection = Schema.Literals(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'])

// Use trace order, not the packed lanes, for peers at the same depth.
export function spanInDirection(spans: readonly SpanNode[], key: string, direction: SpanDirection) {
	return pipe(
		spans,
		Array.findFirst(item => spanKey(item) === key),
		Option.flatMap(current => {
			if (direction === 'ArrowUp') {
				return Option.flatMap(current.parent, parent =>
					Array.findFirst(spans, item => spanKey(item) === spanKey(parent))
				)
			}
			if (direction === 'ArrowDown') {
				return Array.findFirst(spans, item => Option.exists(item.parent, parent => spanKey(parent) === key))
			}
			const peers = Array.filter(spans, item => item.depth === current.depth)
			return pipe(
				peers,
				Array.findFirstIndex(item => item === current),
				Option.flatMap(index =>
					Array.get(
						peers,
						Boolean.match(direction === 'ArrowLeft', {onFalse: () => index + 1, onTrue: () => index - 1})
					)
				)
			)
		})
	)
}
