import {
	Array,
	DateTime,
	Duration,
	Function,
	HashMap,
	HashSet,
	Number,
	Option,
	Order,
	Record,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {
	Operation,
	OperationKey,
	Overview,
	RetainedService,
	SpanLink,
	SpanLocator,
	TraceSpan,
	TraceTree,
	appName
} from './contract.ts'
import type {AppName, CountedOperation, OperationTrace, SpanMetadata, TraceId} from './contract.ts'

import {Count} from '#activity/contract.ts'
import type {Use} from '#activity/contract.ts'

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
	readonly parent: Option.Option<{readonly index: number; readonly span: SpanMetadata}>
	readonly span: SpanMetadata
}

function pendingOf(steps: readonly {depth: number; node: TreeNode}[], rest: Pending) {
	return Array.reduceRight(steps, rest, (tail, step) => Option.some({...step, rest: tail}))
}

// A trace and the traces its links join, as one tree in start order with each span's logs beside it.
export function traceTree(id: TraceId, spans: readonly SpanMetadata[], at: DateTime.Utc, links: readonly SpanLink[]) {
	const ordered = Array.sort(spans, byStart)
	const indexed = Array.map(ordered, (span, index) => ({index, span}))
	const byId = HashMap.fromIterable(Array.map(indexed, item => Tuple.make(SpanLocator.of(item.span), item)))
	// Each span's first link into a span the trace holds; later links of the same span lose to it.
	const linkOf = HashMap.fromIterable(
		pipe(
			links,
			Array.filter(link => HashMap.has(byId, SpanLink.target(link))),
			Array.map(link => Tuple.make(SpanLocator.of(link), link)),
			Array.reverse
		)
	)
	// Each linked trace's root hangs under the span it links to, its own link first.
	const linked = HashMap.fromIterable(
		Array.flatMap(Record.values(Array.groupBy(ordered, Struct.get('traceId'))), group => {
			// The span a trace starts from: one whose parent the trace doesn't hold, one sent without a parent before one whose parent is missing, the earliest if a skewed clock leaves several.
			const members = HashSet.fromIterable(Array.map(group, Struct.get('spanId')))
			const candidates = pipe(
				group,
				Array.filter(span => !Option.exists(span.parentSpanId, parent => HashSet.has(members, parent))),
				Array.match({onEmpty: () => group, onNonEmpty: Function.identity})
			)
			const root = pipe(
				candidates,
				Array.filter(span => Option.isNone(span.parentSpanId)),
				Array.match({onEmpty: () => candidates, onNonEmpty: Function.identity}),
				Array.min<SpanMetadata>(byStart)
			)
			return pipe(
				[root, ...group],
				Array.findFirst(span => HashMap.get(linkOf, SpanLocator.of(span))),
				Option.match({onNone: () => [], onSome: link => [[SpanLocator.of(root), SpanLink.target(link)] as const]})
			)
		})
	)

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
	const walk = Array.getSomes(
		Array.unfold<{pending: Pending; seen: HashSet.HashSet<number>}, Option.Option<{depth: number; node: TreeNode}>>(
			{
				pending: pendingOf(
					Array.map([...Array.filter(nodes, node => Option.isNone(node.parent)), ...nodes], node => ({depth: 0, node})),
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
					return Tuple.make(Option.some(top), {
						pending: pendingOf(next, top.rest),
						seen: HashSet.add(state.seen, top.node.index)
					})
				})
		)
	)
	// Effect marks every span a failure passed through as failed, so where it broke is the failed span with no failed child.
	const failedSpans = Array.filter(ordered, span => span.status === 'failed')
	const parents = HashSet.fromIterable(Array.getSomes(Array.map(failedSpans, SpanLocator.parentOf)))
	const broken = pipe(
		failedSpans,
		Array.filter(span => !HashSet.has(parents, SpanLocator.of(span))),
		Array.match({
			onEmpty: () => Option.none<SpanMetadata>(),
			onNonEmpty: candidates => Option.some(Array.min(candidates, byStart))
		})
	)
	return TraceTree.make({
		durationMs: timing.durationMs,
		failure: Option.map(broken, SpanLocator.of),
		id,
		spans: Array.map(walk, step =>
			TraceSpan.make({
				...Struct.pick(step.node.span, [
					'duration',
					'error',
					'exception',
					'name',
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
				offsetMs: DateTime.distance(timing.start, step.node.span.start),
				// The span the walk reached it from, so a span that starts its own branch where parents loop has none and no parent chain loops.
				parent: step.depth === 0 ? Option.none() : Option.map(step.node.parent, parent => SpanLocator.of(parent.span))
			})
		),
		start: timing.start
	})
}

// An operation's counts over the range and the traces kept of it.
type CountedTraces = {
	readonly operation: CountedOperation
	readonly traces: Array.NonEmptyReadonlyArray<OperationTrace>
}

// Apps with failures lead, then the busiest; each app's operations count only the traces started in the page's time frame, so a quiet app keeps its tab with no rows.
export function overviewOf(
	operations: readonly CountedOperation[],
	traces: HashMap.HashMap<OperationKey, Array.NonEmptyReadonlyArray<OperationTrace>>,
	services: readonly RetainedService[]
) {
	const byApp = pipe(
		// An operation without a kept trace has no row.
		Array.flatMap(operations, operation =>
			pipe(
				HashMap.get(traces, OperationKey.of(operation)),
				Option.map(kept => ({operation, traces: kept})),
				Option.toArray
			)
		),
		Array.groupBy(item => item.operation.app),
		Record.map(group =>
			pipe(
				group,
				Array.sort(
					pipe(
						Order.flip(Order.Boolean),
						Order.mapInput((item: CountedTraces) => item.operation.failures > 0),
						Order.combine(Order.mapInput(Order.flip(DateTime.Order), (item: CountedTraces) => item.operation.latest))
					)
				),
				Array.map(item =>
					Operation.make({
						...Struct.pick(item.operation, ['count', 'failures', 'name', 'p50Ms', 'p95Ms', 'runtime']),
						traces: item.traces
					})
				)
			)
		)
	)
	return Overview.make({
		apps: pipe(
			Record.values(Array.groupBy(services, item => appName(item.service))),
			Array.map(group => ({
				...RetainedService.Total.combineAll(group),
				name: appName(Array.headNonEmpty(group).service)
			})),
			Array.sort(
				pipe(
					Order.flip(Order.Number),
					Order.mapInput((app: {count: number; failures: number}) => app.failures),
					Order.combine(Order.mapInput(Order.flip(Order.Number), (app: {count: number; failures: number}) => app.count))
				)
			),
			Array.map(app => ({
				name: app.name,
				operations: pipe(
					byApp,
					Record.get(app.name),
					Option.getOrElse(() => [])
				)
			}))
		)
	})
}

// One app's slots, the operations of each slot added up, in slot order.
export function appTotals(rows: Array.NonEmptyReadonlyArray<Use & {readonly app: AppName; readonly at: number}>) {
	return {
		name: rows[0].app,
		slots: pipe(
			rows,
			Array.groupBy(row => `${row.at}`),
			Record.values,
			Array.map(group => Count.of({...Count.Total.combineAll(group), at: group[0].at})),
			Array.sortWith(Struct.get('at'), Number.Order)
		)
	}
}
