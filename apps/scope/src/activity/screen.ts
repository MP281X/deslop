import {Array, Function, Number, Option, Order, Predicate, Record, Schema, Stream, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Router, Subscription} from 'effect/ui'

import {HEADROOM, bars} from '@deslop/components/board'
import {systemColor} from '@deslop/components/system-colors'
import {Scheme, colors, iphonePalettes} from '@deslop/components/tokens'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {observeRead} from '@deslop/runtime/client/shell'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {ScopeReads, ScopeRoute, rangeOf, viewOf} from '#reads'

import {Count, SLOTS} from './contract.ts'
import type {ActivityOverview, Use} from './contract.ts'

import {MetricQuery} from '#metrics/contract.ts'
import {Message, routeDepth, traceReadsOf} from '#operations/screen.ts'
import type {Model} from '#operations/screen.ts'
import type {AppName, Runtime} from '#telemetry/contract.ts'
import {diagnosticSubscriptions} from '#telemetry/screen.ts'

// The place of each app's colour in the system palette.
const APP_COLORS: Readonly<Record<string, number>> = {
	auth: 6,
	deploy: 0,
	gateway: 1,
	opm: 10,
	portfolio: 5,
	scope: 2,
	stash: 3,
	trips: 8
}
// The system colours no app above has, for any other app in the order of its name.
const SPARE = [7, 4, 11, 9]
const NONE = Count.Total.initialValue

// An app's system colour, for bars, marks and text; any other app takes a spare one in the order of its name.
export function appColor(scheme: Scheme, name: string, apps: readonly string[]) {
	const index = pipe(
		APP_COLORS,
		Record.get(name),
		Option.getOrElse(() =>
			pipe(
				Array.filter(apps, app => !Record.has(APP_COLORS, app)),
				Array.sort(Order.String),
				Array.findFirstIndex(app => app === name),
				Option.getOrElse(Function.constant(0)),
				spare => SPARE[spare % SPARE.length] ?? 7
			)
		)
	)
	return systemColor(scheme, index)
}

// The unit under a count of runs, one run or several.
export function runsUnit(runs: number) {
	return runs === 1 ? 'run' : 'runs'
}

export type Moment = Use & {readonly apps: Readonly<Record<string, Use>>}

export type Row = {
	readonly app: AppName
	readonly name: string
	readonly runtime: Runtime
	readonly slots: readonly Use[]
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
				Option.match(slot, {onNone: () => NONE, onSome: found => ({failures: found.failures, runs: found.runs})})
			)
		})),
		slot: activity.slot
	} satisfies Board
}

// The index of a slot number; a slot that has left the window has none.
export function indexOf(board: Board, slot: number) {
	return Option.liftPredicate(slot - board.first, index => index >= 0 && index < SLOTS)
}

// Which colours an app's bars take: both schemes at once on the web, where the page picks one, or the native scheme's own.
export type Variant = typeof Variant.Type
export const Variant = Schema.Literals(['web', ...Scheme.literals])

// On the web stack the apps; on iPhone draw each total in one bar in the app’s tint.
function barsOf(board: Board, variant: Variant) {
	function webColor(app: string) {
		return `light-dark(${appColor('light', app, board.apps)}, ${appColor('dark', app, board.apps)})`
	}
	const runsPeak = pipe(board.moments, Array.map(Struct.get('runs')), Array.reduce(0, Number.max))
	const failuresPeak = pipe(board.moments, Array.map(Struct.get('failures')), Array.reduce(0, Number.max))
	const palette = variant === 'web' ? undefined : iphonePalettes[variant]
	function parts(moment: Moment, read: (use: Use) => number, tint: Option.Option<string>) {
		return Option.match(tint, {
			onNone: () => Array.map(board.apps, app => ({color: webColor(app), value: read(moment.apps[app] ?? NONE)})),
			onSome: color => [{color, value: read(moment)}]
		})
	}
	return {
		rows: Array.map(board.rows, row => {
			const runs = pipe(row.slots, Array.map(Struct.get('runs')), Array.reduce(0, Number.max))
			const failures = pipe(row.slots, Array.map(Struct.get('failures')), Array.reduce(0, Number.max))
			const color = palette?.ink2 ?? webColor(row.app)
			return {
				down: Array.flatMap(row.slots, (slot, at) =>
					bars(at, [{color: palette?.error ?? color, value: slot.failures}], Number.max(1, failures))
				),
				// Each slot's runs as one bar, its failed runs at the foot in the error colour and the rest neutral.
				stacked: Array.flatMap(row.slots, (slot, at) =>
					bars(
						at,
						[
							{color: palette?.error ?? colors.error, value: slot.failures},
							{color: palette?.ink2 ?? colors.ink3, value: slot.runs - slot.failures}
						],
						Number.max(1, runs)
					)
				),
				up: Array.flatMap(row.slots, (slot, at) => bars(at, [{color, value: slot.runs}], Number.max(1, runs)))
			}
		}),
		total: {
			down: Array.flatMap(board.moments, (moment, at) =>
				bars(
					at,
					parts(moment, use => use.failures, Option.fromUndefinedOr(palette?.error)),
					Number.max(1, failuresPeak * HEADROOM)
				)
			),
			up: Array.flatMap(board.moments, (moment, at) =>
				bars(
					at,
					parts(moment, use => use.runs, Option.fromUndefinedOr(palette?.ink2)),
					Number.max(1, runsPeak * HEADROOM)
				)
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
export function subscriptionsOf(model: Model) {
	const traced = traceReadsOf(model)
	const trace = Option.getOrUndefined(traced.id)
	const watching = Predicate.isNotUndefined(routeDepth(model.route))
	return [
		Subscription.make(
			'Scope/Account',
			Stream.unwrap(
				ScopeReads.useSync(reads =>
					observeRead(reads.account, result => Message.Account({result, savedSignOut: reads.savedSignOut()}))
				)
			)
		),
		...diagnosticSubscriptions(traced.diagnostics, Message.Diagnostic),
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
			Subscription.make('Scope/Trace', trace, id =>
				observeRead(
					ScopeReads.useSync(reads => reads.trace(id)),
					result => Message.TraceRead({id, result})
				)
			),
		Router.subscription(ScopeRoute, model.route, route => Message.Route({route}))
	]
}
