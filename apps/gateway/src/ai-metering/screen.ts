import {Array, Function, HashMap, Option, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {countOf, usdOf} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {GatewayReadFailure} from '#reads'

import {AiUsageWindow} from './contract.ts'
import type {AiUsageBreakdown, SpendSource} from './contract.ts'

import {bucketReadings, seriesOf} from '#usage/screen.ts'

const PAYERS = {
	balance: 'Zen balance',
	byok: 'BYOK',
	free: 'Free',
	go: 'Go',
	'go-plus': 'Go Plus',
	openai: 'OpenAI'
} satisfies Record<SpendSource, string>

const AiUsageRead = AsyncResult.Schema({error: GatewayReadFailure, success: AiUsageWindow})

export const aiMeteringFields = {aiUsage: AiUsageRead}
export const aiMeteringMessages = {AiUsage: {period: TimeFrame, result: AiUsageRead}}

// `~` marks a figure that is estimated or missing a call's cost.
function costOf(sum: AiUsageBreakdown) {
	if (
		sum.spendSource === 'byok' ||
		sum.spendSource === 'openai' ||
		sum.estimatedCalls > 0 ||
		sum.unknownCostCalls > 0
	) {
		return `~${usdOf(sum.costUsd)}`
	}
	return usdOf(sum.costUsd)
}

function costNote(count: number, label: string) {
	return pipe(
		count,
		Option.liftPredicate(value => value > 0),
		Option.map(value => `${countOf(value)} ${label}`)
	)
}

export function payerRows(window: AiUsageWindow) {
	const costs = pipe(
		window.report.series,
		Array.map(bucket => [[bucket.spendSource, bucket.at] as const, bucket.costUsd] as const),
		HashMap.fromIterable
	)
	return Array.map(window.report.totals, sum => {
		const values = seriesOf(window.range, at =>
			pipe(costs, HashMap.get([sum.spendSource, at]), Option.getOrElse(Function.constant(0)))
		)
		return {
			item: {
				id: sum.spendSource,
				line: Array.join(
					Array.getSomes([costNote(sum.estimatedCalls, 'estimated'), costNote(sum.unknownCostCalls, 'missing cost')]),
					' · '
				),
				title: PAYERS[sum.spendSource],
				trailing: costOf(sum)
			},
			readings: bucketReadings(window.range, values)
		}
	})
}
