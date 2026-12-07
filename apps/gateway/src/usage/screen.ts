import {Array, DateTime, Duration, Function, Number, Option, Order, Record, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {bars, timeFormat} from '@deslop/components/board'
import {ruler} from '@deslop/components/chart'
import {blockingFailure, isDeniedCause, needsSignInCause} from '@deslop/runtime/client/live-stream'
import {compactCountFormat, countFormat, usdOf} from '@deslop/runtime/shared/format'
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
const NONE: KeyUse = {cost: 0, costUncertain: false, tokens: 0, tokensUncertain: false}

function unavailable<A>(problem: string, options: {readonly retry: boolean}) {
	return {loading: false, problem: Option.some(problem), retry: options.retry, value: Option.none<A>()}
}

// Each read holds only its own previous value through an outage. A refusal clears even that value.
export function readPane<A>(read: AsyncResult.AsyncResult<A, unknown>, label: string) {
	const failure = blockingFailure(read)
	if (Option.exists(failure, needsSignInCause)) return unavailable<A>('Signing in…', {retry: false})
	if (Option.exists(failure, isDeniedCause)) return unavailable<A>(`Access denied · ${label}`, {retry: false})
	if (Option.isSome(failure)) return unavailable<A>(`Couldn’t load ${label}`, {retry: true})
	const value = AsyncResult.value(read)
	if (AsyncResult.isFailure(read)) {
		return {loading: false, problem: Option.some(`Couldn’t refresh ${label}`), retry: true, value}
	}
	return {loading: Option.isNone(value), problem: Option.none<string>(), retry: false, value}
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
			group => Option.isSome(group.problem) || Option.exists(group.value, Array.isReadonlyArrayNonEmpty)
		)
	)
}

// The entries someone has to act on: a refused key or a connection that is expired or failing.
export function attentionOf<Entry extends {readonly row: {readonly item: {readonly problem: Option.Option<unknown>}}}>(
	items: readonly Entry[]
) {
	return Array.filter(items, item => Option.isSome(item.row.item.problem))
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
}

// The slots of the range's windows, and which keys and servers they hold.
export function boardOf(
	range: TimeFrame,
	reads: {
		readonly ai: Option.Option<AiUsageWindow>
		readonly keys: Option.Option<readonly AiKeyItem[]>
		readonly mcp: Option.Option<McpUsageWindow>
		readonly servers: Option.Option<readonly WatchedConnection[]>
	}
) {
	return pipe(
		reads.ai,
		Option.map(ai => ai.range),
		Option.orElse(() => Option.map(reads.mcp, mcp => mcp.range)),
		Option.map(window => {
			const slotMillis = Duration.toMillis(window.size) * MERGED[range]
			const end = DateTime.toEpochMillis(window.to)
			// Slots are calendar boundaries, so the first and last may hold only part of the range: every call in it lands in a slot.
			const first = Math.floor(DateTime.toEpochMillis(window.from) / slotMillis)
			const length = Math.floor((end - 1) / slotMillis) - first + 1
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
				Option.getOrElse(Array.empty<AiKeyItem>),
				Record.fromIterableWith(key => [key.provider, true])
			)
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
						score: (tokens > 0 ? tokensIn(moment) / tokens : 0) + (peakCalls > 0 ? callsIn(moment) / peakCalls : 0)
					})),
					Array.reduce({at: length - 1, score: 0}, (best, next) => (next.score > best.score ? next : best)),
					found => found.at
				),
				servers: pipe(
					Option.match(reads.servers, {
						onNone: () => Array.map(report, server => server.id),
						onSome: servers => Array.map(servers, server => server.id)
					}),
					Array.dedupe,
					Array.sort(Order.String)
				),
				slotMillis,
				tokens
			} satisfies Board
		})
	)
}

// The index of a slot number; a slot that has left the window has none.
export function indexOf(board: Board, slot: number) {
	return Option.liftPredicate(slot - board.first, at => at >= 0 && at < board.length)
}

// The slots a figure spans: the one the finger chose, else the whole range.
export function spanOf(board: Board, at: Option.Option<number>) {
	return Option.match(at, {onNone: () => Array.makeBy(board.length, Function.identity), onSome: Array.of})
}

export function keyOver(board: Board, span: readonly number[], provider: AiProvider) {
	return Array.reduce(span, NONE, (sum, at) => {
		const use = board.moments[at]?.keys[provider] ?? NONE
		return {
			cost: sum.cost + use.cost,
			costUncertain: sum.costUncertain || use.costUncertain,
			tokens: sum.tokens + use.tokens,
			tokensUncertain: sum.tokensUncertain || use.tokensUncertain
		} satisfies KeyUse
	})
}

export function callsOver(board: Board, span: readonly number[], id: ServerId) {
	return Number.sumAll(Array.map(span, at => board.moments[at]?.calls[id] ?? 0))
}

export function totalsOver(board: Board, span: readonly number[]) {
	const moments = Array.getSomes(Array.map(span, at => Option.fromUndefinedOr(board.moments[at])))
	return {calls: Number.sumAll(Array.map(moments, callsIn)), tokens: Number.sumAll(Array.map(moments, tokensIn))}
}

export function keyAt(board: Board, at: number, provider: AiProvider) {
	return keyOver(board, [at], provider)
}

export function callsAt(board: Board, at: number, id: ServerId) {
	return callsOver(board, [at], id)
}

export function totalsAt(board: Board, at: number) {
	return totalsOver(board, [at])
}

// The order the keys and servers take their colours in: keys first, then servers by id, whatever the range.
export function colorIndexes(board: Board) {
	return Record.fromEntries(
		Array.map([...board.keys, ...board.servers], (name, index) => [name, index >= OWN_COLOR ? index + 1 : index])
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
		Array.map(x => ({label: x === board.length - 1 ? 'now' : momentLabel(board, range, x), x}))
	)
}

export function tokensLabel(use: {readonly tokens: number; readonly tokensUncertain: boolean}) {
	if (use.tokensUncertain) return `~${compactCountFormat.format(use.tokens)}`
	return compactCountFormat.format(use.tokens)
}

export function spendLabel(use: {readonly cost: number; readonly costUncertain: boolean}) {
	if (use.costUncertain) return `~${usdOf(use.cost)}`
	return usdOf(use.cost)
}

export function callsLabel(calls: number) {
	return `${countFormat.format(calls)} ${calls === 1 ? 'call' : 'calls'}`
}

// A server that is not connected, or whose last discovery failed.
export function failing(server: WatchedConnection) {
	return server.status !== 'Connected' || Option.isSome(server.error)
}

// The share of the servers that are failing, 0...1.
export function failedFill(servers: Option.Option<readonly WatchedConnection[]>) {
	return pipe(
		servers,
		Option.filter(Array.isReadonlyArrayNonEmpty),
		Option.match({onNone: Function.constant(0), onSome: found => Array.countBy(found, failing) / found.length})
	)
}
