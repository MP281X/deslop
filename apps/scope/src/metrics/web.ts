import {Array, Function, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import type {Html} from 'effect/ui/html'

import {ticksOf} from '@deslop/components/board'
import {READY} from '@deslop/components/panes'
import {chartCell, list, row, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'
import {compactCountFormat} from '@deslop/runtime/shared/format'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {ScopeScreen} from '#app'

import {chartBars, metricFacts, metricValue} from './screen.ts'

const ERROR = 'var(--design-error)'
const HUE = 'var(--design-accent-scope)'

type Metric = Option.Option.Value<ScopeScreen['metric']>

// A metric's detail beside or over the list: its chart over the range, its facts, then one row per label value.
export function metricDetail(h: Html.H<never>, metric: Metric, range: TimeFrame): ColumnOptions<never> {
	const value = AsyncResult.value(metric.result)
	const heading = {subtitle: metric.app, title: metric.name}
	if (Option.isNone(value)) {
		return {
			content: Function.constUndefined,
			read: {
				...READY,
				loading: AsyncResult.isInitial(metric.result),
				problem: AsyncResult.isFailure(metric.result) ? Option.some('Couldn’t load this metric') : Option.none()
			},
			...heading
		}
	}
	const chart = chartBars(value.value, HUE)
	return {
		content: () =>
			list(h, {
				columns: true,
				key: `metric:${metric.app}:${metric.name}`,
				rows: [
					chartCell(h, {
						chart: {
							down: [],
							grid: compactCountFormat.format,
							height: 'clamp(160px, 28dvh, 320px)',
							label: `${metric.name} over ${range}`,
							slots: value.value.points.length,
							ticks: ticksOf({first: value.value.first, moments: value.value.points, slot: value.value.slot}, range),
							up: chart.up,
							whole: true
						},
						total: Option.some({
							unit: '',
							value: metricValue(
								value.value.kind === 'gauge' ? value.value.latest : value.value.total,
								value.value.unit
							)
						})
					}),
					section(
						h,
						'facts',
						'',
						Array.map(metricFacts(value.value), fact =>
							row(h, {id: `fact:${fact.label}`, name: fact.label, value: fact.value})
						)
					),
					...Array.map(value.value.labels, label =>
						section(
							h,
							`label:${label.key}`,
							label.key,
							Array.map(label.values, entry =>
								row(h, {
									color: entry.failing ? ERROR : undefined,
									id: `label:${label.key}:${entry.value}`,
									name: entry.value,
									subtitle: entry.count > 0 ? `${compactCountFormat.format(entry.count)} observations` : undefined,
									value: metricValue(entry.figure, value.value.unit)
								})
							)
						)
					)
				]
			}),
		read: READY,
		...heading
	}
}
