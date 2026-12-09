import {Array, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {momentLabel, ticksOf} from '@deslop/components/board'
import type {SFSymbol} from '@deslop/components/model'
import {system} from '@deslop/components/native/grouped'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import {chartCell, list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {READY} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {compactCountFormat} from '@deslop/runtime/shared/format'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {ScopeScreen} from '#app'

import {chartBars, metricFacts, metricValue} from './screen.ts'

type Metric = Option.Option.Value<ScopeScreen['metric']>

// A metric's detail on the iPhone: its chart over the range, its facts, then one row per label value.
export function metricDetail(h: PhoneHost, metric: Metric, range: TimeFrame, scheme: Scheme): ColumnOptions<never> {
	const palette = palettes[scheme]
	const value = AsyncResult.value(metric.result)
	const heading = {subtitle: metric.app, title: metric.name}
	if (Option.isNone(value)) {
		return {
			content: () =>
				AsyncResult.isFailure(metric.result)
					? system
							.Unavailable<never>()
							.prop('title', 'Couldn’t Load This Metric')
							.prop('systemImage', 'exclamationmark.triangle' as SFSymbol)
					: system
							.Unavailable<never>()
							.prop('title', 'Loading Metric')
							.prop('systemImage', 'chart.bar' as SFSymbol),
			read: {...READY, loading: AsyncResult.isInitial(metric.result), problem: Option.none()},
			...heading
		}
	}
	const detail = value.value
	const chart = chartBars(detail, palette.accent.scope)
	return {
		content: () =>
			BoardState(h, {
				key: `metric:${metric.app}:${metric.name}`,
				props: {first: detail.first, span: Option.some(range)},
				view: state =>
					list<never>(system, {
						key: `metric:${metric.app}:${metric.name}`,
						rows: [
							chartCell<never>(system, {
								chart: {
									down: [],
									readouts: Array.makeBy(detail.points.length, index => momentLabel(detail, range, index)),
									slots: detail.points.length,
									span: range,
									ticks: ticksOf({first: detail.first, moments: detail.points, slot: detail.slot}, range),
									up: chart.up,
									whole: true
								},
								height: 150,
								pick: state.pick,
								total: Option.some({
									unit: '',
									value: metricValue(detail.kind === 'gauge' ? detail.latest : detail.total, detail.unit)
								})
							}),
							section<never>(
								system,
								'facts',
								'',
								Array.map(metricFacts(detail), fact =>
									row<never>(system, {id: `fact:${fact.label}`, name: fact.label, value: fact.value})
								)
							),
							...Array.map(detail.labels, label =>
								section<never>(
									system,
									`label:${label.key}`,
									label.key,
									Array.map(label.values, entry =>
										row<never>(system, {
											color: entry.failing ? palette.error : undefined,
											id: `label:${label.key}:${entry.value}`,
											name: entry.value,
											subtitle: entry.count > 0 ? `${compactCountFormat.format(entry.count)} observations` : undefined,
											value: metricValue(entry.figure, detail.unit)
										})
									)
								)
							)
						]
					})
			}),
		read: READY,
		...heading
	}
}
