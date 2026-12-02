import {Array, Boolean, Option} from 'effect'

import {sectionRows} from '@deslop/components/components'
import type {Components} from '@deslop/components/components'
import {styles} from '@deslop/components/styles'

import type {GatewayScreen} from '#app'
import type {GatewayUi} from '#view'

import {SpendMetric} from './screen.ts'

const CONTROLS = {display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: 4} as const
const REPORT = {...styles.rows, display: 'flex', flexDirection: 'column', gap: 8} as const

type Spend = GatewayScreen['aiUsage']
type Report = NonNullable<Spend['report']>

function choices<H, C, S, A extends string>(
	host: H,
	ui: Components<H, C, S>,
	key: string,
	items: readonly A[],
	selected: A,
	press: (item: A) => Parameters<Components<H, C, S>['button']>[1]['press']
) {
	return ui.view(
		host,
		{key, style: CONTROLS},
		Array.map(items, item => ui.button(host, {disabled: item === selected, key: item, label: item, press: press(item)}))
	)
}

function breakdown<H, C, S>(host: H, spend: Spend, ui: Components<H, C, S>, title: string, rows: Report['apps']) {
	return sectionRows(
		host,
		ui,
		title,
		title,
		Array.map(rows, row =>
			ui.row(host, {
				active: row.active,
				item: row.item,
				select: (el, event) =>
					spend.focus(el, event, Option.getOrUndefined(Option.liftPredicate(row.focus, () => !row.active)))
			})
		)
	)
}

export function spendReportView<H, C, S>(host: H, spend: GatewayScreen['aiUsage'], ui: GatewayUi<H, C, S>) {
	const report = spend.report
	if (report === undefined || !report.hasUsage) return []
	const reset = Option.toArray(
		Option.map(Option.fromUndefinedOr(report.filter), filter =>
			ui.view(host, {key: 'spend-filter', style: CONTROLS}, [
				ui.button(host, {
					description: `Clear filter: ${filter}`,
					label: 'Clear',
					press: (el, event) => spend.focus(el, event, undefined)
				})
			])
		)
	)
	const chart = Boolean.match(report.hasCalls, {
		onFalse: () => ui.notice(host, 'No matching AI calls'),
		onTrue: () =>
			ui.history(host, {
				...report.chart,
				ruler: Boolean.match(ui.spendPicker === undefined, {
					onFalse: () => [report.chart.ruler[0] ?? '', 'Now · partial'],
					onTrue: () => report.chart.ruler
				})
			})
	})
	return [
		...Option.match(Option.fromUndefinedOr(ui.spendPicker), {
			onNone: () =>
				sectionRows(host, ui, 'spend-report', 'AI spend', [
					ui.view(host, {key: 'spend-controls', style: REPORT}, [
						choices(
							host,
							ui,
							'provider',
							report.groups,
							report.group,
							group => (el, event) => spend.grouped(el, event, group)
						),
						choices(
							host,
							ui,
							'measure',
							SpendMetric.literals,
							spend.metric,
							metric => (el, event) => spend.measure(el, event, metric)
						),
						ui.figures(host, report.figures),
						...reset
					]),
					chart
				]),
			onSome: picker => [
				picker(report.groups, 'Provider', report.group, false),
				ui.view(host, {key: 'spend-total'}, [
					ui.text(host, {...styles.figure, fontSize: 32, fontWeight: '700'}, report.figures[0]?.value ?? ''),
					ui.caption(host, `${report.figures[1]?.value ?? 'Unknown'} tokens`),
					...reset
				]),
				chart,
				picker(SpendMetric.literals, 'Measure', spend.metric, true)
			]
		}),
		...breakdown(host, spend, ui, 'By app', report.apps),
		...breakdown(host, spend, ui, 'By model', report.models),
		...breakdown(host, spend, ui, 'By time', report.buckets)
	]
}
