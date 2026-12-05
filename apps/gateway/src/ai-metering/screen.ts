import {Array, Boolean, DateTime, Function, HashMap, Number, Option, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {countOf, usdOf} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {GatewayReadFailure} from '#reads'

import {AiUsageWindow, Month, SpendSource} from './contract.ts'
import type {AiKeyUsageWindow, AiUsageBucket} from './contract.ts'
import {uncertainCost} from './shared.ts'

import type {AiProvider} from '#ai-proxy/contract.ts'
import {providerName} from '#ai-proxy/screen.ts'
import {bucketReadings, chartRuler, seriesOf, usageWindow} from '#usage/screen.ts'

const PAYERS = {
	balance: 'OpenCode balance',
	byok: 'BYOK',
	free: 'Free',
	go: 'Go',
	'go-plus': 'Go Plus',
	openai: 'OpenAI'
} satisfies Record<SpendSource, string>

const AiUsageRead = AsyncResult.Schema({error: GatewayReadFailure, success: AiUsageWindow})

export const aiMeteringFields = {
	aiUsage: AiUsageRead,
	budget: Schema.UndefinedOr(
		Schema.Struct({
			amount: Schema.String,
			error: Schema.optional(Schema.String),
			month: Month,
			spendSource: SpendSource
		})
	),
	choosingBudget: Schema.Boolean
}
export const aiMeteringMessages = {
	AiUsage: {period: TimeFrame, result: AiUsageRead},
	BudgetCancelled: {},
	BudgetChoosing: {},
	BudgetEdited: {amount: Schema.String},
	BudgetOpened: {spendSource: SpendSource},
	BudgetSaved: {}
}

function costOf(value: number, uncertain: boolean) {
	if (uncertain) return `~${usdOf(value)}`
	return usdOf(value)
}

// A count of calls, whichever grammar the amount needs.
function costNote(count: number, one: string, many: string) {
	return pipe(
		count,
		Option.liftPredicate(value => value > 0),
		Option.map(value => `${countOf(value)} ${Boolean.match(value === 1, {onFalse: () => many, onTrue: () => one})}`)
	)
}

export function payerName(payer: SpendSource) {
	return PAYERS[payer]
}

export function monthBudgets(window: AiUsageWindow) {
	return Array.map(SpendSource.literals, payer => {
		const total = Option.getOrUndefined(Array.findFirst(window.report.budgets, row => row.spendSource === payer))
		const amount = Option.getOrUndefined(total?.amount ?? Option.none())
		const spent = total?.costUsd ?? 0
		const uncertain = total !== undefined && uncertainCost(total)
		return {
			item: {
				id: payer,
				line: `${costOf(spent, uncertain)} spent${Boolean.match(amount === undefined, {onFalse: () => ` of ${usdOf(amount ?? 0)}`, onTrue: Function.constant('')})}`,
				title: payerName(payer),
				trailing: Option.match(total?.amount ?? Option.none(), {
					onNone: Function.constant('Set budget'),
					onSome: limit => {
						if (spent > limit) return `${costOf(spent - limit, uncertain)} over`
						return `${costOf(limit - spent, uncertain)} left`
					}
				})
			},
			listed: total !== undefined,
			payer
		}
	})
}

export function payerRows(window: AiUsageWindow) {
	const costs = Array.reduce(
		window.report.series,
		HashMap.empty<readonly [SpendSource, DateTime.Utc], number>(),
		(map, bucket) =>
			HashMap.modifyAt(map, [bucket.spendSource, bucket.at], previous =>
				Option.some(Option.getOrElse(previous, Function.constant(0)) + bucket.costUsd)
			)
	)
	return Array.map(window.report.totals, total => {
		const values = seriesOf(window.range, at =>
			Option.some(pipe(costs, HashMap.get([total.spendSource, at]), Option.getOrElse(Function.constant(0))))
		)
		return {
			item: {
				id: total.spendSource,
				line: Array.join(
					Array.getSomes([
						costNote(total.estimatedCalls, 'estimated call', 'estimated calls'),
						costNote(total.unknownCostCalls, 'call with missing cost', 'calls with missing cost')
					]),
					' · '
				),
				title: payerName(total.spendSource),
				trailing: costOf(total.costUsd, uncertainCost(total))
			},
			...usageWindow(window.range),
			readings: bucketReadings(window.range, values)
		}
	})
}

function amounts(rows: readonly AiUsageBucket[]) {
	const tokens = Array.getSomes(Array.map(rows, row => row.tokens))
	return {
		costUncertain: Array.some(rows, uncertainCost),
		costUsd: Number.sumAll(Array.map(rows, row => row.costUsd)),
		tokens: Option.liftPredicate(Number.sumAll(tokens), () => Array.isArrayNonEmpty(tokens)),
		tokensUncertain: Array.some(rows, row => row.unknownTokenRows > 0)
	}
}

function tokenTotal(total: ReturnType<typeof amounts>) {
	return Option.match(total.tokens, {
		onNone: Function.constant('Unknown'),
		onSome: value => {
			if (total.tokensUncertain) return `~${countOf(value)}`
			return countOf(value)
		}
	})
}

export function providerTotals(window: AiUsageWindow) {
	const grouped = Array.groupBy(window.report.series, row =>
		Option.getOrElse(row.provider, Function.constant('earlier'))
	)
	return Array.getSomes(
		Array.map(['openai', 'anthropic', 'opencode', 'earlier'] as const, id =>
			Option.map(Option.fromUndefinedOr(grouped[id]), rows => {
				const total = amounts(rows)
				const provider = Option.liftPredicate(id, (value): value is AiProvider => value !== 'earlier')
				const title = pipe(provider, Option.map(providerName), Option.getOrElse(Function.constant('Earlier')))
				return {
					cost: costOf(total.costUsd, total.costUncertain),
					id,
					provider: Option.getOrUndefined(provider),
					title,
					tokens: tokenTotal(total)
				}
			})
		)
	)
}

export function keyChart(window: AiKeyUsageWindow, period: TimeFrame) {
	const total = amounts(window.report.series)
	const hasMeasuredCost = Array.some(window.report.series, row => row.costUsd > 0 || row.unknownCostCalls === 0)
	const byTime = Array.groupBy(window.report.series, row => `${DateTime.toEpochMillis(row.at)}`)
	const buckets = seriesOf(window.range, at => {
		const rows = byTime[`${DateTime.toEpochMillis(at)}`] ?? []
		return {...amounts(rows), missingCost: Array.some(rows, row => row.unknownCostCalls > 0)}
	})
	// Idle buckets are observed zero spend; an incomplete bucket breaks the line on both sides.
	const costReadings = bucketReadings(
		window.range,
		Array.map(buckets, bucket => Option.liftPredicate(bucket.costUsd, cost => cost > 0 || !bucket.missingCost))
	)
	const peak = Array.reduce(costReadings, 0, (max, reading) =>
		Number.max(max, Option.getOrElse(reading.value, Function.constant(0)))
	)
	const windowRange = usageWindow(window.range)
	const ruler = chartRuler(period, window.range)
	return {
		cost: {
			...windowRange,
			empty: 'No measured cost',
			// Dollars keep their own peak; an all-zero series still reads in cents.
			max: Number.max(peak, 0.04),
			pointKey: `key:${period}:cost`,
			pointLabel: 'Cost',
			pointPrefix: '$',
			// An unmeasured cost shows the empty chart, never a flat zero from empty buckets.
			readings: Boolean.match(hasMeasuredCost, {
				onFalse: Array.empty,
				onTrue: () =>
					Array.zipWith(costReadings, buckets, (reading, bucket) => ({...reading, approximate: bucket.costUncertain}))
			}),
			restarts: [],
			ruler,
			summary: Boolean.match(hasMeasuredCost, {
				onFalse: Function.constant('Unknown'),
				onTrue: () => costOf(total.costUsd, total.costUncertain)
			}),
			title: 'Cost',
			unit: ''
		},
		hasCalls: Array.isReadonlyArrayNonEmpty(window.report.series),
		key: window.report.key,
		tokens: {
			...windowRange,
			empty: 'No tokens',
			pointKey: `key:${period}:tokens`,
			pointLabel: 'Tokens',
			readings: bucketReadings(
				window.range,
				Array.map(buckets, bucket => bucket.tokens)
			),
			restarts: [],
			ruler,
			summary: tokenTotal(total),
			title: 'Tokens',
			unit: ''
		}
	}
}
