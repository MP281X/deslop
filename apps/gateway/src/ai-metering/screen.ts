import {
	Array,
	Boolean,
	DateTime,
	Duration,
	Equal,
	Function,
	HashMap,
	Number,
	Option,
	Order,
	Record,
	Schema,
	String,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {AiApp} from '@deslop/runtime/shared/ai'
import {countOf, usdOf} from '@deslop/runtime/shared/format'
import {DateTimeUtcFromFiniteMillis, TimeFrame, timeFrameLabel} from '@deslop/runtime/shared/time'

import {GatewayReadFailure} from '#reads'

import {AiUsageWindow, Month, SpendSource} from './contract.ts'
import type {AiUsageBreakdown, AiUsageBucket} from './contract.ts'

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

export type SpendMetric = typeof SpendMetric.Type
export const SpendMetric = Schema.Literals(['Cost', 'Tokens'])
export type SpendGroup = typeof SpendGroup.Type
export const SpendGroup = Schema.Literals(['OpenCode', 'Anthropic', 'OpenAI', 'Earlier'])
export type SpendFocus = typeof SpendFocus.Type
const SpendFocus = Schema.TaggedUnion({
	App: {value: Schema.Option(AiApp)},
	Bucket: {at: DateTimeUtcFromFiniteMillis},
	Model: {value: Schema.Option(Schema.String)}
})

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
	choosingBudget: Schema.Boolean,
	spendFocus: Schema.UndefinedOr(SpendFocus),
	spendGroup: Schema.UndefinedOr(SpendGroup),
	spendMetric: SpendMetric
}
export const aiMeteringMessages = {
	AiUsage: {period: TimeFrame, result: AiUsageRead},
	BudgetCancelled: {},
	BudgetChoosing: {},
	BudgetEdited: {amount: Schema.String},
	BudgetOpened: {spendSource: SpendSource},
	BudgetSaved: {},
	SpendFocused: {focus: Schema.UndefinedOr(SpendFocus)},
	SpendGrouped: {group: SpendGroup},
	SpendMeasured: {metric: SpendMetric}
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

function bucketLabel(at: DateTime.Utc) {
	return `${DateTime.formatUtc(at, {day: 'numeric', hour: '2-digit', hourCycle: 'h23', minute: '2-digit', month: 'short'})} UTC`
}

function focusLabel(focus: SpendFocus) {
	return SpendFocus.match(focus, {
		App: choice => pipe(choice.value, Option.map(String.capitalize), Option.getOrElse(Function.constant('Unknown'))),
		Bucket: choice => bucketLabel(choice.at),
		Model: choice => Option.getOrElse(choice.value, Function.constant('Unknown'))
	})
}

function valueOf(total: ReturnType<typeof amounts>, metric: SpendMetric) {
	if (metric === 'Cost') return Option.some(total.costUsd)
	return total.tokens
}

function focusKey(focus: SpendFocus) {
	const dimension = Option.match({onNone: Function.constant('?'), onSome: (value: string) => `=${value}`})
	return SpendFocus.match(focus, {
		App: choice => `app${dimension(choice.value)}`,
		Bucket: choice => `bucket=${DateTime.toEpochMillis(choice.at)}`,
		Model: choice => `model${dimension(choice.value)}`
	})
}

function reportRows(
	rows: readonly AiUsageBucket[],
	metric: SpendMetric,
	group: (row: AiUsageBucket) => SpendFocus,
	focus?: SpendFocus
) {
	const selected = Option.getOrUndefined(Option.map(Option.fromUndefinedOr(focus), focusKey))
	return pipe(
		Array.groupBy(rows, row => focusKey(group(row))),
		Record.toEntries,
		Array.map(entry => ({choice: group(Array.headNonEmpty(entry[1])), id: entry[0], total: amounts(entry[1])})),
		// Buckets arrive oldest first; browsing the latest bucket should not require scrolling past the rest.
		entries => {
			if (Option.exists(Array.head(entries), entry => SpendFocus.isAnyOf(['Bucket'])(entry.choice))) {
				return Array.reverse(entries)
			}
			return Array.sort(
				entries,
				Order.mapInput(Order.flip(Number.Order), (entry: {total: ReturnType<typeof amounts>}) =>
					Option.getOrElse(valueOf(entry.total, metric), Function.constant(-1))
				)
			)
		},
		Array.map(entry => ({
			active: selected === entry.id,
			focus: entry.choice,
			item: {
				id: entry.id,
				line: '',
				title: focusLabel(entry.choice),
				trailing: Boolean.match(metric === 'Cost', {
					onFalse: () => tokenTotal(entry.total),
					onTrue: () => costOf(entry.total.costUsd, entry.total.costUncertain)
				})
			}
		}))
	)
}

export function spendReport(
	window: AiUsageWindow,
	period: TimeFrame,
	metric: SpendMetric,
	group?: SpendGroup,
	focus?: SpendFocus
) {
	const byGroup = Array.groupBy(window.report.series, (row: AiUsageBucket) => {
		if (Option.contains(row.provider, 'anthropic')) return 'Anthropic'
		if (Option.contains(row.provider, 'openai')) return 'OpenAI'
		if (Option.contains(row.provider, 'opencode')) return 'OpenCode'
		return 'Earlier'
	})
	const selectedGroup = pipe(
		Option.fromUndefinedOr(group),
		Option.orElse(() => Array.findFirst(SpendGroup.literals, name => byGroup[name] !== undefined)),
		Option.getOrElse(Function.constant<SpendGroup>('OpenCode'))
	)
	const source = byGroup[selectedGroup] ?? []
	const picked = Array.filter(source, row => {
		if (focus === undefined) return true
		return SpendFocus.match(focus, {
			App: choice => Equal.equals(choice.value, row.app),
			Bucket: choice => Equal.equals(choice.at, row.at),
			Model: choice => Equal.equals(choice.value, row.model)
		})
	})
	function rowsFor(dimension: SpendFocus['_tag']) {
		if (focus !== undefined && SpendFocus.isAnyOf([dimension])(focus)) return source
		return picked
	}
	const byTime = Array.groupBy(picked, row => `${DateTime.toEpochMillis(row.at)}`)
	const measured = seriesOf(window.range, at => {
		const rows = byTime[`${DateTime.toEpochMillis(at)}`]
		if (rows === undefined) return {approximate: false, value: Option.some(0)}
		const total = amounts(rows)
		return {
			approximate: Boolean.match(metric === 'Cost', {
				onFalse: () => total.tokensUncertain,
				onTrue: () => total.costUncertain
			}),
			value: valueOf(total, metric)
		}
	})
	const total = amounts(picked)
	const filter = Option.getOrUndefined(Option.map(Option.fromUndefinedOr(focus), focusLabel))
	return {
		apps: reportRows(rowsFor('App'), metric, row => SpendFocus.cases.App.make({value: row.app}), focus),
		buckets: reportRows(rowsFor('Bucket'), metric, row => SpendFocus.cases.Bucket.make({at: row.at}), focus),
		chart: {
			...usageWindow(window.range),
			empty: 'No measured totals',
			pointKey: `${period}:${selectedGroup}:${metric}:${pipe(Option.fromUndefinedOr(focus), Option.map(focusKey), Option.getOrElse(Function.constant('')))}`,
			pointLabel: metric,
			pointPrefix: Boolean.match(metric === 'Cost', {onFalse: Function.constUndefined, onTrue: Function.constant('$')}),
			readings: Option.match(valueOf(total, metric), {
				onNone: Array.empty,
				onSome: () =>
					Array.zipWith(
						bucketReadings(
							window.range,
							Array.map(measured, item => item.value)
						),
						measured,
						(reading, item) => ({...reading, approximate: item.approximate})
					)
			}),
			restarts: [],
			ruler: [bucketLabel(window.range.from), 'Current bucket (partial)'],
			summary: `${Duration.format(window.range.size)} buckets`,
			title: `${metric} · ${timeFrameLabel(period)}`,
			unit: ''
		},
		figures: [
			{label: 'Cost', value: costOf(total.costUsd, total.costUncertain)},
			{label: 'Tokens', value: tokenTotal(total)}
		],
		filter,
		group: selectedGroup,
		groups: Array.filter(SpendGroup.literals, name => name === selectedGroup || byGroup[name] !== undefined),
		hasCalls: Array.isArrayNonEmpty(picked),
		hasUsage: Array.isReadonlyArrayNonEmpty(window.report.series),
		models: reportRows(rowsFor('Model'), metric, row => SpendFocus.cases.Model.make({value: row.model}), focus)
	}
}
