import {Array, DateTime, Duration, Function, HashSet, Number, Option, Order, Record, Struct, Tuple, pipe} from 'effect'

import {durationOf} from '@deslop/components/format'

import {SpanLocator} from '#telemetry/contract.ts'
import type {TraceSpan, TraceTree} from '#telemetry/contract.ts'
import {brokenSpans, causeOf, diagnosticText, failureMessage, lengthOf, workOf} from '#telemetry/shared.ts'

// One answer carries every key failure and where the time went, without extra calls or tokens.
const ROWS = 12
const FAILED_ROWS = 8
// A step one child fills this far says nothing that child doesn't, and calls whose time overlaps less than the rest ran one after another.
const FILLED = 0.9
// Steps under this much of the run explain nothing of its length.
const SMALL = 0.01

const offsetOrder = Order.mapInput(Duration.Order, (span: TraceSpan) => span.offsetMs)
const lengthOrder = Order.mapInput(Duration.Order, (span: TraceSpan) => span.durationMs)

// A step and the child that fills it, down to the last: what they waited for is the last one's.
type Chain = Array.NonEmptyReadonlyArray<TraceSpan>

// How long at least one of these ran.
function coveredBy(spans: readonly TraceSpan[]) {
	return pipe(
		spans,
		Array.sort(offsetOrder),
		Array.reduce({end: Duration.zero, ms: Duration.zero}, (sum, span) => {
			const end = Duration.max(sum.end, Duration.sum(span.offsetMs, span.durationMs))
			return {end, ms: Duration.sum(sum.ms, Duration.subtract(end, Duration.max(sum.end, span.offsetMs)))}
		}),
		Struct.get('ms')
	)
}

// What the run a trace is read for came to: when it started, how long it took, and why it failed in the words its route's row uses. A trace can be drawn with others joined to it by links, so only its own spans count, as they do for the row.
export function outcomeOf(trace: TraceTree) {
	const own = Array.filter(trace.spans, span => span.traceId === trace.id)
	function ownAt(locator: Option.Option<SpanLocator>) {
		return Option.flatMap(locator, found => Array.findFirst(own, span => SpanLocator.same(span, found)))
	}
	const root = Option.orElse(ownAt(trace.root), () => Array.head(own))
	const from = Option.match(root, {onNone: () => Duration.zero, onSome: Struct.get('offsetMs')})
	const ended = Option.match(root, {
		onNone: () => Duration.zero,
		onSome: span => Duration.sum(span.offsetMs, span.durationMs)
	})
	// What was under way when the run itself ended, as its row counts it.
	const duration = lengthOf(
		Array.filter(workOf(own), span => Duration.isLessThanOrEqualTo(span.offsetMs, ended)),
		from
	)
	const failed = ownAt(trace.failure)
	return {
		duration,
		failed,
		line: Option.match(failed, {
			onNone: () => `Passed in ${durationOf(duration)}`,
			onSome: span => causeOf({error: failureMessage(span), span: span.name})
		}),
		root,
		start: DateTime.addDuration(trace.start, from)
	}
}

// Where a run broke: each failure at its origin, and the one the run itself is blamed on.
export function brokenSetOf(tree: TraceTree) {
	const origins = brokenSpans(tree.spans)
	return Option.match(tree.failure, {
		onNone: () => origins,
		onSome: locator => HashSet.add(origins, SpanLocator.key(locator))
	})
}

// The steps that explain a run, equal ones as one row, in the order they started: where it broke, then where the time went. What started the run, and what else that started, are runs of their own.
export function groupedSteps(tree: TraceTree) {
	const outcome = outcomeOf(tree)
	const broken = brokenSetOf(tree)
	function isBroken(span: TraceSpan) {
		return HashSet.has(broken, SpanLocator.key(span))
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
					Duration.isGreaterThanOrEqualTo(child.durationMs, Duration.times(span.durationMs, FILLED)) &&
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
		const failed = pipe(
			members,
			Array.findFirst(span => Option.exists(tree.failure, locator => SpanLocator.same(span, locator))),
			Option.orElse(() => Array.findFirst(members, isBroken))
		)
		const ms = coveredBy(calls)
		return {
			calls: calls.length,
			failed,
			first: Array.min(calls, offsetOrder),
			ms,
			name: pipe(
				chains[0],
				Array.map(span => diagnosticText(span.name)),
				Array.join(' > ')
			),
			slowestMs: slowest[0].durationMs,
			// The one to open: where it broke, else the slowest call's last step.
			span: Option.getOrElse(failed, () => Array.lastNonEmpty(slowest)),
			spans: members.length,
			together:
				Duration.toMillis(ms) < Number.sumAll(Array.map(calls, span => Duration.toMillis(span.durationMs))) * FILLED,
			under
		}
	}
	function stepsUnder(siblings: readonly TraceSpan[], under: Option.Option<string>): ReturnType<typeof stepOf>[] {
		return pipe(
			siblings,
			Array.map(chainFrom),
			// Equal steps: the same names in the same place, which failed alike or not at all.
			Array.groupBy(chain =>
				pipe(
					chain,
					Array.flatMap(span => [
						span.name,
						isBroken(span) ? Option.getOrElse(failureMessage(span), Function.constant('failed')) : ''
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
		Array.filter(step => Option.isSome(step.failed)),
		Array.sortWith(
			step => Option.exists(tree.failure, locator => SpanLocator.same(step.span, locator)),
			Order.flip(Order.Boolean)
		)
	)
	const passed = pipe(
		steps,
		Array.filter(step => Option.isNone(step.failed)),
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
		root: outcome.root,
		rows,
		spans: run.length + tree.omitted,
		startedBy: pipe(
			outcome.root,
			Option.flatMap(Struct.get('parent')),
			Option.flatMap(parent => Array.findFirst(tree.spans, span => SpanLocator.same(span, parent)))
		)
	}
}
