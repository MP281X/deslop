import {Array, DateTime, Duration, Function, HashSet, Number, Option, Order, Record, Struct, Tuple, pipe} from 'effect'

import {SpanLink, SpanLocator, TraceSpan, TraceTree} from './contract.ts'
import type {SpanMetadata, TraceId} from './contract.ts'
import {brokenSpans, publicText} from './shared.ts'

// A span with the one it hangs under when the trace holds it.
type TreeNode = {readonly parent: Option.Option<SpanLocator>; readonly span: WalkSpan}

// The spans a tree walk has still to visit, first on top.
type Step = {readonly depth: number; readonly node: TreeNode; readonly streamed: boolean}
type Pending = Option.Option<Step & {readonly rest: Pending}>

function pendingOf(steps: readonly Step[], rest: Pending) {
	return Array.reduceRight(steps, rest, (tail, step) => Option.some({...step, rest: tail}))
}

export type WalkSpan = Pick<SpanMetadata, keyof typeof SpanMetadata.fields> & {
	readonly failedChildOmitted: boolean
	// The one its trace is named and timed by.
	readonly runDuration: Option.Option<Duration.Duration>
	readonly stream: boolean
	readonly visible: boolean
}

// The earliest, and of those that began at once the one incidents name.
const FIRST = Order.mapInput(Order.Tuple([Duration.Order, Order.String]), (span: TraceSpan) =>
	Tuple.make(span.offsetMs, span.spanId)
)

// The earliest span of these where a failure began, read from the walked tree as the rows read it.
function firstBroken(among: readonly TraceSpan[]) {
	const broken = brokenSpans(among)
	return pipe(
		among,
		Array.filter(span => HashSet.has(broken, SpanLocator.key(span))),
		Array.match({
			onEmpty: () => Option.none<SpanLocator>(),
			onNonEmpty: candidates => Option.some(SpanLocator.of(Array.min(candidates, FIRST)))
		})
	)
}

// A trace and the traces its links join, as one tree, from its spans in start order. The read always retains both ends of the full time range.
export function traceTree(
	id: TraceId,
	spans: readonly WalkSpan[],
	start: DateTime.Utc,
	options: {links?: readonly SpanLink[]; total?: number} = {}
) {
	const byKey = Record.fromIterableBy(spans, SpanLocator.key)
	// SQL resolves one link per member, from its root to the span it hangs under.
	const linked = Record.fromIterableWith(options.links ?? [], link => [SpanLocator.key(link), SpanLink.target(link)])
	// Each span with the one it hangs under when the trace holds it.
	const nodes = Array.map(spans, span => ({
		parent: pipe(
			Record.get(linked, SpanLocator.key(span)),
			Option.orElse(() => Option.map(span.parentSpanId, spanId => SpanLocator.make({spanId, traceId: span.traceId}))),
			Option.filter(parent => !SpanLocator.same(parent, span) && Record.has(byKey, SpanLocator.key(parent)))
		),
		span
	}))
	const children = Array.groupBy(nodes, node =>
		Option.match(node.parent, {onNone: Function.constant(''), onSome: SpanLocator.key})
	)
	// One walk from the roots in start order, each span's children after it; a span whose parents loop through links starts its own branch.
	const walked = Array.map(
		Array.getSomes(
			Array.unfold<{pending: Pending; seen: HashSet.HashSet<string>}, Option.Option<Step>>(
				{
					pending: pendingOf(
						Array.map([...(children[''] ?? []), ...nodes], node => ({depth: 0, node, streamed: node.span.stream})),
						Option.none()
					),
					seen: HashSet.empty()
				},
				state =>
					Option.map(state.pending, top => {
						const key = SpanLocator.key(top.node.span)
						if (HashSet.has(state.seen, key)) return Tuple.make(Option.none(), {...state, pending: top.rest})
						const next = Array.map(children[key] ?? [], node => ({
							depth: Number.increment(top.depth),
							node,
							streamed: top.streamed || node.span.stream
						}))
						return Tuple.make(
							Option.liftPredicate(top, step => step.node.span.visible),
							{pending: pendingOf(next, top.rest), seen: HashSet.add(state.seen, key)}
						)
					})
			)
		),
		step =>
			TraceSpan.make({
				...Struct.pick(step.node.span, [
					'duration',
					'error',
					'exception',
					'failedChildOmitted',
					'runtime',
					'service',
					'spanId',
					'status',
					'traceId'
				]),
				depth: step.depth,
				// One stored before names were cleaned on arrival is cleaned here.
				name: publicText(step.node.span.name),
				offsetMs: DateTime.distance(start, step.node.span.start),
				// The span the walk reached it from, so a span that starts its own branch where parents loop has none and no parent chain loops.
				parent: step.depth === 0 ? Option.none() : step.node.parent,
				streamed: step.streamed
			})
	)
	const own = Array.filter(walked, span => span.traceId === id)
	const run = Array.findFirst(spans, span => span.traceId === id && Option.isSome(span.runDuration))
	return TraceTree.make({
		duration: pipe(
			run,
			Option.flatMap(Struct.get('runDuration')),
			Option.getOrElse(() => Duration.zero)
		),
		// Where the trace itself broke, as its row says it, before where one joined to it did.
		failure: Option.orElse(firstBroken(own), () => firstBroken(walked)),
		id,
		omitted: (options.total ?? spans.length) - walked.length,
		root: Option.map(run, SpanLocator.of),
		spans: walked,
		start
	})
}
