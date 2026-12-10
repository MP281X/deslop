import {Array, Function, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {ticksOf} from '@deslop/components/board'
import {READY} from '@deslop/components/panes'
import {kpiStrip} from '@deslop/components/web/hero'
import type {WebHost} from '@deslop/components/web/page'
import {chartCell, list, row, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'
import {compactCountFormat} from '@deslop/runtime/shared/format'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {chartBars, metricFacts, metricHeadline, metricKpis, metricValue} from './screen.ts'
import type {ScopeMetric} from './screen.ts'

const ERROR = 'var(--design-error)'
const HUE = 'var(--design-accent-scope)'

// A metric's detail beside or over the list: its chart over the range, its facts, then one row per label value.
export function metricDetail(h: WebHost, metric: ScopeMetric, range: TimeFrame): ColumnOptions<never> {
	const heading = {subtitle: metric.app, title: metric.name}
	return Option.match(AsyncResult.value(metric.result), {
		onNone: () => ({
			content: Function.constUndefined,
			read: {
				...READY,
				loading: AsyncResult.isInitial(metric.result),
				problem: AsyncResult.isFailure(metric.result) ? Option.some('Couldn’t load this metric') : Option.none()
			},
			...heading
		}),
		onSome: detail => {
			const chart = chartBars(detail, HUE)
			return {
				content: () =>
					list(h, {
						columns: true,
						key: `metric:${metric.app}:${metric.name}`,
						rows: [
							kpiStrip(h, 'kpis', metricKpis(detail)),
							chartCell(h, {
								chart: {
									down: [],
									grid: compactCountFormat.format,
									height: 'clamp(160px, 28dvh, 320px)',
									label: `${metric.name} over ${range}`,
									slots: detail.points.length,
									ticks: ticksOf({first: detail.first, moments: detail.points, slot: detail.slot}, range),
									up: chart.up,
									whole: true
								},
								total: Option.some({unit: '', value: metricHeadline(detail)})
							}),
							section(
								h,
								'facts',
								'',
								Array.map(metricFacts(detail), fact =>
									row(h, {id: `fact:${fact.label}`, name: fact.label, value: fact.value})
								)
							),
							...Array.map(detail.labels, label =>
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
											value: metricValue(entry.figure, detail.unit)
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
	})
}
