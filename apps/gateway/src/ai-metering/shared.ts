import type {AiUsageBreakdown} from './contract.ts'

// `~` marks a figure that is estimated or missing a call's cost.
export function uncertainCost(total: AiUsageBreakdown) {
	return (
		total.spendSource === 'byok' ||
		total.spendSource === 'openai' ||
		total.estimatedCalls > 0 ||
		total.unknownCostCalls > 0
	)
}
