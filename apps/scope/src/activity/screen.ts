import type {DateTime} from 'effect'
import {
	Array,
	Duration,
	Function,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Router, Subscription} from 'effect/ui'

import {HEADROOM, bars} from '@deslop/components/board'
import {Scheme, colors, iphonePalettes} from '@deslop/components/tokens'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {observeRead} from '@deslop/runtime/client/shell'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {ScopeReads, ScopeRoute, rangeOf, viewOf} from '#reads'

import {Count, SLOTS} from './contract.ts'
import type {ActivityOverview, Use} from './contract.ts'

import {MetricQuery} from '#metrics/contract.ts'
import {Message, hourFirst, routeDepth, traceReadsOf} from '#operations/screen.ts'
import type {Model} from '#operations/screen.ts'
import {type AppName, type Runtime, SpanLocator, TimelineQuery} from '#telemetry/contract.ts'
import {diagnosticSubscriptions} from '#telemetry/screen.ts'

const NONE = Count.Total.initialValue
const QUIET: OperationUse = {...NONE, p95: Duration.zero}

export type Moment = Use & {readonly apps: Readonly<Record<string, Use>>}

// An operation's runs and failures, and its p95, over a slot or the whole range.
export type OperationUse = Use & {readonly p95: Duration.Duration}

export type Row = {
	readonly app: AppName
	readonly name: string
	readonly runtime: Runtime
	readonly slots: readonly OperationUse[]
}

export type Board = {
	readonly apps: readonly AppName[]
	// The slot number of index 0: slots are whole multiples of the slot length, so a moment keeps its number as the window slides.
	readonly first: number
	readonly moments: readonly Moment[]
	readonly rows: readonly Row[]
	// One slot's length in milliseconds.
	readonly slot: number
}

// The activity's slots as the board's 60, the busiest operations beside them.
export function boardOf(activity: ActivityOverview) {
	function indexed<A extends {readonly at: number}>(slots: readonly A[]) {
		const byTime = Record.fromIterableBy(slots, slot => String.String(slot.at))
		return Array.makeBy(SLOTS, index => Record.get(byTime, String.String(activity.first + index)))
	}
	const byApp = Array.map(activity.apps, app => ({name: app.name, slots: indexed(app.slots)}))
	const moments = Array.makeBy(SLOTS, index => {
		const apps = Record.fromIterableWith(byApp, app => [
			app.name,
			Option.getOrElse(Option.flatten(Option.fromUndefinedOr(app.slots[index])), Function.constant(NONE))
		])
		return {...Count.Total.combineAll(Record.values(apps)), apps} satisfies Moment
	})
	return {
		apps: pipe(activity.apps, Array.map(Struct.get('name')), Array.sort(Order.String)),
		first: activity.first,
		moments,
		rows: Array.map(activity.operations, operation => ({
			app: operation.app,
			name: operation.name,
			runtime: operation.runtime,
			slots: Array.map(indexed(operation.slots), slot =>
				Option.match(slot, {
					onNone: () => QUIET,
					onSome: found => ({failures: found.failures, p95: found.p95Ms, runs: found.runs})
				})
			)
		})),
		slot: activity.slot
	} satisfies Board
}

// Which colours an app's bars take: both schemes at once on the web, where the page picks one, or the native scheme's own.
export type Variant = typeof Variant.Type
export const Variant = Schema.Literals(['web', ...Scheme.literals])

function barsOf(board: Board, variant: Variant) {
	const palette = variant === 'web' ? colors : iphonePalettes[variant]
	const runsPeak = pipe(board.moments, Array.map(Struct.get('runs')), Array.reduce(0, Number.max))
	const failuresPeak = pipe(board.moments, Array.map(Struct.get('failures')), Array.reduce(0, Number.max))
	return {
		rows: Array.map(board.rows, row => {
			const runs = pipe(row.slots, Array.map(Struct.get('runs')), Array.reduce(0, Number.max))
			const failures = pipe(row.slots, Array.map(Struct.get('failures')), Array.reduce(0, Number.max))

			return {
				down: Array.flatMap(row.slots, (slot, at) =>
					bars(at, [{color: palette.error, value: slot.failures}], Number.max(1, failures))
				),
				// Each slot's runs as one bar: the failed ones at its foot in red, the passed ones over them in green.
				stacked: Array.flatMap(row.slots, (slot, at) =>
					bars(
						at,
						[
							{color: palette.error, value: slot.failures},
							{color: palette.healthy, value: slot.runs - slot.failures}
						],
						Number.max(1, runs)
					)
				),
				up: Array.flatMap(row.slots, (slot, at) =>
					bars(at, [{color: palette.healthy, value: slot.runs - slot.failures}], Number.max(1, runs))
				)
			}
		}),
		total: {
			down: Array.flatMap(board.moments, (moment, at) =>
				bars(at, [{color: palette.error, value: moment.failures}], Number.max(1, failuresPeak * HEADROOM))
			),
			up: Array.flatMap(board.moments, (moment, at) =>
				bars(at, [{color: palette.healthy, value: moment.runs - moment.failures}], Number.max(1, runsPeak * HEADROOM))
			)
		}
	}
}

type Drawn = {readonly board: Board; readonly drawings: Partial<Record<Variant, ReturnType<typeof barsOf>>>}
const drawn = new WeakMap<ActivityOverview, Drawn>()

// The board and bars of an activity read in one variant, drawn again only when a new read needs them.
export function boardOfActivity(activity: ActivityOverview, variant: Variant) {
	const saved: Drawn = drawn.get(activity) ?? {board: boardOf(activity), drawings: {}}
	const held = saved.drawings[variant]
	if (Predicate.isNotUndefined(held)) return {bars: held, board: saved.board}
	const drawing = barsOf(saved.board, variant)
	drawn.set(activity, {board: saved.board, drawings: {...saved.drawings, [variant]: drawing}})
	return {bars: drawing, board: saved.board}
}

// What the screen has read once the route changes: a new range drops the overview of the old one, and the board stays with its figures unread until the new range answers.
export function readsOnRoute(model: Model, route: ScopeRoute) {
	if (rangeOf(model.route.search) === rangeOf(route.search)) return {overview: model.overview}
	return {metrics: AsyncResult.initial(), overview: AsyncResult.initial()}
}

// What the model keeps of an activity read: the board held stays, with its figures unread, while the range just chosen is on its way, and under a failure that is not a refusal.
export function activityRead(model: Model, message: {readonly range: TimeFrame; readonly result: Model['activity']}) {
	const held = AsyncResult.value(model.activity)
	const plain = {activity: message.result, activityRange: message.range}
	if (Option.isNone(held) || Option.isSome(AsyncResult.value(message.result))) return plain
	if (AsyncResult.isInitial(message.result)) return {}
	if (!AsyncResult.isFailure(message.result) || isDeniedCause(message.result.cause)) return plain
	const previous = Option.map(held, AsyncResult.success)
	return {activity: AsyncResult.failureWithPrevious(message.result.cause, {previous})}
}

// What the screen reads: the account, the overview and the home's activity of the range, the metrics while shown, the picked trace and its diagnostics, and the route.
export function subscriptionsOf(model: Model, now: DateTime.Utc, platform: {readonly web: boolean}) {
	const traced = traceReadsOf(model)
	const trace = Option.getOrUndefined(
		Option.map(traced.id, id => TimelineQuery.make({id, span: traced.selected.pickedSpan}))
	)
	const watching = Predicate.isNotUndefined(routeDepth(model.route))
	const first = hourFirst(model, now)
	return [
		// The hour and the incidents stay beside every page the list stands beside.
		watching &&
			Subscription.make('Scope/Hour', Option.getOrElse(first, Function.constant(0)), minute => {
				const asked = Option.filter(Option.some(minute), () => Option.isSome(first))
				return observeRead(
					ScopeReads.useSync(reads => reads.hour(asked)),
					result => Message.Hour({first: asked, result})
				)
			}),
		watching &&
			Subscription.make(
				'Scope/Incidents',
				observeRead(
					ScopeReads.useSync(reads => reads.incidents),
					result => Message.Incidents({result})
				)
			),
		Subscription.make(
			'Scope/Account',
			Stream.unwrap(
				ScopeReads.useSync(reads =>
					observeRead(reads.account, result => Message.Account({result, savedSignOut: reads.savedSignOut()}))
				)
			)
		),
		// The web’s span rows subscribe independently while expanded.
		...diagnosticSubscriptions(
			platform.web ? {span: Option.none(), trace: traced.diagnostics.trace} : traced.diagnostics,
			Message.Diagnostic
		),
		watching &&
			Subscription.make('Scope/Overview', rangeOf(model.route.search), range =>
				observeRead(
					ScopeReads.useSync(reads => reads.overview(range)),
					result => Message.Overview({range, result})
				)
			),
		watching &&
			Subscription.make('Scope/Activity', rangeOf(model.route.search), range =>
				observeRead(
					ScopeReads.useSync(reads => reads.activity(range)),
					result => Message.Activity({range, result})
				)
			),
		// The metrics are watched only while their view shows them, so a launch on the operations starts no metric work.
		watching &&
			viewOf(model.route.search) === 'metrics' &&
			Subscription.make('Scope/Metrics', rangeOf(model.route.search), range =>
				observeRead(
					ScopeReads.useSync(reads => reads.metrics(range)),
					result => Message.Metrics({range, result})
				)
			),
		...Option.toArray(
			Option.map(Option.all({app: model.route.search.source, name: model.route.search.metric}), query => {
				const range = rangeOf(model.route.search)
				return Subscription.make('Scope/Metric', [range, query.app, query.name], () =>
					observeRead(
						ScopeReads.useSync(reads => reads.metric(MetricQuery.make({app: query.app, name: query.name, range}))),
						result => Message.MetricRead({app: query.app, name: query.name, range, result})
					)
				)
			})
		),
		Predicate.isNotUndefined(trace) &&
			Subscription.make('Scope/Trace', [trace.id, ...Option.toArray(Option.map(trace.span, SpanLocator.key))], () =>
				observeRead(
					ScopeReads.useSync(reads => reads.trace(trace)),
					result => Message.TraceRead({query: trace, result})
				)
			),
		Router.subscription(ScopeRoute, model.route, route => Message.Route({route}))
	]
}
