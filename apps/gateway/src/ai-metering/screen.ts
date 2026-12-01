import {Array, Boolean, Function, HashMap, Option, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {usdOf} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {GatewayReadFailure} from '#reads'

import {AiUsageWindow} from './contract.ts'
import type {AiUsageBreakdown, SpendSource} from './contract.ts'

import type {UsageRange} from '#usage/contract.ts'
import {seriesOf} from '#usage/screen.ts'

const AiUsageRead = AsyncResult.Schema({error: GatewayReadFailure, success: AiUsageWindow})

export const aiMeteringFields = {aiUsage: AiUsageRead}
export const aiMeteringMessages = {AiUsage: {period: TimeFrame, result: AiUsageRead}}

// `~` marks a figure that is estimated or missing a call's cost.
function costOf(sum: AiUsageBreakdown) {
	return `${Boolean.match(sum.spendSource === 'byok' || sum.spendSource === 'openai' || sum.estimatedCalls > 0 || sum.unknownCostCalls > 0, {onFalse: Function.constant(''), onTrue: Function.constant('~')})}${usdOf(sum.costUsd)}`
}

export function aiSeries(report: AiUsageWindow['report'], source: SpendSource, range: UsageRange) {
	const costs = HashMap.fromIterable(
		pipe(
			report.series,
			Array.filter(bucket => bucket.spendSource === source),
			Array.map(bucket => [bucket.at, bucket.costUsd] as const)
		)
	)
	return seriesOf(range, at => pipe(costs, HashMap.get(at), Option.getOrElse(Function.constant(0))))
}

export function aiCost(report: AiUsageWindow['report'], source: SpendSource) {
	return pipe(
		report.totals,
		Array.findFirst(total => total.spendSource === source),
		Option.match({
			onNone: () => costOf({costUsd: 0, estimatedCalls: 0, spendSource: source, unknownCostCalls: 0}),
			onSome: costOf
		})
	)
}
