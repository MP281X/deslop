import {Array, Duration, Function, HashSet, Number, Option, Order, Record, Struct, Tuple, pipe} from 'effect'

import {SpanLocator} from '#telemetry/contract.ts'
import type {TraceSpan, TraceTree} from '#telemetry/contract.ts'
import {brokenSpans, diagnosticText, failureMessage} from '#telemetry/shared.ts'

// One answer carries every key failure and where the time went, without extra calls or tokens.
const ROWS = 12
const FAILED_ROWS = 8
// A step one child fills this far says nothing that child doesn't, and calls whose time overlaps less than the rest ran one after another.
const FILLED = 0.9
// Steps under this much of the run explain nothing of its length.
const SMALL = 0.01

const offsetOrder = Order.mapInput(Duration.Order, (span: TraceSpan) => span.offsetMs)
const lengthOrder = Order.mapInput(Duration.Order, (span: TraceSpan) => span.duration)

// A step and the child that fills it, down to the last: what they waited for is the last one's.
type Chain = Array.NonEmptyReadonlyArray<TraceSpan>

// How long at least one of these ran.
function coveredBy(spans: readonly TraceSpan[]) {
	return pipe(
		spans,
		Array.sort(offsetOrder),
		Array.reduce({end: Duration.zero, ms: Duration.zero}, (sum, span) => {
			const end = Duration.max(sum.end, Duration.sum(span.offsetMs, span.duration))
			return {end, ms: Duration.sum(sum.ms, Duration.subtract(end, Duration.max(sum.end, span.offsetMs)))}
		}),
		Struct.get('ms')
	)
}

// What the run a trace is read for came to: how long it took and how it ended, which logs alone do not say. A trace can be read with others joined to it by links, so only its own spans count, as they do for the row.
export function outcomeOf(trace: TraceTree) {
	const own = Array.filter(trace.spans, span => span.traceId === trace.id)
	function ownAt(locator: Option.Option<SpanLocator>) {
		return Option.flatMap(locator, found => Array.findFirst(own, span => SpanLocator.same(span, found)))
	}
	const root = Option.orElse(ownAt(trace.root), () => Array.head(own))
	const from = Option.match(root, {onNone: () => Duration.zero, onSome: Struct.get('offsetMs')})
	const end = Option.match(root, {
		onNone: () => Duration.zero,
		onSome: span => Duration.sum(span.offsetMs, span.duration)
	})
	// Over when its work is, not when a subscription it opened closes, unless it is one itself.
	const work = Array.filter(own, span => !span.streamed)
	return {
		// What was under way when the run itself ended, as its row counts it.
		duration: pipe(
			Array.isArrayEmpty(work) ? own : work,
			Array.filter(span => Duration.isLessThanOrEqualTo(span.offsetMs, end)),
			Array.reduce(from, (last, span) => Duration.max(last, Duration.sum(span.offsetMs, span.duration))),
			Duration.subtract(from)
		),
		ended: Option.map(root, span => {
			if (Option.isSome(ownAt(trace.failure))) return 'failed' as const
			return span.status === 'denied' ? ('denied' as const) : ('passed' as const)
		}),
		root
	}
}

// Where a run broke: each failure and each refusal at its origin, and the one the run itself is blamed on.
export function brokenSetOf(tree: TraceTree) {
	const denied = Array.filter(tree.spans, span => span.status === 'denied')
	// A run is not refused by one it started.
	const passedOn = pipe(
		denied,
		Array.map(span => Option.filter(span.parent, parent => parent.traceId === span.traceId)),
		Array.getSomes,
		Array.map(SpanLocator.key),
		HashSet.fromIterable
	)
	const origins = HashSet.union(
		brokenSpans(tree.spans),
		HashSet.difference(HashSet.fromIterable(Array.map(denied, SpanLocator.key)), passedOn)
	)
	return Option.match(tree.failure, {
		onNone: () => origins,
		onSome: locator => HashSet.add(origins, SpanLocator.key(locator))
	})
}

// The steps that explain a run, equal ones as one row, in the order they started: where it broke, then where the time went. What started the run, and what else that started, are runs of their own.
export function groupedSteps(tree: TraceTree) {
	const outcome = outcomeOf(tree)
	const origins = brokenSetOf(tree)
	function isBroken(span: TraceSpan) {
		return HashSet.has(origins, SpanLocator.key(span))
	}
	// The walk puts a parent before its children.
	const reached = Array.reduce(tree.spans, HashSet.empty<string>(), (found, span) =>
		span.traceId === tree.id || Option.exists(span.parent, parent => HashSet.has(found, SpanLocator.key(parent)))
			? HashSet.add(found, SpanLocator.key(span))
			: found
	)
	const run = Array.filter(tree.spans, span => HashSet.has(reached, SpanLocator.key(span)))
	// The answer already names the root and its length; a row would only repeat them.
	const named = Option.filter(outcome.root, root => run.length > 1 && !isBroken(root))
	const spans = Array.filter(run, span => !Option.exists(named, root => SpanLocator.same(root, span)))
	const byKey = Record.fromIterableBy(spans, SpanLocator.key)
	function parentOf(span: TraceSpan) {
		return Option.flatMap(span.parent, parent => Record.get(byKey, SpanLocator.key(parent)))
	}
	const children = Array.groupBy(spans, span =>
		Option.match(parentOf(span), {onNone: Function.constant(''), onSome: SpanLocator.key})
	)
	function below(span: TraceSpan) {
		return children[SpanLocator.key(span)] ?? []
	}
	// A failure and what led to it, which show however short they were.
	const blamed = pipe(
		spans,
		Array.filter(isBroken),
		Array.flatMap(span => [
			span,
			...Array.unfold(span, at => Option.map(parentOf(at), parent => Tuple.make(parent, parent)))
		]),
		Array.map(SpanLocator.key),
		HashSet.fromIterable
	)
	const small = Option.exists(outcome.root, Struct.get('streamed')) ? 0 : Duration.toMillis(outcome.duration) * SMALL
	function withBelow(steps: readonly TraceSpan[]): TraceSpan[] {
		return Array.flatMap(steps, step => [step, ...withBelow(below(step))])
	}
	// Whether these are too short to be told, with all they set off, and nothing broke in them.
	function areSmall(steps: readonly TraceSpan[]) {
		return (
			Duration.toMillis(coveredBy(withBelow(steps))) < small &&
			!Array.some(steps, step => HashSet.has(blamed, SpanLocator.key(step)))
		)
	}
	function chainFrom(span: TraceSpan): Chain {
		const longest = Array.sort(below(span), Order.flip(lengthOrder))
		const rest = Array.drop(longest, 1)
		return pipe(
			Array.head(longest),
			Option.filter(
				child =>
					child.service === span.service &&
					child.runtime === span.runtime &&
					child.streamed === span.streamed &&
					Duration.isGreaterThanOrEqualTo(child.duration, Duration.times(span.duration, FILLED)) &&
					!isBroken(span) &&
					(Array.isArrayEmpty(rest) || areSmall(rest))
			),
			Option.match({onNone: () => [span], onSome: child => [span, ...chainFrom(child)]})
		)
	}
	function stepOf(chains: Array.NonEmptyReadonlyArray<Chain>, under: Option.Option<string>) {
		const calls = Array.map(chains, Array.headNonEmpty)
		const members = Array.flatten(chains)
		const slowest = Array.max(chains, Order.mapInput(lengthOrder, Array.headNonEmpty<TraceSpan>))
		const broken = pipe(
			members,
			Array.findFirst(span => Option.exists(tree.failure, locator => SpanLocator.same(span, locator))),
			Option.orElse(() => Array.findFirst(members, isBroken))
		)
		const ms = coveredBy(calls)
		return {
			broken,
			calls: calls.length,
			first: Array.min(calls, offsetOrder),
			ms,
			name: pipe(
				chains[0],
				Array.map(span => diagnosticText(span.name)),
				Array.join(' > ')
			),
			slowestMs: slowest[0].duration,
			// The one to open: where it broke, else the slowest call's last step.
			span: Option.getOrElse(broken, () => Array.lastNonEmpty(slowest)),
			spans: members.length,
			together:
				Duration.toMillis(ms) < Number.sumAll(Array.map(calls, span => Duration.toMillis(span.duration))) * FILLED,
			under
		}
	}
	function stepsUnder(siblings: readonly TraceSpan[], under: Option.Option<string>): ReturnType<typeof stepOf>[] {
		return pipe(
			siblings,
			Array.map(chainFrom),
			// Equal steps: the same names in the same place, which ended alike.
			Array.groupBy(chain =>
				pipe(
					chain,
					Array.flatMap(span => [
						span.name,
						span.status,
						isBroken(span) ? Option.getOrElse(failureMessage(span), Function.constant('')) : ''
					]),
					Array.prependAll([chain[0].service, chain[0].runtime, `${chain[0].streamed}`]),
					Array.join('\n')
				)
			),
			Record.values,
			Array.filter(chains => !areSmall(Array.map(chains, Array.headNonEmpty))),
			Array.flatMap(chains => [
				stepOf(chains, under),
				...stepsUnder(
					Array.flatMap(chains, chain => below(Array.lastNonEmpty(chain))),
					Option.some(diagnosticText(Array.lastNonEmpty(chains[0]).name))
				)
			])
		)
	}
	const steps = stepsUnder(children[''] ?? [], Option.none())
	const failures = pipe(
		steps,
		Array.filter(step => Option.isSome(step.broken)),
		Array.sortWith(step => step.span.status === 'denied', Order.Boolean),
		Array.sortWith(
			step => Option.exists(tree.failure, locator => SpanLocator.same(step.span, locator)),
			Order.flip(Order.Boolean)
		)
	)
	const passed = pipe(
		steps,
		Array.filter(step => Option.isNone(step.broken)),
		Array.sortWith(Struct.get('ms'), Order.flip(Duration.Order)),
		Array.sortWith(step => step.first.streamed, Order.Boolean)
	)
	const rows = pipe(
		[...Array.take(failures, FAILED_ROWS), ...passed, ...Array.drop(failures, FAILED_ROWS)],
		Array.take(ROWS),
		Array.sortWith(step => step.first.depth, Order.Number),
		Array.sortWith(Struct.get('first'), offsetOrder)
	)
	return {
		// When its first step started, on the clock the runs joined to it share.
		from: Array.reduce(
			run,
			Option.match(outcome.root, {onNone: () => Duration.zero, onSome: Struct.get('offsetMs')}),
			(from, span) => Duration.min(from, span.offsetMs)
		),
		omitted: spans.length + tree.omitted - Number.sumAll(Array.map(rows, Struct.get('spans'))),
		outcome,
		rows,
		spans: run.length + tree.omitted,
		startedBy: pipe(
			outcome.root,
			Option.flatMap(Struct.get('parent')),
			Option.flatMap(parent => Array.findFirst(tree.spans, span => SpanLocator.same(span, parent)))
		)
	}
}
