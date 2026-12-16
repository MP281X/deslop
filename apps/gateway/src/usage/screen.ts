import {
	Array,
	Boolean,
	DateTime,
	Duration,
	Function,
	HashSet,
	Number,
	Option,
	Order,
	Record,
	Reducer,
	String,
	Struct,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {bars} from '@deslop/components/board'
import {Figure, compactCountFormat, figureText, usdFigure} from '@deslop/components/format'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import type {InkedBrand} from '@deslop/components/tokens'
import {brandInk} from '@deslop/components/tokens'
import {blockingFailure, isDeniedCause, needsSignInCause} from '@deslop/runtime/client/live-stream'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {AiUsageBucket} from '#ai-metering/contract.ts'
import type {AiUsageWindow} from '#ai-metering/contract.ts'
import type {AiKeyEntry, AiProvider} from '#ai-proxy/contract.ts'
import {PROVIDER_ORDER, appName, modelOf} from '#ai-proxy/screen.ts'
import type {KeyRow} from '#ai-proxy/screen.ts'
import type {McpUsageServer, McpUsageWindow, ServerId, WatchedConnection} from '#connections/contract.ts'
import {serverState} from '#connections/screen.ts'
import type {ServerRow} from '#connections/screen.ts'

// A slot holds this many of a range's buckets: the buckets of a day or a week would crowd a chart.
const MERGED: Readonly<Record<TimeFrame, number>> = {'1h': 1, '7d': 3, '10m': 1, '24h': 4, '30d': 1}

// A list's read and what it holds: a failed refresh keeps the value it had, Ready under its stale line.
export type ListRead<A> = {
	readonly read: PaneRead
	readonly stale: Option.Option<string>
	readonly value: Option.Option<A>
}

function unavailable<A>(message: string, options: {readonly retry: boolean}) {
	return {
		read: PaneRead.Failed({message, retry: options.retry}),
		stale: Option.none(),
		value: Option.none()
	} satisfies ListRead<A>
}

// Each read holds only its own previous value through an outage. A refusal clears even that value.
export function readPane<A>(read: AsyncResult.AsyncResult<A, unknown>, label: string): ListRead<A> {
	const failure = blockingFailure(read)
	if (Option.exists(failure, needsSignInCause)) return unavailable('Signing in…', {retry: false})
	if (Option.exists(failure, isDeniedCause)) return unavailable(`Access denied · ${label}`, {retry: false})
	if (Option.isSome(failure)) return unavailable(`Couldn’t load ${label}`, {retry: true})
	const value = AsyncResult.value(read)
	return {
		read: Option.isNone(value) ? LOADING : READY,
		stale: Option.liftPredicate(`Couldn’t refresh ${label}`, () => AsyncResult.isFailure(read)),
		value
	}
}

// The line a list says about its read: why it failed, or that its kept value could not be refreshed, with Retry where asking again can help.
export function problemOf(list: ListRead<unknown>) {
	return PaneRead.match(list.read, {
		Failed: failed => Option.some({retry: failed.retry, text: failed.message}),
		Loading: () => Option.none(),
		Ready: () => Option.map(list.stale, text => ({retry: true, text}))
	})
}

// What keeps a detail from saying its item is missing: the first list it is looked up in that failed or could not refresh, with Retry where asking again can help, else one still on its way.
export function lookupRead(lists: readonly ListRead<unknown>[]) {
	return pipe(
		Array.findFirst(lists, problemOf),
		Option.map(found => PaneRead.Failed({message: found.text, retry: found.retry})),
		Option.orElse(() =>
			pipe(
				lists,
				Array.findFirst(list => PaneRead.is('Loading')(list.read)),
				Option.as(LOADING)
			)
		)
	)
}

// What some calls spent and counted. Either figure is uncertain when a call's own is estimated or missing, which `~` marks.
export type KeyUse = {
	readonly cost: number
	readonly costUncertain: boolean
	readonly missing: number
	readonly tokens: number
	readonly tokensUncertain: boolean
}

// One slot's readings: what each key spent and counted, what every call did, a known key's or not, and each server's calls.
export type Moment = {
	readonly calls: Readonly<Record<string, number>>
	readonly keys: Readonly<Record<string, KeyUse>>
	readonly total: KeyUse
}

// What one app or one model spent and counted over a span.
export type Part = {
	readonly brand: Option.Option<InkedBrand>
	readonly fraction: number
	readonly label: string
	readonly name: string
	readonly use: KeyUse
}

export type Board = {
	// The slot number of index 0: slots are calendar boundaries, so a moment keeps its number as the window slides.
	readonly cost: number
	readonly first: number
	readonly keys: readonly AiProvider[]
	readonly length: number
	readonly moments: readonly Moment[]
	readonly servers: readonly ServerId[]
	// One slot's length in milliseconds.
	readonly slot: number
}

// Sums the figures; a total is uncertain when any part is.
const KeyUseSum = Struct.makeReducer<KeyUse>({
	cost: Number.ReducerSum,
	costUncertain: Boolean.ReducerOr,
	missing: Number.ReducerSum,
	tokens: Number.ReducerSum,
	tokensUncertain: Boolean.ReducerOr
})
const NONE = KeyUseSum.initialValue

// The largest value, never below the floor a chart scales against.
function peakOf(floor: number, values: readonly number[]) {
	return Reducer.make<number>(Number.max, floor).combineAll(values)
}

function useOf(rows: readonly AiUsageBucket[]) {
	return KeyUseSum.combineAll(
		Array.map(
			rows,
			row =>
				({
					cost: row.costUsd,
					costUncertain: AiUsageBucket.uncertain(row),
					missing: row.unknownCostCalls,
					tokens: Option.getOrElse(row.tokens, Function.constant(0)),
					// Rows whose token count nobody reported are left out of the sum, which is then a floor.
					tokensUncertain: row.unknownTokenRows > 0
				}) satisfies KeyUse
		)
	)
}

// One slot's readings: the AI buckets and server calls grouped under its index.
function momentAt(
	series: Readonly<Record<string, readonly AiUsageBucket[]>>,
	calls: Readonly<Record<string, readonly {readonly calls: number; readonly id: ServerId}[]>>,
	at: number
) {
	const found: readonly AiUsageBucket[] = series[`${at}`] ?? []
	return {
		calls: pipe(
			calls[`${at}`] ?? [],
			Array.groupBy(Struct.get('id')),
			Record.map(entries => Number.sumAll(Array.map(entries, Struct.get('calls'))))
		),
		keys: pipe(
			Array.getSomes(Array.map(found, row => Option.map(row.provider, provider => ({provider, row})))),
			Array.groupBy(entry => String.String(entry.provider)),
			Record.map(entries => useOf(Array.map(entries, Struct.get('row'))))
		),
		total: useOf(found)
	} satisfies Moment
}

// The slots of the range's windows, and which keys and servers they hold.
export function boardOf(
	range: TimeFrame,
	reads: {
		readonly ai: Option.Option<AiUsageWindow>
		readonly keys: Option.Option<readonly AiKeyEntry[]>
		readonly mcp: Option.Option<McpUsageWindow>
		readonly servers: Option.Option<readonly WatchedConnection[]>
	}
) {
	return pipe(
		reads.ai,
		Option.map(Struct.get('range')),
		Option.orElse(() => Option.map(reads.mcp, Struct.get('range'))),
		Option.map(window => {
			const slotMillis = Duration.toMillis(window.size) * MERGED[range]
			const end = DateTime.toEpochMillis(window.to)
			// Slots are calendar boundaries, so the first and last may hold only part of the range: every call in it lands in a slot.
			const first = Math.floor(DateTime.toEpochMillis(window.from) / slotMillis)
			const length = Number.increment(Math.floor(Number.decrement(end) / slotMillis) - first)
			function index(at: DateTime.Utc) {
				return Math.floor(DateTime.toEpochMillis(at) / slotMillis) - first
			}
			const report: readonly McpUsageServer[] = Option.match(reads.mcp, {
				onNone: Array.empty,
				onSome: mcp => mcp.report
			})
			const series = pipe(
				reads.ai,
				Option.match({onNone: Array.empty<AiUsageBucket>, onSome: ai => ai.report.series}),
				Array.groupBy(bucket => `${index(bucket.at)}`)
			)
			const calls = pipe(
				report,
				Array.flatMap(server =>
					Array.map(server.series, bucket => ({calls: bucket.calls, id: server.id, index: index(bucket.at)}))
				),
				Array.groupBy(entry => `${entry.index}`)
			)
			const moments = Array.makeBy(length, at => momentAt(series, calls, at))
			const named = pipe(
				reads.keys,
				Option.getOrElse(Array.empty<AiKeyEntry>),
				Record.fromIterableWith(key => [key.provider, true])
			)
			const seen = pipe(
				moments,
				Array.flatMap(moment => Record.keys(moment.keys)),
				Record.fromIterableWith(provider => [provider, true])
			)
			return {
				cost: peakOf(
					0,
					Array.map(moments, moment => moment.total.cost)
				),
				first,
				keys: Array.filter(PROVIDER_ORDER, provider => Record.has(named, provider) || Record.has(seen, provider)),
				length,
				moments,
				servers: pipe(
					Option.match(reads.servers, {
						onNone: () => Array.map(report, Struct.get('id')),
						onSome: servers => Array.map(servers, Struct.get('id'))
					}),
					Array.dedupe,
					Array.sort(Order.String)
				),
				slot: slotMillis
			} satisfies Board
		})
	)
}

// The slots a figure spans: the one the finger chose, else the whole range.
export function spanOf(board: Board, at: Option.Option<number>) {
	return Option.match(at, {onNone: () => Array.makeBy(board.length, Function.identity), onSome: Array.of})
}

export function keyOver(board: Board, span: readonly number[], provider: AiProvider) {
	return KeyUseSum.combineAll(Array.map(span, at => board.moments[at]?.keys[provider] ?? NONE))
}

export function callsOver(board: Board, span: readonly number[], id: ServerId) {
	return Number.sumAll(Array.map(span, at => board.moments[at]?.calls[id] ?? 0))
}

// What every call over the span spent and counted, a known key's or not.
export function totalOver(board: Board, span: readonly number[]) {
	return KeyUseSum.combineAll(Array.map(span, at => board.moments[at]?.total ?? NONE))
}

// What each name some calls carry spent and counted, by name, so a row keeps its place as the figures change under a finger.
function partsOf(
	buckets: readonly AiUsageBucket[],
	name: (bucket: AiUsageBucket) => Option.Option<string>,
	display: (id: string) => ReturnType<typeof modelOf>
) {
	const parts = pipe(
		Array.flatMap(buckets, bucket => Option.toArray(Option.map(name(bucket), found => ({bucket, name: found})))),
		Array.groupBy(Struct.get('name')),
		Record.toEntries,
		Array.map(entry => ({name: entry[0], use: useOf(Array.map(entry[1], Struct.get('bucket')))})),
		Array.sortWith(Struct.get('name'), Order.String)
	)
	const peak = Array.reduce(parts, 0, (cost, part) => Number.max(cost, part.use.cost))
	return Array.map(parts, part => {
		const shown = display(part.name)
		return {
			...part,
			brand: shown.brand,
			fraction: peak > 0 ? part.use.cost / peak : 0,
			label: shown.name
		} satisfies Part
	})
}

// What each app and each model spent and counted over the span, through one key or through all of them.
export function spendParts(
	usage: Option.Option<AiUsageWindow>,
	board: Board,
	span: readonly number[],
	provider: Option.Option<AiProvider>
) {
	const within = HashSet.fromIterable(span)
	const buckets = pipe(
		usage,
		Option.match({onNone: Array.empty<AiUsageBucket>, onSome: window => window.report.series}),
		Array.filter(
			bucket =>
				HashSet.has(within, Math.floor(DateTime.toEpochMillis(bucket.at) / board.slot) - board.first) &&
				Option.match(provider, {onNone: Function.constTrue, onSome: found => Option.contains(bucket.provider, found)})
		)
	)
	return {
		apps: partsOf(
			buckets,
			bucket => bucket.app,
			id => ({brand: Option.none(), name: appName(id)})
		),
		models: partsOf(buckets, bucket => bucket.model, modelOf)
	}
}

// The bars of the home's spend and of each key's and server's own, all on one scale per kind.
export function barsOf(board: Board, color: string, providerInk: (provider: AiProvider) => string = brandInk) {
	const keyMost = peakOf(
		1e-6,
		Array.flatMap(board.moments, moment => Array.map(board.keys, provider => moment.keys[provider]?.cost ?? 0))
	)
	const callsMost = peakOf(
		1e-6,
		Array.flatMap(board.moments, moment => Array.map(board.servers, id => moment.calls[id] ?? 0))
	)
	return {
		keys: Record.fromIterableWith(board.keys, provider => [
			provider,
			Array.flatMap(board.moments, (moment, at) =>
				bars(at, [{color: providerInk(provider), value: moment.keys[provider]?.cost ?? 0}], keyMost)
			)
		]),
		servers: Record.fromIterableWith(board.servers, id => [
			id,
			Array.flatMap(board.moments, (moment, at) => bars(at, [{color, value: moment.calls[id] ?? 0}], callsMost))
		]),
		up: Array.flatMap(board.moments, (moment, at) =>
			bars(at, [{color, value: moment.total.cost}], Number.max(1e-6, board.cost))
		)
	}
}

export function spendAmount(use: KeyUse) {
	if (use.missing > 0 && use.cost === 0) return Figure.make({prefix: '~', slot: 'none', unit: '', value: 'Unknown'})
	// Grouping the same calls by slot or by app introduces sub-nanodollar roundoff at half cents.
	const amount = usdFigure(use.cost < 0.01 ? use.cost : pipe(use.cost, Number.round(10), Number.round(2)))
	return use.costUncertain
		? Figure.make({prefix: `~${amount.prefix}`, slot: amount.slot, unit: amount.unit, value: amount.value})
		: amount
}

export function spendLabel(use: KeyUse) {
	return figureText(spendAmount(use))
}

// A token count, compacted; `~` marks one that leaves out calls whose count nobody reported.
export function tokensLabel(use: {readonly tokens: number; readonly tokensUncertain: boolean}) {
	if (use.tokensUncertain) return `~${compactCountFormat.format(use.tokens)}`
	return compactCountFormat.format(use.tokens)
}

// The grid counts millionths. Keep at least three decimal places below a dollar and all significant digits for tiny charges.
export function dollarTick(millionths: number) {
	const dollars = millionths / 1_000_000
	if (dollars === 0) return '0'
	if (dollars >= 1) return String.String(dollars)
	return millionths % 1000 === 0 ? dollars.toFixed(3) : String.String(dollars)
}

// One row's readings over the board, oldest first, as shares of its own busiest slot: a key's spend or a server's calls. The figure beside it says how much; the line says when.
function trendOf(board: Board, read: (moment: Moment) => number) {
	const values = Array.map(board.moments, read)
	const peak = peakOf(0, values)
	return Array.map(values, value => (peak > 0 ? value / peak : 0))
}

export function keyTrend(board: Board, provider: AiProvider) {
	return trendOf(board, moment => moment.keys[provider]?.cost ?? 0)
}

export function callTrend(board: Board, id: ServerId) {
	return trendOf(board, moment => moment.calls[id] ?? 0)
}

// What needs attention leads, every other keeping its order.
function issuesFirst<A extends {readonly issue: boolean}>(items: readonly A[]) {
	return Array.sortWith(items, item => (item.issue ? 0 : 1), Order.Number)
}

// The home's groups, what needs attention first: a group holding a key or server that does leads, and that row leads its group. The range is said once, over the first group.
export function homeGroups<V>(
	period: TimeFrame,
	rows: {readonly keys: readonly KeyRow[]; readonly servers: readonly ServerRow[]},
	view: {readonly key: (row: KeyRow) => V; readonly server: (row: ServerRow) => V}
) {
	const servers = Array.map(rows.servers, row => ({
		issue: serverState(row).state !== 'healthy',
		view: view.server(row)
	}))
	const keys = Array.map(rows.keys, row => ({issue: Option.isSome(row.flag), view: view.key(row)}))
	return pipe(
		[
			{key: 'servers', rows: servers, title: 'Servers', unit: 'Calls'},
			{key: 'keys', rows: keys, title: 'Keys', unit: 'Spend'}
		],
		Array.filter(group => Array.isReadonlyArrayNonEmpty(group.rows)),
		Array.map(group => ({...group, issue: Array.some(group.rows, Struct.get('issue'))})),
		issuesFirst,
		Array.map((group, index) => ({
			key: group.key,
			rows: Array.map(issuesFirst(group.rows), Struct.get('view')),
			title: group.title,
			trailing: index === 0 ? `${group.unit} · ${period}` : group.unit
		}))
	)
}
