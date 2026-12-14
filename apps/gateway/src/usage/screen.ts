import {Array, Boolean, DateTime, Function, Number, Option, Order, Record, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {compactCountFormat, countFormat, figureText, inZone, usdFigure} from '@deslop/components/format'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {blockingFailure, isDeniedCause, needsSignInCause} from '@deslop/runtime/client/live-stream'

import type {UsageRange} from './contract.ts'

import {AiUsageBucket} from '#ai-metering/contract.ts'
import type {AiUsageWindow} from '#ai-metering/contract.ts'
import type {AiProvider} from '#ai-proxy/contract.ts'
import type {McpUsageBucket, McpUsageWindow, ServerId} from '#connections/contract.ts'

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

// What one app or one model spent and counted over a span.
export type Part = {readonly name: string; readonly use: KeyUse}

// Sums the figures; a total is uncertain when any part is.
const KeyUseSum = Struct.makeReducer<KeyUse>({
	cost: Number.ReducerSum,
	costUncertain: Boolean.ReducerOr,
	missing: Number.ReducerSum,
	tokens: Number.ReducerSum,
	tokensUncertain: Boolean.ReducerOr
})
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

function partsOf(buckets: readonly AiUsageBucket[], name: (bucket: AiUsageBucket) => Option.Option<string>) {
	return pipe(
		Array.flatMap(buckets, bucket => Option.toArray(Option.map(name(bucket), found => ({bucket, name: found})))),
		Array.groupBy(Struct.get('name')),
		Record.toEntries,
		Array.map(entry => ({name: entry[0], use: useOf(Array.map(entry[1], Struct.get('bucket')))}) satisfies Part),
		Array.sortWith(Struct.get('name'), Order.String)
	)
}

export function spendLabel(use: KeyUse, digits = 2) {
	if (use.missing > 0 && use.cost === 0) return '~Unknown'
	// Grouping the same calls by slot or by app introduces sub-nanodollar roundoff at half cents.
	const amount = figureText(
		usdFigure(use.cost < 10 ** -digits ? use.cost : pipe(use.cost, Number.round(10), Number.round(digits)), digits)
	)
	return use.costUncertain ? `~${amount}` : amount
}

export type Interval = {readonly id: string; readonly name: string; readonly value: string}
// The report sets the interval boundaries. Only intervals with activity get a row.
function interval(at: DateTime.Utc, range: UsageRange) {
	const end = DateTime.addDuration(at, range.size)
	return {
		id: String.String(DateTime.toEpochMillis(at)),
		name: `${inZone(at, 'weekday')} · ${inZone(at, 'minute')}–${inZone(end, 'minute')}`
	}
}

export function spendOf(usage: AiUsageWindow, provider: Option.Option<AiProvider> = Option.none()) {
	const rows = Array.filter(usage.report.series, row =>
		Option.match(provider, {onNone: Function.constTrue, onSome: found => Option.contains(row.provider, found)})
	)
	return {
		apps: partsOf(rows, row => row.app),
		intervals: pipe(
			rows,
			Array.groupBy(row => String.String(DateTime.toEpochMillis(row.at))),
			Record.values,
			Array.sortWith(group => group[0].at, DateTime.Order),
			Array.map(group => ({...interval(group[0].at, usage.range), value: spendLabel(useOf(group), 3)}))
		),
		models: partsOf(rows, row => row.model),
		total: useOf(rows)
	}
}

export function callsOf(usage: McpUsageWindow, id: ServerId) {
	const rows = pipe(
		usage.report,
		Array.findFirst(server => server.id === id),
		Option.match({onNone: Array.empty<McpUsageBucket>, onSome: server => server.series})
	)
	return {
		intervals: pipe(
			rows,
			Array.filter(row => row.calls > 0),
			Array.sortWith(Struct.get('at'), DateTime.Order),
			Array.map(row => ({...interval(row.at, usage.range), value: countFormat.format(row.calls)}))
		),
		total: countFormat.format(Number.sumAll(Array.map(rows, Struct.get('calls'))))
	}
}

// A token count, compacted; `~` marks one that leaves out calls whose count nobody reported.
export function tokensLabel(use: {readonly tokens: number; readonly tokensUncertain: boolean}) {
	if (use.tokensUncertain) return `~${compactCountFormat.format(use.tokens)}`
	return compactCountFormat.format(use.tokens)
}

export function spendSummary(use: KeyUse) {
	const estimated = use.costUncertain ? ' estimated' : ''
	const estimate = use.missing > 0 ? ` · ${use.missing} incomplete` : estimated
	return `${spendLabel(use)}${estimate} · ${tokensLabel(use)} tokens`
}
