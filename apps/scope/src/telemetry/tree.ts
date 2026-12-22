import {Array, DateTime, Duration, HashMap, HashSet, Number, Option, Order, Record, Struct, Tuple, pipe} from 'effect'

import {SpanLink, SpanLocator, TraceSpan, TraceTree} from './contract.ts'
import type {SpanMetadata, TraceId} from './contract.ts'
import {brokenSpans, publicText} from './shared.ts'

const byStart = Order.mapInput(DateTime.Order, (span: Pick<SpanMetadata, 'start'>) => span.start)

// How long a span ran; an open one has run no time yet.
function spanDuration(span: Pick<SpanMetadata, 'duration'>) {
	return Option.getOrElse(span.duration, () => Duration.zero)
}

// The spans a tree walk has still to visit, first on top.
type Pending = Option.Option<{readonly depth: number; readonly node: TreeNode; readonly rest: Pending}>

// A span in start order, with the span it hangs under when the trace holds it.
type TreeNode = {
	readonly index: number
	readonly parent: Option.Option<{readonly index: number; readonly span: WalkSpan}>
	readonly span: WalkSpan
}

function pendingOf(steps: readonly {depth: number; node: TreeNode}[], rest: Pending) {
	return Array.reduceRight(steps, rest, (tail, step) => Option.some({...step, rest: tail}))
}

export type WalkSpan = Pick<SpanMetadata, keyof typeof SpanMetadata.fields> & {
	readonly failedChildOmitted: boolean
	readonly visible: boolean
}

// A trace and the traces its links join, as one tree. The read always retains both ends of the full time range.
export function traceTree(
	id: TraceId,
	spans: readonly WalkSpan[],
	at: DateTime.Utc,
	links: readonly SpanLink[],
	total = spans.length
) {
	const ordered = Array.sort(spans, byStart)
	const indexed = Array.map(ordered, (span, index) => ({index, span}))
	const byId = HashMap.fromIterable(Array.map(indexed, item => Tuple.make(SpanLocator.of(item.span), item)))
	// SQL resolves one link per member, from its root to the span that started it.
	const linked = HashMap.fromIterable(Array.map(links, link => Tuple.make(SpanLocator.of(link), SpanLink.target(link))))

	// A trace's start and length, without assembling its tree.
	const timing = Array.match(ordered, {
		onEmpty: () => ({durationMs: Duration.zero, start: at}),
		onNonEmpty: group => {
			const start = pipe(group, Array.map(Struct.get('start')), Array.min<DateTime.Utc>(DateTime.Order))
			return {
				durationMs: Array.reduce(group, Duration.zero, (end, span) =>
					pipe(DateTime.distance(start, span.start), Duration.sum(spanDuration(span)), Duration.max(end))
				),
				start
			}
		}
	})
	const nodes = Array.map(
		indexed,
		item =>
			({
				...item,
				parent: pipe(
					HashMap.get(linked, SpanLocator.of(item.span)),
					Option.orElse(() => SpanLocator.parentOf(item.span)),
					Option.flatMap(parent => HashMap.get(byId, parent)),
					Option.filter(parent => parent.index !== item.index)
				)
			}) satisfies TreeNode
	)
	const children = pipe(
		nodes,
		Array.flatMap(node => Option.toArray(Option.map(node.parent, parent => ({child: node, parent: parent.index})))),
		Array.groupBy(entry => `${entry.parent}`)
	)
	// One walk from the roots in start order, each span's children after it; a span whose parents loop through links starts its own branch.
	const walked = Array.map(
		Array.getSomes(
			Array.unfold<{pending: Pending; seen: HashSet.HashSet<number>}, Option.Option<{depth: number; node: TreeNode}>>(
				{
					pending: pendingOf(
						Array.map([...Array.filter(nodes, node => Option.isNone(node.parent)), ...nodes], node => ({
							depth: 0,
							node
						})),
						Option.none()
					),
					seen: HashSet.empty<number>()
				},
				state =>
					Option.map(state.pending, top => {
						if (HashSet.has(state.seen, top.node.index)) return Tuple.make(Option.none(), {...state, pending: top.rest})
						const next = pipe(
							children,
							Record.get(`${top.node.index}`),
							Option.getOrElse(() => []),
							Array.map(entry => ({depth: Number.increment(top.depth), node: entry.child}))
						)
						return Tuple.make(
							Option.liftPredicate(top, row => row.node.span.visible),
							{pending: pendingOf(next, top.rest), seen: HashSet.add(state.seen, top.node.index)}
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
					'run',
					'runtime',
					'service',
					'spanId',
					'start',
					'status',
					'traceId',
					'version'
				]),
				depth: step.depth,
				durationMs: spanDuration(step.node.span),
				failedChildOmitted: step.node.span.failedChildOmitted,
				// One stored before names were cleaned on arrival is cleaned here.
				name: publicText(step.node.span.name),
				offsetMs: DateTime.distance(timing.start, step.node.span.start),
				// The span the walk reached it from, so a span that starts its own branch where parents loop has none and no parent chain loops.
				parent: step.depth === 0 ? Option.none() : Option.map(step.node.parent, parent => SpanLocator.of(parent.span))
			})
	)
	// The earliest span of these where a failure began, read from the walked tree as the rows read it.
	function firstBroken(among: readonly TraceSpan[]) {
		const broken = brokenSpans(among)
		return pipe(
			among,
			Array.filter(span => HashSet.has(broken, SpanLocator.key(span))),
			Array.match({
				onEmpty: () => Option.none<SpanLocator>(),
				onNonEmpty: candidates => Option.some(SpanLocator.of(Array.min(candidates, byStart)))
			})
		)
	}
	// The trace's own spans that hang under none of its own, one sent without a parent before one whose parent never came, as its row names it.
	const tops = Array.filter(
		ordered,
		span => span.traceId === id && !Option.exists(SpanLocator.parentOf(span), parent => HashMap.has(byId, parent))
	)
	return TraceTree.make({
		durationMs: timing.durationMs,
		// Where the trace itself broke, as its row says it, before where one joined to it did.
		failure: Option.orElse(firstBroken(Array.filter(walked, span => span.traceId === id)), () => firstBroken(walked)),
		id,
		omitted: total - walked.length,
		root: pipe(
			tops,
			Array.findFirst(span => Option.isNone(span.parentSpanId)),
			Option.orElse(() => Array.head(tops)),
			Option.map(SpanLocator.of)
		),
		spans: walked,
		start: timing.start
	})
}
