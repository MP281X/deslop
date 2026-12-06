import {Array, Boolean, DateTime, Function, Number, Option, Order, Record, Schema} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {countOf, usdOf} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {GatewayReadFailure} from '#reads'

import {AiUsageWindow} from './contract.ts'
import type {SpendSource, AiKeyUsageWindow, AiUsageBucket} from './contract.ts'
import {uncertainCost} from './shared.ts'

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

export const aiMeteringFields = {aiUsage: AiUsageRead}
export const aiMeteringMessages = {AiUsage: {period: TimeFrame, result: AiUsageRead}}

function costOf(value: number, uncertain: boolean) {
	if (uncertain) return `~${usdOf(value)}`
	return usdOf(value)
}

export function payerName(payer: SpendSource) {
	return PAYERS[payer]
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

export type SpendKind = typeof SpendKind.Type
const SpendKind = Schema.Literals(['app', 'model', 'payer'])

// The symbol each kind of spend row wears in place of a logo.
export const SPEND_SYMBOLS = {
	app: 'desktopcomputer',
	model: 'cube.fill',
	payer: 'rectangle.on.rectangle'
} satisfies Record<SpendKind, string>

// The buckets of one kind that name a value, grouped by it.
function groupedBy(
	kind: SpendKind,
	series: readonly AiUsageBucket[],
	keyOf: (row: AiUsageBucket) => Option.Option<{readonly id: string; readonly name: string}>
) {
	return Array.map(
		Record.values(
			Array.groupBy(
				Array.getSomes(Array.map(series, row => Option.map(keyOf(row), key => ({key, row})))),
				entry => entry.key.id
			)
		),
		entries => {
			const total = amounts(Array.map(entries, entry => entry.row))
			return {
				cost: costOf(total.costUsd, total.costUncertain),
				costUsd: total.costUsd,
				id: `${kind}:${Array.headNonEmpty(entries).key.id}`,
				kind,
				name: Array.headNonEmpty(entries).key.name
			}
		}
	)
}

// What the range cost by payer, by app and by model, the largest first, from the same buckets the board draws.
export function spendRows(window: AiUsageWindow) {
	return Array.sort(
		[
			...groupedBy('payer', window.report.series, row =>
				Option.some({id: row.spendSource, name: payerName(row.spendSource)})
			),
			...groupedBy('app', window.report.series, row => Option.map(row.app, app => ({id: app, name: app}))),
			...groupedBy('model', window.report.series, row => Option.map(row.model, model => ({id: model, name: model})))
		],
		Order.flip(Order.mapInput(Order.Number, (row: {readonly costUsd: number}) => row.costUsd))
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
			summary: Option.match(total.tokens, {
				onNone: Function.constant('Unknown'),
				onSome: value => {
					if (total.tokensUncertain) return `~${countOf(value)}`
					return countOf(value)
				}
			}),
			title: 'Tokens',
			unit: ''
		}
	}
}
