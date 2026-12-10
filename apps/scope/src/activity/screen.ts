import {Array, Duration, Function, Number, Option, Order, Record, Schema, Stream, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Router, Subscription} from 'effect/ui'

import {HEADROOM, bars} from '@deslop/components/board'
import {Scheme} from '@deslop/components/styles'
import {systemColor, systemTextColor} from '@deslop/components/system-colors'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {observeRead} from '@deslop/runtime/client/shell'
import {compactCountFormat, durationOf} from '@deslop/runtime/shared/format'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {ScopeReads, ScopeRoute, rangeOf} from '#reads'
import type {Search} from '#reads'

import {SLOTS} from './contract.ts'
import type {Activity} from './contract.ts'

import {Message, diagnosticsFor, directorySource, pickedTraceOf, routeDepth} from '#operations/screen.ts'
import type {Model} from '#operations/screen.ts'
import type {AppName, Runtime} from '#telemetry/contract.ts'
import {diagnosticSubscriptions} from '#telemetry/screen.ts'

// The system colour each app takes, as its dark one and the place of its light one in the palette.
const APP_COLORS: Readonly<Record<string, {readonly dark: string; readonly index: number}>> = {
	auth: {dark: '#5e5ce6', index: 6},
	deploy: {dark: '#0a84ff', index: 0},
	gateway: {dark: '#ff375f', index: 1},
	opm: {dark: '#ffd60a', index: 10},
	portfolio: {dark: '#66d4cf', index: 5},
	scope: {dark: '#ff9f0a', index: 2},
	stash: {dark: '#bf5af2', index: 3},
	trips: {dark: '#64d2ff', index: 8}
}
// The system colours no app above has, for any other app in the order of its name.
const SPARE = [7, 4, 11, 9]
const NONE = {failures: 0, runs: 0}

// The place of an app's colour in the palette of the scheme, and its dark colour.
function paletteOf(name: string, apps: readonly string[]) {
	return pipe(
		APP_COLORS,
		Record.get(name),
		Option.match({
			onNone: () => ({
				dark: undefined,
				index: pipe(
					Array.filter(apps, app => !Record.has(APP_COLORS, app)),
					Array.sort(Order.String),
					Array.findFirstIndex(app => app === name),
					Option.getOrElse(Function.constant(0)),
					spare => SPARE[spare % SPARE.length] ?? 7
				)
			}),
			onSome: own => ({dark: own.dark, index: own.index})
		})
	)
}

// An app's system colour, for bars and marks.
export function appColor(scheme: Scheme, name: string, apps: readonly string[]) {
	const palette = paletteOf(name, apps)
	if (scheme === 'dark' && palette.dark !== undefined) return palette.dark
	return systemColor(scheme, palette.index)
}

// An app's colour for text, its accessible variant of the system colour.
export function appTextColor(scheme: Scheme, name: string, apps: readonly string[]) {
	const palette = paletteOf(name, apps)
	if (scheme === 'dark' && palette.dark !== undefined && palette.dark !== systemColor('dark', palette.index)) {
		return palette.dark
	}
	return systemTextColor(scheme, palette.index)
}

// The unit under a count of runs, one run or several.
export function runsUnit(runs: number) {
	return runs === 1 ? 'run' : 'runs'
}

// How many runs and how many of them failed.
export type Use = {readonly failures: number; readonly runs: number}

export type Moment = Use & {readonly apps: Readonly<Record<string, Use>>}

export type Row = {
	readonly app: AppName
	readonly name: string
	readonly runtime: Runtime
	readonly slots: readonly (Use & {readonly p50: Duration.Duration})[]
}

export type Board = {
	readonly apps: readonly AppName[]
	// The slot number of index 0: slots are whole multiples of the slot length, so a moment keeps its number as the window slides.
	readonly first: number
	readonly moments: readonly Moment[]
	// The index of the busiest moment.
	readonly peak: number
	readonly rows: readonly Row[]
	// One slot's length in milliseconds.
	readonly slot: number
}

// The activity's slots as the board's 60, the busiest operations beside them.
export function boardOf(activity: Activity) {
	function indexed<A extends {readonly at: number}>(slots: readonly A[]) {
		return Array.makeBy(SLOTS, index => Array.findFirst(slots, slot => slot.at - activity.first === index))
	}
	const byApp = Array.map(activity.apps, app => ({name: app.name, slots: indexed(app.slots)}))
	const moments = Array.makeBy(SLOTS, index => {
		const apps = Record.fromIterableWith(byApp, app => [
			app.name,
			Option.getOrElse(Option.flatten(Option.fromUndefinedOr(app.slots[index])), Function.constant(NONE))
		])
		return {
			apps,
			failures: Number.sumAll(Array.map(Record.values(apps), use => use.failures)),
			runs: Number.sumAll(Array.map(Record.values(apps), use => use.runs))
		} satisfies Moment
	})
	return {
		apps: pipe(
			activity.apps,
			Array.map(app => app.name),
			Array.sort(Order.String)
		),
		first: activity.first,
		moments,
		peak: pipe(
			moments,
			Array.map((moment, index) => ({index, runs: moment.runs})),
			Array.reduce({index: SLOTS - 1, runs: 0}, (best, next) => (next.runs > best.runs ? next : best)),
			point => point.index
		),
		rows: Array.map(activity.operations, operation => ({
			app: operation.app,
			name: operation.name,
			runtime: operation.runtime,
			slots: Array.map(indexed(operation.slots), slot =>
				Option.match(slot, {
					onNone: () => ({...NONE, p50: Duration.zero}),
					onSome: found => ({failures: found.failures, p50: found.p50Ms, runs: found.runs})
				})
			)
		})),
		slot: activity.slot
	} satisfies Board
}

// The index of a slot number; a slot that has left the window has none.
export function indexOf(board: Board, slot: number) {
	return Option.liftPredicate(slot - board.first, index => index >= 0 && index < SLOTS)
}

// The ones that failed first, then the ones with most runs.
const busiest = pipe(
	Order.flip(Order.Number),
	Order.mapInput((use: Use) => use.failures),
	Order.combine(Order.mapInput(Order.flip(Order.Number), (use: Use) => use.runs))
)

// What the operations did at the index, busiest first.
export function rowsAt(board: Board, index: number) {
	return pipe(
		board.rows,
		Array.map((row, at) => ({...row, ...(row.slots[index] ?? {...NONE, p50: Duration.zero}), at})),
		Array.sort(busiest)
	)
}

// The busiest operations of each app under that app's figures at the index; the apps stay in the order of the whole range's failures and runs, so scrubbing moves figures and never the groups.
export function groupsAt(board: Board, index: number) {
	const rows = Array.groupBy(rowsAt(board, index), row => row.app)
	return pipe(
		board.rows,
		Array.groupBy(row => row.app),
		Record.map(own => ({
			failures: Number.sumAll(Array.flatMap(own, row => Array.map(row.slots, slot => slot.failures))),
			runs: Number.sumAll(Array.flatMap(own, row => Array.map(row.slots, slot => slot.runs)))
		})),
		Record.toEntries,
		Array.sortWith(entry => entry[1], busiest),
		Array.map(entry => ({app: entry[0], rows: rows[entry[0]] ?? [], ...(board.moments[index]?.apps[entry[0]] ?? NONE)}))
	)
}

export function latencyLabel(row: {readonly p50: Duration.Duration; readonly runs: number}) {
	if (row.runs <= 0) return '—'
	return durationOf(row.p50)
}

// The bars of the whole chart, runs up and failures down with each app in its colour, and of each busy operation's, every chart on its own scale.
export function barsOf(board: Board, colorOf: (app: string) => string) {
	const runsPeak = pipe(
		board.moments,
		Array.map(moment => moment.runs),
		Array.reduce(0, Number.max)
	)
	const failuresPeak = pipe(
		board.moments,
		Array.map(moment => moment.failures),
		Array.reduce(0, Number.max)
	)
	function parts(moment: Moment, read: (use: Use) => number) {
		return Array.map(board.apps, app => ({color: colorOf(app), value: read(moment.apps[app] ?? NONE)}))
	}
	return {
		failuresPeak,
		failuresScale: Number.max(1, failuresPeak * HEADROOM),
		rows: Array.map(board.rows, row => {
			const runs = pipe(
				row.slots,
				Array.map(slot => slot.runs),
				Array.reduce(0, Number.max)
			)
			const failures = pipe(
				row.slots,
				Array.map(slot => slot.failures),
				Array.reduce(0, Number.max)
			)
			const color = colorOf(row.app)
			return {
				down: Array.flatMap(row.slots, (slot, at) =>
					bars(at, [{color, value: slot.failures}], Number.max(1, failures), slot.failures / Number.max(1, failures))
				),
				up: Array.flatMap(row.slots, (slot, at) =>
					bars(at, [{color, value: slot.runs}], Number.max(1, runs), slot.runs / Number.max(1, runs))
				)
			}
		}),
		runsPeak,
		runsScale: Number.max(1, runsPeak * HEADROOM),
		total: {
			down: Array.flatMap(board.moments, (moment, at) =>
				bars(
					at,
					parts(moment, use => use.failures),
					Number.max(1, failuresPeak * HEADROOM),
					moment.failures / Number.max(1, failuresPeak)
				)
			),
			up: Array.flatMap(board.moments, (moment, at) =>
				bars(
					at,
					parts(moment, use => use.runs),
					Number.max(1, runsPeak * HEADROOM),
					moment.runs / Number.max(1, runsPeak)
				)
			)
		}
	}
}

// Which colours an app's bars take: both schemes at once on the web, where the page picks one, or the native scheme's own.
export type Variant = typeof Variant.Type
const Variant = Schema.Literals(['web', ...Scheme.literals])

type Drawn = {readonly board: Board; readonly drawings: Partial<Record<Variant, ReturnType<typeof barsOf>>>}
const drawn = new WeakMap<Activity, Drawn>()

// The board and bars of an activity read in one variant, drawn again only when a new read needs them.
export function boardOfActivity(activity: Activity, variant: Variant) {
	const saved: Drawn = drawn.get(activity) ?? {board: boardOf(activity), drawings: {}}
	const drawing =
		saved.drawings[variant] ??
		barsOf(saved.board, app =>
			variant === 'web'
				? `light-dark(${appColor('light', app, saved.board.apps)}, ${appColor('dark', app, saved.board.apps)})`
				: appColor(variant, app, saved.board.apps)
		)
	drawn.set(activity, {board: saved.board, drawings: {...saved.drawings, [variant]: drawing}})
	return {bars: drawing, board: saved.board}
}

// What the figures beside the chart read at a moment, for each name the header or the rail gives them.
export function figuresAt(board: Board, index: number) {
	const moment = board.moments[index] ?? {apps: {}, ...NONE}
	const ring = moment.runs <= 0 ? 0 : Number.clamp(moment.failures / moment.runs, {maximum: 1, minimum: 0})
	const percent = ring * 100
	return {
		failed: compactCountFormat.format(moment.failures),
		rate: pipe(
			[
				{hit: moment.runs <= 0, label: '—'},
				{hit: percent === 0, label: '0%'},
				{hit: percent < 1, label: '<1%'}
			],
			Array.findFirst(found => found.hit),
			Option.match({onNone: () => `${Number.round(percent, 0)}%`, onSome: found => found.label})
		),
		ring,
		runs: compactCountFormat.format(moment.runs)
	}
}

// The URL of the home, which shows what the apps did: no app, operation or trace chosen.
export function homeSearch(search: Search) {
	return {
		all: Option.none(),
		metric: Option.none(),
		operation: Option.none(),
		pane: Option.none(),
		range: search.range,
		side: Option.none(),
		source: Option.none(),
		span: Option.none(),
		trace: Option.none()
	} satisfies Search
}

// The URL of the full list of operations, quiet ones included, which the home's icon opens: of every app, or of the one the URL names.
export function listSearch(search: Search): Search {
	const source = directorySource(search)
	return {
		...homeSearch(search),
		all: Option.isNone(source) ? Option.some('1' as const) : Option.none(),
		pane: Option.some('Operations' as const),
		source
	}
}

// What the screen has read once the route changes: a new range drops the overview of the old one, and the board stays with its figures unread until the new range answers.
export function readsOnRoute(model: Model, route: ScopeRoute) {
	if (rangeOf(model.route.search) === rangeOf(route.search)) return {overview: model.overview}
	return {overview: AsyncResult.initial()}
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

// What the screen reads: the account, the overview and the home's activity of the range, the picked trace and its diagnostics, and the route.
export function subscriptionsOf(model: Model) {
	const trace = Option.getOrUndefined(pickedTraceOf(model))
	return [
		Subscription.make(
			'Scope/Account',
			Stream.unwrap(
				ScopeReads.useSync(reads =>
					observeRead(reads.account, result => Message.Account({result, savedSignOut: reads.savedSignOut()}))
				)
			)
		),
		...diagnosticSubscriptions(diagnosticsFor(model), Message.Diagnostic),
		routeDepth(model.route) !== undefined &&
			Subscription.make('Scope/Overview', rangeOf(model.route.search), range =>
				observeRead(
					ScopeReads.useSync(reads => reads.overview(range)),
					result => Message.Overview({range, result})
				)
			),
		routeDepth(model.route) !== undefined &&
			Subscription.make('Scope/Activity', rangeOf(model.route.search), range =>
				observeRead(
					ScopeReads.useSync(reads => reads.activity(range)),
					result => Message.Activity({range, result})
				)
			),
		routeDepth(model.route) !== undefined &&
			Subscription.make('Scope/Metrics', rangeOf(model.route.search), range =>
				observeRead(
					ScopeReads.useSync(reads => reads.metrics(range)),
					result => Message.Metrics({range, result})
				)
			),
		...Option.toArray(
			Option.map(Option.all({app: model.route.search.source, name: model.route.search.metric}), query => {
				const range = rangeOf(model.route.search)
				return Subscription.make('Scope/Metric', `${range}:${query.app}:${query.name}`, () =>
					observeRead(
						ScopeReads.useSync(reads => reads.metric({app: query.app, name: query.name, range})),
						result => Message.MetricRead({app: query.app, name: query.name, range, result})
					)
				)
			})
		),
		trace !== undefined &&
			Subscription.make('Scope/Trace', trace, id =>
				observeRead(
					ScopeReads.useSync(reads => reads.trace(id)),
					result => Message.TraceRead({id, result})
				)
			),
		Router.subscription(ScopeRoute, model.route, route => Message.Route({route}))
	]
}
