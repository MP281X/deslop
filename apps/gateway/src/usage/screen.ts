import {Array, DateTime, Duration, Function, Number, Option, Order, Record, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {bars} from '@deslop/components/board'
import {usdOf} from '@deslop/components/format'
import type {PaneRead} from '@deslop/components/panes'
import {blockingFailure, isDeniedCause, needsSignInCause} from '@deslop/runtime/client/live-stream'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {AiUsageBucket, AiUsageWindow} from '#ai-metering/contract.ts'
import {uncertainCost} from '#ai-metering/shared.ts'
import type {AiKeyItem, AiProvider} from '#ai-proxy/contract.ts'
import {PROVIDER_ORDER} from '#ai-proxy/screen.ts'
import type {McpUsageServer, McpUsageWindow, ServerId, WatchedConnection} from '#connections/contract.ts'

// A slot holds this many of a range's buckets: the buckets of a day or a week would crowd a chart.
const MERGED: Readonly<Record<TimeFrame, number>> = {'1h': 1, '7d': 3, '10m': 1, '24h': 4, '30d': 1}
const NONE: KeyUse = {cost: 0, costUncertain: false, tokens: 0}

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

// What keeps a detail from saying its item is missing: the first list it is looked up in that failed, with Retry where asking again can help, else one still on its way.
export function lookupRead(lists: readonly PaneRead[]) {
	return pipe(
		Array.findFirst(lists, list => Option.isSome(list.problem)),
		Option.orElse(() => Array.findFirst(lists, list => list.loading)),
		Option.map(list => ({loading: list.loading, problem: list.problem, retry: list.retry}) satisfies PaneRead)
	)
}

export type KeyUse = {readonly cost: number; readonly costUncertain: boolean; readonly tokens: number}

// One slot's readings: what each key spent and counted, what calls no known key made, and each server's calls.
export type Moment = {
	readonly calls: Readonly<Record<string, number>>
	readonly earlier: number
	readonly keys: Readonly<Record<string, KeyUse>>
}

export type Board = {
	// The slot number of index 0: slots are calendar boundaries, so a moment keeps its number as the window slides.
	readonly first: number
	readonly keys: readonly AiProvider[]
	readonly length: number
	readonly moments: readonly Moment[]
	readonly servers: readonly ServerId[]
	// One slot's length in milliseconds.
	readonly slot: number
	readonly tokens: number
}

function tokensIn(moment: Moment) {
	return moment.earlier + Number.sumAll(Array.map(Record.values(moment.keys), use => use.tokens))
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
				tokens: Number.sumAll(Array.map(entries, entry => Option.getOrElse(entry.row.tokens, Function.constant(0))))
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
			return {
				first,
				keys: Array.filter(PROVIDER_ORDER, provider => Record.has(named, provider) || Record.has(seen, provider)),
				length,
				moments,
				servers: pipe(
					Option.match(reads.servers, {
						onNone: () => Array.map(report, server => server.id),
						onSome: servers => Array.map(servers, server => server.id)
					}),
					Array.dedupe,
					Array.sort(Order.String)
				),
				slot: slotMillis,
				tokens: Array.reduce(moments, 0, (peak, moment) => Number.max(peak, tokensIn(moment)))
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
			tokens: sum.tokens + use.tokens
		} satisfies KeyUse
	})
}

export function callsOver(board: Board, span: readonly number[], id: ServerId) {
	return Number.sumAll(Array.map(span, at => board.moments[at]?.calls[id] ?? 0))
}

export function tokensOver(board: Board, span: readonly number[]) {
	return pipe(
		span,
		Array.map(at => Option.fromUndefinedOr(board.moments[at])),
		Array.getSomes,
		Array.map(tokensIn),
		Number.sumAll
	)
}

// The bars of the home's tokens and of each key's and server's own, all on one scale per kind.
export function barsOf(board: Board, color: string) {
	const keyMost = Array.reduce(board.moments, 1e-6, (peak, moment) =>
		Array.reduce(board.keys, peak, (most, provider) => Number.max(most, moment.keys[provider]?.tokens ?? 0))
	)
	const callsMost = Array.reduce(board.moments, 1e-6, (peak, moment) =>
		Array.reduce(board.servers, peak, (most, id) => Number.max(most, moment.calls[id] ?? 0))
	)
	return {
		keys: Record.fromIterableWith(board.keys, provider => [
			provider,
			Array.flatMap(board.moments, (moment, at) =>
				bars(at, [{color, value: moment.keys[provider]?.tokens ?? 0}], keyMost)
			)
		]),
		servers: Record.fromIterableWith(board.servers, id => [
			id,
			Array.flatMap(board.moments, (moment, at) => bars(at, [{color, value: moment.calls[id] ?? 0}], callsMost))
		]),
		up: Array.flatMap(board.moments, (moment, at) =>
			bars(at, [{color, value: tokensIn(moment)}], Number.max(1, board.tokens))
		)
	}
}

export function spendLabel(use: {readonly cost: number; readonly costUncertain: boolean}) {
	if (use.costUncertain) return `~${usdOf(use.cost)}`
	return usdOf(use.cost)
}
