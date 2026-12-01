import {Array, Option} from 'effect'

import {sectionRows} from '@deslop/components/components'
import type {Components} from '@deslop/components/components'
import {styles} from '@deslop/components/styles'

import type {GatewayScreen} from '#app'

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

function chart<H, C, S>(host: H, ui: Components<H, C, S>, report: Report) {
	if (!report.hasCalls) return ui.notice(host, 'No matching AI calls')
	return ui.history(host, report.chart)
}

export function spendReportView<H, C, S>(host: H, spend: GatewayScreen['aiUsage'], ui: Components<H, C, S>) {
	if (spend.report === undefined || !spend.report.hasUsage) return []
	return [
		...sectionRows(host, ui, 'spend-report', 'AI spend', [
			ui.view(host, {key: 'spend-controls', style: REPORT}, [
				choices(
					host,
					ui,
					'provider',
					spend.report.groups,
					spend.report.group,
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
				ui.figures(host, spend.report.figures),
				...Option.toArray(
					Option.map(Option.fromUndefinedOr(spend.report.filter), filter =>
						ui.view(host, {key: 'spend-filter', style: CONTROLS}, [
							ui.button(host, {
								description: `Clear filter: ${filter}`,
								label: 'Clear',
								press: (el, event) => spend.focus(el, event, undefined)
							})
						])
					)
				)
			]),
			chart(host, ui, spend.report)
		]),
		...breakdown(host, spend, ui, 'By app', spend.report.apps),
		...breakdown(host, spend, ui, 'By model', spend.report.models),
		...breakdown(host, spend, ui, 'By time', spend.report.buckets)
	]
}
