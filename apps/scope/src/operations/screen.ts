import {
	Array,
	Equal,
	Filter,
	HashSet,
	Number,
	Option,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	pipe,
	DateTime,
	Order
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {UiSchema} from 'effect/ui'

import {countFormat, durationOf} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import {workspaceNavigation} from '@deslop/runtime/client/workspace'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {TimeFrame, TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import type {Search} from '#reads'
import {Action, ScopeRoute, levelOf, openingApp, rangeOf, viewOf, ListOverview, ScopeReadFailure} from '#reads'

import {ActivityOverview} from '#activity/contract.ts'
import {MetricDetail, MetricList} from '#metrics/contract.ts'
import {AppName, OperationKey, SpanId, SpanLocator, TraceId, TraceRead} from '#telemetry/contract.ts'
import type {Runtime} from '#telemetry/contract.ts'
import {DiagnosticStates, DiagnosticUpdate, LogScope, diagnosticReads} from '#telemetry/screen.ts'

export const SIDES: Record<Runtime, string> = {mobile: 'iOS', server: 'Server', unknown: '', web: 'Web'}

export type Selection = {operation: OperationKey; spanId: Search['span']; traceId: Search['trace']}

export function directorySource(search: Search) {
	if (Option.isSome(search.all)) return Option.none<AppName>()
	return search.source
}

// The URL a selection produces in the given pane; a pick keeps the pane it was made in and the page's time frame.
export function select(search: Search, selection: Selection, pane: Option.Option.Value<Search['pane']>) {
	return {
		all: Option.isNone(directorySource(search)) ? Option.some('1' as const) : Option.none(),
		metric: Option.none(),
		operation: Option.some(selection.operation.name),
		pane: Option.some(pane),
		range: search.range,
		side: Option.some(selection.operation.runtime),
		source: Option.some(selection.operation.app),
		span: selection.spanId,
		trace: selection.traceId,
		view: Option.none()
	} satisfies Search
}

export function logSearch(search: Search, target: {span: Option.Option<SpanId>; trace: TraceId}): Search {
	return {
		...search,
		metric: Option.none(),
		operation: Option.none(),
		pane: Option.some(Option.isSome(target.span) ? ('Span' as const) : ('Trace' as const)),
		side: Option.none(),
		span: Option.map(target.span, spanId => SpanLocator.make({spanId, traceId: target.trace})),
		trace: Option.some(target.trace)
	}
}

// The filter knows which app the operation belongs to even when All is selected.
export function sourceSearch(search: Search, source: Option.Option<AppName>) {
	if (Equal.equals(directorySource(search), source)) return search
	return {
		all: Option.isNone(source) ? Option.some('1' as const) : Option.none(),
		metric: Option.none(),
		operation: Option.none(),
		pane: Option.isNone(search.view) ? Option.some('Operations' as const) : Option.none(),
		range: search.range,
		side: Option.none(),
		source,
		span: Option.none(),
		trace: Option.none(),
		view: search.view
	} satisfies Search
}

export function routeDepth(route: ScopeRoute) {
	if (!ScopeRoute.isAnyOf(['Home'])(route)) return undefined
	if (Option.isSome(route.search.span) && Option.isNone(route.search.trace)) return undefined
	return levelOf(route.search)
}

export function parentSearch(search: Search, options: {readonly dismissed: boolean}) {
	if (!options.dismissed && Option.isSome(search.trace) && Option.isSome(search.span)) {
		return {...search, pane: Option.some('Trace' as const), span: Option.none()}
	}
	// Back lands on the list the item was opened from: the operations' pane, or the metrics or logs view.
	const view = viewOf(search)
	return {
		...search,
		metric: Option.none(),
		operation: Option.none(),
		pane: view === 'operations' ? Option.some('Operations' as const) : Option.none(),
		side: Option.none(),
		span: Option.none(),
		trace: Option.none(),
		view: view === 'operations' ? Option.none() : Option.some(view)
	}
}

export type ActiveOperation = {
	app: ListOverview['apps'][number]
	operation: ListOverview['apps'][number]['operations'][number]
}

// One app's operations, in the overview's order: failing first, then most recently seen.
function operationsOf(overview: ListOverview, source: Option.Option<AppName>) {
	return pipe(
		overview.apps,
		Array.filter((app: ListOverview['apps'][number]) => Option.isNone(source) || Option.contains(source, app.name)),
		Array.flatMap((app: ListOverview['apps'][number]) => Array.map(app.operations, operation => ({app, operation}))),
		Array.sortWith(row => row.operation.failures > 0, Order.flip(Order.Boolean))
	)
}

// A quiet frame is not a missing trace: retain explicit URL ids for the detail reader; defaults apply only without a trace id.
export function selectionOf(overview: Option.Option<ListOverview>, search: Search, opened: Option.Option<AppName>) {
	const requested = search.trace
	const selection = Option.map(
		Option.all({app: Option.orElse(search.source, () => opened), name: search.operation, runtime: search.side}),
		key => ({operation: OperationKey.of(key), spanId: search.span, traceId: search.trace}) satisfies Selection
	)
	const source = pipe(
		search.source,
		Option.orElse(() =>
			Option.filter(
				opened,
				name =>
					Option.isSome(requested) || Array.some(Option.getOrUndefined(overview)?.apps ?? [], app => app.name === name)
			)
		),
		Option.orElse(() => Option.flatMap(overview, openingApp))
	)
	const activeOperation = pipe(
		Option.map(selection, Struct.get('operation')),
		Option.flatMap(key => {
			const chosen = Option.getOrUndefined(
				Array.findFirst(Option.getOrUndefined(overview)?.apps ?? [], candidate => candidate.name === key.app)
			)
			if (Predicate.isUndefined(chosen)) return Option.none<ActiveOperation>()
			return pipe(
				chosen.operations,
				Array.findFirst(operation => operation.runtime === key.runtime && operation.name === key.name),
				Option.map(operation => ({app: chosen, operation}))
			)
		}),
		Option.filter(active => Option.isNone(directorySource(search)) || Option.contains(source, active.app.name)),
		// Only the operations' list opens on its first operation; the logs and metrics open with nothing beside them.
		Option.orElse(() =>
			Option.isSome(requested)
				? Option.none<ActiveOperation>()
				: pipe(
						overview,
						Option.filter(() => Option.isNone(search.operation) && viewOf(search) === 'operations'),
						Option.flatMap(current => Array.head(operationsOf(current, directorySource(search))))
					)
		)
	)
	// A deliberate operation or trace stays selected even if its rows are outside this time frame.
	const activeKey = pipe(
		activeOperation,
		Option.map(active =>
			OperationKey.make({app: active.app.name, name: active.operation.name, runtime: active.operation.runtime})
		),
		Option.orElse(() => Option.map(selection, Struct.get('operation')))
	)
	const listed = Option.flatMap(activeOperation, active =>
		Option.match(requested, {
			onNone: () =>
				pipe(
					active.operation.traces,
					Array.findFirst(trace => Option.isSome(trace.failure)),
					Option.orElse(() => Array.head(active.operation.traces))
				),
			onSome: id => Array.findFirst(active.operation.traces, trace => trace.id === id)
		})
	)

	return {
		activeKey,
		activeOperation,
		activeTrace: pipe(
			requested,
			Option.orElse(() => Option.map(listed, Struct.get('id'))),
			Option.map(id => ({id, summary: listed}))
		),
		pickedSpan: Option.filter(search.span, () => Option.isSome(requested)),
		source
	}
}

export function problemDot(reason: string, options: {readonly failed: boolean}) {
	if (options.failed) return Option.some({reason, status: 'error' as const})
	return Option.none()
}

// One row per operation of the chosen app: its name, its app as metadata, its failed runs beside the name, then its runs and p95 in aligned columns. Why it failed is one level down, in its runs.
export function operationRows(overview: Option.Option<ListOverview>, source: Option.Option<AppName>) {
	return pipe(
		overview,
		Option.map(value => operationsOf(value, source)),
		Option.getOrElse(Array.empty),
		Array.map(entry => {
			const key = OperationKey.make({app: entry.app.name, name: entry.operation.name, runtime: entry.operation.runtime})
			const runs = countFormat.format(entry.operation.count)
			const failures = countFormat.format(entry.operation.failures)
			const p95 = durationOf(entry.operation.p95Ms)
			const failed = entry.operation.failures > 0
			return {
				app: entry.app.name,
				// Every run of the range and the failed ones, as numbers for the failed share's bar.
				count: entry.operation.count,
				failed,
				failedCount: entry.operation.failures,
				// The failed runs as a fraction of every run, for the failed share's bar.
				failureShare: entry.operation.count > 0 ? entry.operation.failures / entry.operation.count : 0,
				failures,
				id: OperationKey.id(key),
				key,
				// What VoiceOver and a screen reader say for the row, every column named.
				label: pipe(
					[entry.operation.name, entry.app.name, failed ? `${failures} failed` : '', `${runs} runs`, `p95 ${p95}`],
					Array.filter(String.isNonEmpty),
					Array.join(', ')
				),
				p95,
				p95Ms: entry.operation.p95Ms,
				runs,
				title: entry.operation.name
			}
		})
	)
}

export type OperationRow = ReturnType<typeof operationRows>[number]

// The range's runs and failed runs, over every operation listed.
export function operationTotals(rows: readonly OperationRow[]) {
	return {
		failed: Number.sumAll(Array.map(rows, Struct.get('failedCount'))),
		runs: Number.sumAll(Array.map(rows, Struct.get('count')))
	}
}

// The operations a search finds, by app or operation name, ignoring case and outer spaces.
export function operationsMatching(rows: readonly OperationRow[], query: string) {
	const text = pipe(query, String.trim, String.toLowerCase)
	return Array.filter(rows, row => String.includes(String.toLowerCase(`${row.app} ${row.title}`), text))
}

// An open healthy app shows this many operations until its More row shows the rest.
export const GROUP_SHOWN = 12

// A toggle in the model's `toggled`: an app opened or closed by its disclosure, `all:` and the app for its More row, `spans` for the waterfall's shorter spans.
export type GroupToggle = typeof GroupToggle.Type
export const GroupToggle = Schema.Union([
	Schema.TemplateLiteral(['open:', AppName]),
	Schema.TemplateLiteral(['closed:', AppName]),
	Schema.TemplateLiteral(['all:', AppName]),
	Schema.Literal('spans')
])

// The toggles after one is pressed: an app's disclosure keeps only the state it was set to last, the others flip.
export function toggle(toggled: readonly GroupToggle[], id: GroupToggle) {
	const [kind, app] = String.split(id, ':')
	if (kind === 'open' || kind === 'closed') {
		return pipe(
			toggled,
			Array.filter(current => current !== `open:${app}` && current !== `closed:${app}`),
			Array.append(id)
		)
	}
	return Array.contains(toggled, id) ? Array.filter(toggled, current => current !== id) : Array.append(toggled, id)
}

// The list as the plan draws it: the failing operations on their own, then the healthy ones folded by app, the busiest first and open. An app also opens when it holds the open operation; an app's disclosure sets its state over either default, so choosing an operation never closes the app that holds it, and a search opens every app with all it finds.
export function operationGroups(
	rows: readonly OperationRow[],
	options: {
		readonly active: Option.Option<string>
		readonly searched: boolean
		readonly toggled: readonly GroupToggle[]
	}
) {
	const [failing, healthy] = Array.partition(rows, Filter.fromPredicate(Struct.get('failed')))
	const toggled = HashSet.fromIterable<string>(options.toggled)
	return {
		failing,
		healthy: pipe(
			Array.groupBy(healthy, Struct.get('app')),
			Record.toEntries,
			Array.map(entry => ({app: AppName.make(entry[0]), members: entry[1]})),
			Array.sortWith(group => Number.sumAll(Array.map(group.members, Struct.get('count'))), Order.flip(Order.Number)),
			Array.map((group, index) => {
				const at = Array.findFirstIndex(group.members, row => Option.contains(options.active, row.id))
				const open =
					options.searched ||
					HashSet.has(toggled, `open:${group.app}`) ||
					(!HashSet.has(toggled, `closed:${group.app}`) && (index === 0 || Option.isSome(at)))
				// Every member once the open one lies past the first few, or the More row was pressed.
				const listed =
					options.searched ||
					Option.exists(at, place => place >= GROUP_SHOWN) ||
					HashSet.has(toggled, `all:${group.app}`)
						? group.members
						: Array.take(group.members, GROUP_SHOWN)
				const shown = open ? listed : []
				return {
					app: group.app,
					count: group.members.length,
					hidden: open ? group.members.length - shown.length : 0,
					open,
					rows: shown
				}
			})
		),
		healthyCount: healthy.length
	}
}

// What a native list's selection asks for: Back once it holds nothing, else the operation whose row it names.
export function chosenOperation(id: string, operations: ReturnType<typeof operationRows>) {
	return pipe(
		operations,
		Array.findFirst(row => row.id === id),
		Option.map(row => Message.Operation({operation: row.key}))
	)
}

// The apps the picker offers, the chosen one marked.
export function appChoices(knownSources: readonly AppName[], source: Option.Option<AppName>) {
	return Array.map(
		[...knownSources, ...Option.toArray(Option.filter(source, name => !Array.contains(knownSources, name)))],
		name => ({active: Option.contains(source, name), id: `app:${name}`, name})
	)
}

// The trace's address, copied from the web detail's header: a symbol, as the iPhone keeps it in a menu rather than leading with it.
export const COPY_LINK = Control.cases.Command.make({id: 'copy-trace', label: 'Copy link', symbol: Option.some('link')})

export const COPY_MENU = Control.cases.Menu.make({
	id: 'trace-menu',
	items: [Control.cases.Command.make({id: 'copy-trace', label: 'Copy trace link'})],
	label: 'Trace options',
	symbol: Option.some('ellipsis')
})

export type AccountRead = typeof AccountRead.Type
export const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})
export type ActivityRead = typeof ActivityRead.Type
export const ActivityRead = AsyncResult.Schema({error: ScopeReadFailure, success: ActivityOverview})
export type OverviewRead = typeof OverviewRead.Type
export const OverviewRead = AsyncResult.Schema({error: ScopeReadFailure, success: ListOverview})
export type MetricDetailRead = typeof MetricDetailRead.Type
export const MetricDetailRead = AsyncResult.Schema({error: ScopeReadFailure, success: MetricDetail})
export type MetricListRead = typeof MetricListRead.Type
export const MetricListRead = AsyncResult.Schema({error: ScopeReadFailure, success: MetricList})
export type TimelineResult = typeof TimelineResult.Type
export const TimelineResult = AsyncResult.Schema({error: ScopeReadFailure, success: TraceRead})

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- The Effect UI model, which updates apply by spreading records.
export const Model = Schema.Struct({
	account: AccountRead,
	activity: ActivityRead,
	// The range the activity was read for, which stays on the board until the chosen range answers.
	activityRange: TimeFrame,
	chartWidth: Schema.Finite,
	copyFailed: Schema.Option(TraceId),
	diagnostics: DiagnosticStates,
	knownSources: Schema.Array(AppName),
	// The metric the URL names, with the range it was read for.
	metric: Schema.OptionFromOptionalKey(
		Schema.Struct({app: AppName, name: Schema.String, range: TimeFrame, result: MetricDetailRead})
	),
	metrics: MetricListRead,
	opened: Schema.Option(AppName),
	overview: OverviewRead,
	route: ScopeRoute,
	savedSignOut: Schema.Boolean,
	// The groups opened or closed against their default, the apps showing all their operations, and the waterfall's shorter spans.
	toggled: Schema.Array(GroupToggle),
	trace: Schema.OptionFromOptionalKey(Schema.Struct({id: TraceId, result: TimelineResult}))
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: AccountRead, savedSignOut: Schema.Boolean},
	Action: {id: Action},
	Activity: {range: TimeFrame, result: ActivityRead},
	Back: {},
	Copied: {failed: Schema.Boolean, id: TraceId},
	Diagnostic: DiagnosticUpdate.fields,
	Group: {id: GroupToggle},
	LogPage: {scope: LogScope},
	LogTarget: {span: Schema.Option(SpanId), trace: TraceId},
	Metric: {app: AppName, name: Schema.String},
	MetricRead: {app: AppName, name: Schema.String, range: TimeFrame, result: MetricDetailRead},
	Metrics: {range: TimeFrame, result: MetricListRead},
	OpenLink: {url: Schema.String},
	Operation: {operation: OperationKey},
	Overview: {range: TimeFrame, result: OverviewRead},
	Resize: {width: Schema.Finite},
	Route: {route: ScopeRoute},
	Span: {locator: SpanLocator},
	Trace: {id: TraceId},
	TraceRead: {id: TraceId, result: TimelineResult}
})

export function selectionFor(model: Model) {
	return selectionOf(AsyncResult.value(model.overview), model.route.search, model.opened)
}

function pickedTrace(model: Model, selected: ReturnType<typeof selectionFor>) {
	if (Predicate.isUndefined(routeDepth(model.route))) return Option.none<TraceId>()
	return Option.map(selected.activeTrace, Struct.get('id'))
}

function readOf(model: Model, id: Option.Option<TraceId>) {
	return pipe(
		model.trace,
		Option.filter(trace => Option.contains(id, trace.id)),
		Option.match({onNone: () => AsyncResult.initial(), onSome: trace => trace.result})
	)
}

export function pickedTraceOf(model: Model) {
	return pickedTrace(model, selectionFor(model))
}

export function traceReadOf(model: Model) {
	return readOf(model, pickedTraceOf(model))
}

// The selection, its trace and the trace's read and diagnostics, from one selection.
export function traceReadsOf(model: Model) {
	const selected = selectionFor(model)
	const id = pickedTrace(model, selected)
	const read = readOf(model, id)
	return {
		diagnostics: diagnosticReads(AsyncResult.value(read), selected.pickedSpan, model.diagnostics),
		id,
		read,
		selected
	}
}

export function searchForRange(model: Model, range: TimeFrame, now: DateTime.Utc) {
	const cutoff = DateTime.subtractDuration(now, TIME_FRAME_DURATIONS[range])
	const current: Search = model.route.search
	if (Option.isSome(current.trace)) return {...current, range: Option.some(range)}

	if (
		Option.exists(
			selectionFor(model).activeTrace,
			trace => !Option.exists(trace.summary, summary => DateTime.isLessThan(summary.start, cutoff))
		)
	) {
		return {...current, range: Option.some(range)}
	}
	return {
		...current,
		pane: Option.map(current.pane, pane => (pane === 'Operations' ? pane : ('Traces' as const))),
		range: Option.some(range),
		span: Option.none(),
		trace: Option.none()
	}
}

export function scopeNavigation() {
	return workspaceNavigation(
		ScopeRoute,
		route => Option.fromUndefinedOr(routeDepth(route)),
		(previous, target) =>
			routeDepth(previous) === routeDepth(target) &&
			rangeOf(previous.search) === rangeOf(target.search) &&
			Equal.equals(previous.search.all, target.search.all) &&
			Equal.equals(previous.search.metric, target.search.metric) &&
			(Option.isNone(previous.search.source) || Equal.equals(previous.search.source, target.search.source)) &&
			Equal.equals(previous.search.operation, target.search.operation) &&
			Equal.equals(previous.search.side, target.search.side) &&
			Equal.equals(previous.search.trace, target.search.trace) &&
			viewOf(previous.search) === viewOf(target.search)
	)
}
