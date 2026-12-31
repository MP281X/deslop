import {
	Array,
	DateTime,
	Duration,
	Filter,
	HashSet,
	MutableRef,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {CHANGES_PATH, IDENTIFY_PATH} from '@deslop/runtime/shared/auth'
import {MCP_PATH, RUNTIME_PATH} from '@deslop/runtime/shared/schema'

import type {Origin} from './contract.ts'
import type {spansOf} from './otlp.ts'

import {Span} from '#telemetry/contract.ts'
import type {SpanLink, TraceId} from '#telemetry/contract.ts'
import {routeId} from '#telemetry/incidents.ts'
import type {Watched} from '#telemetry/incidents.ts'

const HANDSHAKES = [`GET ${RUNTIME_PATH}`, `POST ${IDENTIFY_PATH}`, `GET ${CHANGES_PATH}`, `POST ${MCP_PATH}`]

export type Step = {
	readonly links: readonly SpanLink[]
	readonly origin: Origin
	readonly server: boolean
	readonly span: Span
	readonly warned: boolean
}

// Still waiting for an end or a late step.
export type Trace = {readonly id: TraceId; readonly size: number; readonly steps: readonly Step[]}

function byStep(steps: readonly Step[]) {
	return Record.fromIterableBy(steps, step => `${step.origin}:${step.span.spanId}`)
}

function handshake(step: Step) {
	return step.server && Array.contains(HANDSHAKES, step.span.name)
}

function news(step: Step) {
	const status = step.span.attributes['http.response.status_code']
	return (
		step.warned ||
		step.span.status !== 'ok' ||
		(step.server && Predicate.isNumber(status) && status >= 400) ||
		step.span.attributes['changed'] === true
	)
}

function slow(span: Span) {
	return span.attributes['rpc.stream'] !== true && Duration.isGreaterThan(span.duration, Duration.seconds(1))
}

// An HTTP call from another server belongs to the calling trace. An RPC from a screen
// is the root of the server work, independent of how long the screen stays open.
function rootOf(step: Step) {
	return (
		Option.isNone(step.span.parentSpanId) || (step.server && step.span.attributes['rpc.system.name'] === 'effect_rpc')
	)
}

function filtersSuccess(span: Span) {
	return (
		span.attributes['server.round'] === true ||
		span.name === 'Server.start' ||
		span.name === 'HeldOpen.line' ||
		span.service === '@deslop/scope-server' ||
		span.service === 'scope-server'
	)
}

function active(step: Step) {
	return (
		!filtersSuccess(step.span) &&
		(step.span.attributes['server.rpc'] === true ||
			Array.contains(['tools/call', 'prompts/get', 'resources/read'], step.span.attributes['mcp.method.name']))
	)
}

// One without a parent, then the earliest.
const FIRST = Order.mapInput(Order.Tuple([Order.Boolean, DateTime.Order, Order.String]), (step: Step) =>
	Tuple.make(Option.isSome(step.span.parentSpanId), step.span.start, step.span.spanId)
)

// Whether a run counts for a route that failed, told by the step the failures are: its root, or its first known step where that is a stranger's or never came.
function runsWatched(steps: readonly Step[], watched: Watched['routes']) {
	const known = Array.filter(steps, step => step.origin === 'identified')
	const ids = pipe(
		known,
		Array.map(step => step.span.spanId),
		HashSet.fromIterable
	)
	return pipe(
		known,
		Array.filter(step => !Option.exists(step.span.parentSpanId, id => HashSet.has(ids, id))),
		Option.liftPredicate(tops => Array.isReadonlyArrayNonEmpty(tops)),
		Option.map(Array.min(FIRST)),
		Option.exists(step => {
			const until = Record.get(watched, routeId(step.span))
			const ended = DateTime.addDuration(step.span.start, step.span.duration)
			return Option.exists(until, last => DateTime.toEpochMillis(ended) <= last)
		})
	)
}

// Whether a run with nothing to say for itself is kept all the same.
function keepQuiet(root: Step, steps: readonly Step[]) {
	if (!filtersSuccess(root.span) && !handshake(root)) return true
	if (slow(root.span)) return true
	if (root.span.attributes['server.round'] === true) return false
	if (root.span.name === 'Server.start') return Array.some(steps, step => slow(step.span))
	// A stream reports an RPC status when its client leaves.
	return (
		root.span.attributes['rpc.stream'] !== true &&
		Array.some(steps, step => Record.has(step.span.attributes, 'rpc.status_code'))
	)
}

function keep(steps: readonly Step[], watched: Watched['routes']) {
	if (Array.some(steps, step => news(step) || active(step))) return true
	if (runsWatched(steps, watched)) return true
	const root = Option.getOrUndefined(Array.findFirst(steps, rootOf))
	// An agent can send a traceparent without ever exporting the caller.
	if (Predicate.isUndefined(root)) return Array.some(steps, step => handshake(step) && slow(step.span))
	return keepQuiet(root, steps)
}

// Separate budgets keep anonymous exports from evicting identified work. Count payload too:
// one attribute alone could fill an export. Evict least recently updated traces first.
function bounded(recent: readonly Trace[]) {
	const size = MutableRef.make(0)
	return pipe(
		recent,
		Array.takeRight(1024),
		Array.reverse,
		Array.takeWhile(trace => MutableRef.updateAndGet(size, total => total + trace.size) <= 4 * 1024 * 1024),
		Array.reverse
	)
}

// Ended children can arrive before their root, or after it on another exporter. Nothing undecided
// goes to the searchable tables. Remember quiet roots too: a late warning can still rescue them.
export function sample(
	previous: readonly Trace[],
	records: ReturnType<typeof spansOf>,
	origin: Origin,
	known: {
		// Those some of whose server work is kept already.
		readonly stored: HashSet.HashSet<TraceId>
		// The routes that failed, kept when they succeed too, however quiet, until that shows them solved.
		readonly watched: Watched['routes']
	}
) {
	const groups = Array.groupBy(records, record => record.span.traceId)
	const prior = Record.fromIterableBy(previous, Struct.get('id'))

	const current = Array.map(Record.values(groups), group => {
		const id = group[0].span.traceId
		const split = pipe(
			group,
			Array.map(record => ({...record, origin})),
			Array.groupBy(step =>
				step.span.runtime === 'server' || String.endsWith(step.span.service, '-server') ? 'server' : 'client'
			)
		)
		const clients = split.client ?? []
		const steps = Record.values(
			Record.union(byStep(prior[id]?.steps ?? []), byStep(split.server ?? []), (first, last) => ({
				...last,
				// As it was first dated, whatever else it says now.
				span: Span.make({...Struct.pick(last.span, Struct.keys(Span.fields)), start: first.span.start})
			}))
		)
		if (HashSet.has(known.stored, id) || keep(steps, known.watched)) {
			return {saved: [...clients, ...steps], trace: {id, size: 0, steps: []}}
		}
		const held = Array.takeRight(steps, 1000)
		// oxlint-disable-next-line effecttsgo/schema-sync -- Measure the serialized size of decoded OTLP records.
		const size = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))(held).length
		return {saved: clients, trace: {id, size, steps: held}}
	})
	const recent = Array.groupBy(
		[
			...Array.filter(previous, trace => !Record.has(groups, trace.id)),
			...pipe(
				current,
				Array.map(Struct.get('trace')),
				Array.filter(trace => Array.isReadonlyArrayNonEmpty(trace.steps))
			)
		],
		trace => (Array.some(trace.steps, step => step.origin === 'identified') ? 'identified' : 'anonymous')
	)
	return {
		next: [...bounded(recent.identified ?? []), ...bounded(recent.anonymous ?? [])],
		saved: Array.flatMap(current, Struct.get('saved'))
	}
}

// The quiet runs still held that count since more was noted: they may have come before it.
export function rescue(held: readonly Trace[], watched: Watched['routes']) {
	const [wanted, next] = Array.partition(
		held,
		Filter.fromPredicate(trace => runsWatched(trace.steps, watched))
	)
	return {next, saved: Array.flatMap(wanted, Struct.get('steps'))}
}
