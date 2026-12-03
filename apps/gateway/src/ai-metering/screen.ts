import {Array, Boolean, DateTime, Function, HashMap, Number, Option, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {axisPosition, historyPoints, PERCENT, pointReadout} from '@deslop/components/chart'
import {countOf, usdOf} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {GatewayReadFailure} from '#reads'

import {AiUsageWindow, Month, SpendSource} from './contract.ts'
import type {AiKeyUsageWindow, AiUsageBreakdown, AiUsageBucket} from './contract.ts'

import {providerName} from '#ai-proxy/screen.ts'
import {bucketReadings, seriesOf, usageWindow} from '#usage/screen.ts'

const PAYERS = {
	balance: 'Zen balance',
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

// `~` marks a figure that is estimated or missing a call's cost.
function uncertainCost(total: AiUsageBreakdown) {
	return (
		total.spendSource === 'byok' ||
		total.spendSource === 'openai' ||
		total.estimatedCalls > 0 ||
		total.unknownCostCalls > 0
	)
}

function costOf(value: number, uncertain: boolean) {
	if (uncertain) return `~${usdOf(value)}`
	return usdOf(value)
}

function costNote(count: number, label: string) {
	return pipe(
		count,
		Option.liftPredicate(value => value > 0),
		Option.map(value => `${countOf(value)} ${label}`)
	)
}

export function payerName(payer: SpendSource) {
	if (payer === 'balance') return 'OpenCode balance'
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
					onSome: limit => `${costOf(limit - spent, uncertain)} left`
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
						costNote(total.estimatedCalls, 'estimated'),
						costNote(total.unknownCostCalls, 'missing cost')
					]),
					' · '
				),
				title: PAYERS[total.spendSource],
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
				const title = pipe(
					Option.liftPredicate(id, value => value !== 'earlier'),
					Option.map(providerName),
					Option.getOrElse(Function.constant('Earlier'))
				)
				return {cost: costOf(total.costUsd, total.costUncertain), id, title, tokens: tokenTotal(total)}
			})
		)
	)
}

function costPlot(options: Parameters<typeof historyPoints>[0], missing: readonly boolean[]) {
	const peak = Array.reduce(options.readings, 0, (max, reading) =>
		Number.max(max, Option.getOrElse(reading.value, Function.constant(0)))
	)
	const span = Boolean.match(peak > 0, {onFalse: Function.constant(1), onTrue: () => peak})
	// Idle buckets are observed zero spend; an incomplete bucket breaks the line on both sides.
	const positions = Array.map(options.readings, (reading, index) => {
		const left = axisPosition(reading.from, options.now, options.duration)
		const right = axisPosition(reading.time, options.now, options.duration)
		return {
			complete: missing[index] === false,
			point: Option.getOrUndefined(
				pipe(
					reading.value,
					Option.filter(() => right > left),
					Option.map(value => ({x: (left + right) / 2, y: PERCENT * (1 - value / span)}))
				)
			)
		}
	})
	const lines = Array.flatMap(positions, (position, index) => {
		const previous = positions[index - 1]
		if (
			!position.complete ||
			position.point === undefined ||
			previous?.complete !== true ||
			previous.point === undefined
		) {
			return []
		}
		return [{from: previous.point, to: position.point}]
	})
	return {
		dots: Array.getSomes(
			Array.map(positions, position =>
				Option.filter(Option.fromUndefinedOr(position.point), value => value.y < PERCENT)
			)
		),
		key: options.pointKey,
		lines,
		max: Boolean.match(peak > 0, {onFalse: Function.constant(''), onTrue: () => usdOf(peak)}),
		points: Array.map(historyPoints(options), point => ({
			...point,
			left: Option.match(Option.fromUndefinedOr(point.span), {
				onNone: () => point.left,
				onSome: interval => (interval.left + interval.right) / 2
			})
		})),
		ruler: options.ruler,
		scale: span,
		summary: options.summary,
		zero: usdOf(0)
	}
}

export function keyChart(window: AiKeyUsageWindow, period: TimeFrame) {
	const total = amounts(window.report.series)
	const hasMeasuredCost = Array.some(window.report.series, row => row.costUsd > 0 || row.unknownCostCalls === 0)
	const byTime = Array.groupBy(window.report.series, row => `${DateTime.toEpochMillis(row.at)}`)
	const buckets = seriesOf(window.range, at => {
		const rows = byTime[`${DateTime.toEpochMillis(at)}`] ?? []
		return {...amounts(rows), missingCost: Array.some(rows, row => row.unknownCostCalls > 0)}
	})
	const readings = bucketReadings(
		window.range,
		Array.map(buckets, bucket => Option.liftPredicate(bucket.costUsd, cost => cost > 0 || !bucket.missingCost))
	)
	return {
		cost: costPlot(
			{
				...usageWindow(window.range),
				empty: 'No measured cost',
				pointKey: `key:${period}:cost`,
				pointLabel: 'Cost',
				pointPrefix: '$',
				readings: Array.zipWith(readings, buckets, (reading, bucket) => ({
					...reading,
					approximate: bucket.costUncertain
				})),
				restarts: [],
				ruler: [DateTime.formatUtc(window.range.from, {day: 'numeric', month: 'short'}), 'Now'],
				summary: Boolean.match(hasMeasuredCost, {
					onFalse: Function.constant('Unknown'),
					onTrue: () => costOf(total.costUsd, total.costUncertain)
				}),
				title: 'Cost',
				unit: ''
			},
			Array.map(buckets, bucket => bucket.missingCost)
		),
		hasCalls: Array.isReadonlyArrayNonEmpty(window.report.series),
		hasMeasuredCost,
		key: window.report.key,
		tokens: {label: tokenTotal(total), values: Array.map(buckets, row => row.tokens)}
	}
}

export type KeyCost = ReturnType<typeof costPlot>

export function costReadout(point: Parameters<typeof pointReadout>[0], chart: KeyCost) {
	const readout = pointReadout(point, chart.scale)
	return `${readout.time} · ${Array.join(readout.values, ', ')}`
}
