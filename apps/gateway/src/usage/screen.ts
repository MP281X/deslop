import {Array, Boolean, DateTime, Duration, Function, Number, Option, Order, Record, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {bars, timeFormat} from '@deslop/components/board'
import {ruler} from '@deslop/components/chart'
import type {Absent} from '@deslop/components/model'
import {blockingFailure, isDeniedCause, needsSignInCause} from '@deslop/runtime/client/live-stream'
import {compactCountOf, countOf, usdOf} from '@deslop/runtime/shared/format'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {UsageRange} from './contract.ts'

import type {AiUsageBucket, AiUsageWindow} from '#ai-metering/contract.ts'
import {uncertainCost} from '#ai-metering/shared.ts'
import type {AiKeyItem, AiProvider} from '#ai-proxy/contract.ts'
import type {McpUsageServer, McpUsageWindow, ServerId, WatchedConnection} from '#connections/contract.ts'

// A slot holds this many of a range's buckets: the buckets of a day or a week would crowd a chart.
const MERGED: Readonly<Record<TimeFrame, number>> = {'1h': 1, '7d': 3, '10m': 1, '24h': 4, '30d': 1}
// Gateway's own colour is the second of the system colours, so no key or server takes it.
const OWN_COLOR = 1
const PROVIDERS: readonly AiProvider[] = ['openai', 'anthropic', 'opencode']
const NONE = {cost: 0, costUncertain: false, tokens: 0, tokensUncertain: false} satisfies KeyUse

function unavailable(problem: string, retry: boolean) {
	return {loading: false, problem, retry, value: undefined}
}

// Each read holds only its own previous value through an outage. A refusal clears even that value.
export function readPane<A>(read: AsyncResult.AsyncResult<A, unknown>, label: string) {
	const failure = blockingFailure(read)
	if (Option.exists(failure, needsSignInCause)) return unavailable('Signing in…', false)
	if (Option.exists(failure, isDeniedCause)) return unavailable(`Access denied · ${label}`, false)
	if (Option.isSome(failure)) return unavailable(`Couldn’t load ${label}`, true)
	const value = Option.getOrUndefined(AsyncResult.value(read))
	if (AsyncResult.isFailure(read)) return {loading: false, problem: `Couldn’t refresh ${label}`, retry: true, value}
	return {loading: value === undefined, problem: undefined, retry: false, value}
}

// Use the shared skeleton only while neither directory can show a row or a notice.
export function listWaits(
	first: ReturnType<typeof readPane<readonly unknown[]>>,
	second: ReturnType<typeof readPane<readonly unknown[]>>
) {
	return (
		(first.loading || second.loading) &&
		!Array.some(
			[first, second],
			group => group.problem !== undefined || Array.isReadonlyArrayNonEmpty(group.value ?? [])
		)
	)
}

// The entries someone has to act on first, a refused key or a connection that is expired or failing, and the rest.
export function attentionOf<Entry extends {readonly row: {readonly item: {readonly problem?: unknown}}}>(
	items: readonly Entry[]
) {
	return {
		needs: Array.filter(items, item => item.row.item.problem !== undefined),
		quiet: Array.filter(items, item => item.row.item.problem === undefined)
	}
}

function startOf(range: UsageRange, index: number) {
	return DateTime.addDuration(range.from, Duration.times(range.size, index))
}

// One value per source bucket, never unequal sums masquerading as equal slots.
export function seriesOf<A>(range: UsageRange, value: (at: DateTime.Utc) => A) {
	return Array.makeBy(range.count, index => value(startOf(range, index)))
}

export function usageWindow(range: UsageRange) {
	return {
		duration: Duration.max(Duration.millis(1), DateTime.distance(range.from, range.sampledAt)),
		now: range.sampledAt
	}
}

export function bucketReadings(range: UsageRange, values: readonly Option.Option<number>[]) {
	return Array.map(values, (value, index) => {
		const at = startOf(range, index)
		return {at, bucket: true, from: at, time: DateTime.min(range.sampledAt, startOf(range, index + 1)), value}
	})
}

const RULERS = {
	'1h': ruler,
	'10m': ['−10m', '−7.5m', '−5m', '−2.5m', 'now'],
	'24h': ['−24h', '−18h', '−12h', '−6h', 'now']
}

// Long ranges name their ticks by date; short ones count back from now.
export function chartRuler(frame: TimeFrame, range: UsageRange) {
	if (frame === '7d' || frame === '30d') {
		return Array.makeBy(5, index =>
			DateTime.formatUtc(startOf(range, (range.count * index) / 4), {day: 'numeric', month: 'short'})
		)
	}
	return RULERS[frame]
}

export type KeyUse = {
	readonly cost: number
	readonly costUncertain: boolean
	readonly tokens: number
	readonly tokensUncertain: boolean
}

// One slot's readings: what each key spent and counted, what calls no known key made, and each server's calls.
export type Moment = {
	readonly calls: Readonly<Record<string, number>>
	readonly earlier: number
	readonly keys: Readonly<Record<string, KeyUse>>
}

export type Board = {
	readonly calls: number
	readonly end: number
	// The slot number of index 0: slots are calendar boundaries, so a moment keeps its number as the window slides.
	readonly first: number
	readonly keys: readonly AiProvider[]
	readonly length: number
	readonly moments: readonly Moment[]
	// The index of the moment with the most tokens and calls.
	readonly peak: number
	readonly servers: readonly ServerId[]
	readonly slotMillis: number
	readonly tokens: number
}

function tokensIn(moment: Moment) {
	return moment.earlier + Number.sumAll(Array.map(Record.values(moment.keys), use => use.tokens))
}

function callsIn(moment: Moment) {
	return Number.sumAll(Record.values(moment.calls))
}

// The slots of the range's windows, and which keys and servers they hold.
export function boardOf(
	range: TimeFrame,
	reads: {
		readonly ai: AiUsageWindow | Absent
		readonly keys: readonly AiKeyItem[] | Absent
		readonly mcp: McpUsageWindow | Absent
		readonly servers: readonly WatchedConnection[] | Absent
	}
) {
	const window = reads.ai?.range ?? reads.mcp?.range
	if (window === undefined) return undefined
	const slotMillis = Duration.toMillis(window.size) * MERGED[range]
	const end = DateTime.toEpochMillis(window.to)
	// Slots are calendar boundaries, so the first and last may hold only part of the range: every call in it lands in a slot.
	const first = Math.floor(DateTime.toEpochMillis(window.from) / slotMillis)
	const length = Math.floor((end - 1) / slotMillis) - first + 1
	function index(at: DateTime.Utc) {
		return Math.floor(DateTime.toEpochMillis(at) / slotMillis) - first
	}
	const report: readonly McpUsageServer[] = reads.mcp?.report ?? []
	const series = Array.groupBy<AiUsageBucket, string>(reads.ai?.report.series ?? [], bucket => `${index(bucket.at)}`)
	const calls = pipe(
		report,
		Array.flatMap(server =>
			Array.map(server.series, bucket => ({calls: bucket.calls, id: server.id, index: index(bucket.at)}))
		),
		Array.groupBy(entry => `${entry.index}`)
	)
	const moments = Array.makeBy(length, at => {
		const found: readonly AiUsageBucket[] = series[`${at}`] ?? []
		return {
			calls: pipe(
				calls[`${at}`] ?? Array.empty<{readonly calls: number; readonly id: ServerId}>(),
				Array.groupBy(entry => entry.id),
				Record.map(entries => Number.sumAll(Array.map(entries, entry => entry.calls)))
			),
			earlier: Number.sumAll(
				pipe(
					found,
					Array.filter(row => Option.isNone(row.provider)),
					Array.map(row => Option.getOrElse(row.tokens, Function.constant(0)))
				)
			),
			keys: pipe(
				Array.getSomes(Array.map(found, row => Option.map(row.provider, provider => ({provider, row})))),
				Array.groupBy(entry => String.String(entry.provider)),
				Record.map(entries => ({
					cost: Number.sumAll(Array.map(entries, entry => entry.row.costUsd)),
					costUncertain: Array.some(entries, entry => uncertainCost(entry.row)),
					tokens: Number.sumAll(Array.map(entries, entry => Option.getOrElse(entry.row.tokens, Function.constant(0)))),
					tokensUncertain: Array.some(entries, entry => entry.row.unknownTokenRows > 0)
				}))
			)
		} satisfies Moment
	})
	const named = Record.fromIterableWith(reads.keys ?? [], key => [key.provider, true])
	const seen = pipe(
		moments,
		Array.flatMap(moment => Record.keys(moment.keys)),
		Record.fromIterableWith(provider => [provider, true])
	)
	const tokens = Array.reduce(moments, 0, (peak, moment) => Number.max(peak, tokensIn(moment)))
	const peakCalls = Array.reduce(moments, 0, (peak, moment) => Number.max(peak, callsIn(moment)))
	return {
		calls: peakCalls,
		end,
		first,
		keys: Array.filter(PROVIDERS, provider => Record.has(named, provider) || Record.has(seen, provider)),
		length,
		moments,
		peak: pipe(
			moments,
			Array.map((moment, at) => ({
				at,
				score:
					Boolean.match(tokens > 0, {onFalse: Function.constant(0), onTrue: () => tokensIn(moment) / tokens}) +
					Boolean.match(peakCalls > 0, {onFalse: Function.constant(0), onTrue: () => callsIn(moment) / peakCalls})
			})),
			Array.reduce({at: length - 1, score: 0}, (best, next) =>
				Boolean.match(next.score > best.score, {onFalse: Function.constant(best), onTrue: Function.constant(next)})
			),
			found => found.at
		),
		servers: pipe(
			Array.map(reads.servers ?? report, server => server.id),
			Array.dedupe,
			Array.sort(Order.String)
		),
		slotMillis,
		tokens
	} satisfies Board
}

// The index of a slot number; a slot that has left the window has none.
export function indexOf(board: Board, slot: number) {
	return Option.liftPredicate(slot - board.first, at => at >= 0 && at < board.length)
}

export function keyAt(board: Board, at: number, provider: AiProvider) {
	return board.moments[at]?.keys[provider] ?? NONE
}

export function callsAt(board: Board, at: number, id: ServerId) {
	return board.moments[at]?.calls[id] ?? 0
}

export function totalsAt(board: Board, at: number) {
	const moment = board.moments[at]
	if (moment === undefined) return {calls: 0, tokens: 0}
	return {calls: callsIn(moment), tokens: tokensIn(moment)}
}

// The order the keys and servers take their colours in: keys first, then servers by id, whatever the range.
export function colorIndexes(board: Board) {
	return Record.fromEntries(
		Array.map([...board.keys, ...board.servers], (name, index) => [
			name,
			Boolean.match(index >= OWN_COLOR, {onFalse: Function.constant(index), onTrue: Function.constant(index + 1)})
		])
	)
}

// The bars of the home's chart, tokens up with each key in its colour and the rest in `rest`, calls down with each server in its colour, and of each key's and server's own, all on one scale per half.
export function barsOf(board: Board, colorOf: (name: string) => string, rest: string) {
	const keyMost = Array.reduce(board.moments, 1e-6, (peak, moment) =>
		Array.reduce(board.keys, peak, (most, provider) => Number.max(most, moment.keys[provider]?.tokens ?? 0))
	)
	const callsMost = Array.reduce(board.moments, 1e-6, (peak, moment) =>
		Array.reduce(board.servers, peak, (most, id) => Number.max(most, moment.calls[id] ?? 0))
	)
	const tokenScale = Number.max(1, board.tokens)
	const callScale = Number.max(1, board.calls)
	return {
		calls: callScale,
		down: Array.flatMap(board.moments, (moment, at) =>
			bars(
				at,
				Array.map(board.servers, id => ({color: colorOf(id), value: moment.calls[id] ?? 0})),
				callScale,
				callsIn(moment) / callScale
			)
		),
		keys: Record.fromIterableWith(board.keys, provider => [
			provider,
			Array.flatMap(board.moments, (moment, at) => {
				const tokens = moment.keys[provider]?.tokens ?? 0
				return bars(at, [{color: colorOf(provider), value: tokens}], keyMost, tokens / keyMost)
			})
		]),
		servers: Record.fromIterableWith(board.servers, id => [
			id,
			Array.flatMap(board.moments, (moment, at) => {
				const calls = moment.calls[id] ?? 0
				return bars(at, [{color: colorOf(id), value: calls}], callsMost, calls / callsMost)
			})
		]),
		tokens: tokenScale,
		up: Array.flatMap(board.moments, (moment, at) =>
			bars(
				at,
				[
					...Array.map(board.keys, provider => ({color: colorOf(provider), value: moment.keys[provider]?.tokens ?? 0})),
					{color: rest, value: moment.earlier}
				],
				tokenScale,
				tokensIn(moment) / tokenScale
			)
		)
	}
}

// The time a slot's middle stands for; ranges of days name dates, the others the time of day.
export function momentLabel(board: Board, range: TimeFrame, index: number) {
	return timeFormat(range).format((board.first + index + 0.5) * board.slotMillis)
}

// Labels along the time axis, the last one "now".
export function ticksOf(board: Board, range: TimeFrame) {
	return pipe(
		Array.makeBy(5, step => Number.round(((board.length - 1) * step) / 4, 0)),
		Array.dedupe,
		Array.map(x => ({
			label: Boolean.match(x === board.length - 1, {
				onFalse: () => momentLabel(board, range, x),
				onTrue: Function.constant('now')
			}),
			x
		}))
	)
}

export function tokensLabel(use: {readonly tokens: number; readonly tokensUncertain: boolean}) {
	if (use.tokensUncertain) return `~${compactCountOf(use.tokens)}`
	return compactCountOf(use.tokens)
}

export function spendLabel(use: {readonly cost: number; readonly costUncertain: boolean}) {
	if (use.costUncertain) return `~${usdOf(use.cost)}`
	return usdOf(use.cost)
}

export function callsLabel(calls: number) {
	return `${countOf(calls)} ${Boolean.match(calls === 1, {onFalse: Function.constant('calls'), onTrue: Function.constant('call')})}`
}

// A server that is not connected, or whose last discovery failed.
export function failing(server: WatchedConnection) {
	return server.status !== 'Connected' || Option.isSome(server.error)
}

// The share of the servers that are failing, 0...1.
export function failedFill(servers: readonly WatchedConnection[] | Absent) {
	if (servers === undefined || Array.isReadonlyArrayEmpty(servers)) return 0
	return Array.countBy(servers, failing) / servers.length
}

// The month's spend against the budgets set, as of the end of a slot: the month's spend so far less the calls after it.
export function budgetAt(board: Board, window: AiUsageWindow | Absent, at: number) {
	if (window === undefined) return undefined
	const limits = Array.getSomes(
		Array.map(window.report.budgets, budget => Option.map(budget.amount, amount => ({amount, budget})))
	)
	if (Array.isReadonlyArrayEmpty(limits)) return undefined
	const since = pipe(
		(board.first + at + 1) * board.slotMillis,
		Number.min(board.end),
		Number.max(Date.parse(`${window.report.month}-01T00:00:00Z`))
	)
	const after = pipe(
		window.report.series,
		Array.filter(bucket => DateTime.toEpochMillis(bucket.at) >= since),
		Array.groupBy(bucket => bucket.spendSource)
	)
	return {
		limit: Number.sumAll(Array.map(limits, limit => limit.amount)),
		spent: Number.sumAll(
			Array.map(limits, limit =>
				Number.max(
					0,
					limit.budget.costUsd -
						Number.sumAll(Array.map(after[limit.budget.spendSource] ?? [], bucket => bucket.costUsd))
				)
			)
		)
	}
}
