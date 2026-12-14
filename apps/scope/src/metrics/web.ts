import {String, Array, Function, Option, Predicate} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {ticksOf} from '@deslop/components/board'
import {compactCountFormat, countPart, shortHash} from '@deslop/components/format'
import type {Press} from '@deslop/components/model'
import {colors} from '@deslop/components/styles'
import {kpiStrip} from '@deslop/components/web/hero'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {chartCell, list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'
import {splitState} from '@deslop/components/web/styles/split'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {chartBars, metricFacts, metricHeadline, metricKpis, figureText} from './screen.ts'
import type {ScopeMetric} from './screen.ts'

import {retryRow} from '#list/web.ts'

// A metric's detail beside or over the list: its chart over the range, its facts, then one row per label value.
export function metricDetail(h: WebHost, metric: ScopeMetric, range: TimeFrame, retry: Press): ColumnOptions<never> {
	const heading = {subtitle: metric.app, title: metric.name}
	return Option.match(AsyncResult.value(metric.result), {
		onNone: () => ({content: Function.constUndefined, read: metric.read, ...heading}),
		onSome: detail => {
			const chart = chartBars(detail, colors.accent.scope)
			return {
				content: () =>
					list(h, {
						columns: true,
						key: `metric:${metric.app}:${metric.name}`,
						rows: [
							Predicate.isNotUndefined(metric.notice) && retryRow(h, metric.notice, retry),
							detail.count === 0
								? h.p.class('split-state').style(splitState).children('No samples in this range')
								: kpiStrip(h, 'kpis', metricKpis(detail)),
							detail.count > 0 &&
								chartCell(h, {
									chart: {
										down: [],
										grid: compactCountFormat.format,
										height: 'clamp(160px, 28dvh, 320px)',
										label: `${metric.name} over ${range}`,
										slots: detail.points.length,
										ticks: ticksOf({first: detail.first, moments: detail.points, slot: detail.slot}, range),
										up: chart.up
									},
									total: Option.some({unit: '', value: metricHeadline(detail)})
								}),
							section(
								h,
								'facts',
								'',
								Array.map(metricFacts(detail), fact =>
									Row.Root(h, {key: `fact:${fact.label}`}).children(
										Row.Content(h).children(
											Row.Title(h, {text: fact.label}),
											!String.isEmpty(fact.value) && Row.Value(h, {text: fact.value})
										)
									)
								)
							),
							...Array.map(detail.labels, label =>
								section(
									h,
									`label:${label.key}`,
									label.key,
									Array.map(label.values, entry => {
										const title = Row.Title(h, {
											full: entry.value,
											text: entry.failing ? `Failed · ${shortHash(entry.value)}` : shortHash(entry.value),
											tone: entry.failing ? 'error' : undefined
										})
										const figure = figureText(entry.figure, detail.unit)
										return Row.Root(h, {key: `label:${label.key}:${entry.value}`}).children(
											Row.Content(h).children(
												entry.count > 0
													? Row.Labels(h).children(
															title,
															Row.Line(h).children(countPart(entry.count, 'observation', 'observations'))
														)
													: title,
												!String.isEmpty(figure) && Row.Value(h, {text: figure})
											)
										)
									})
								)
							)
						]
					}),
				read: metric.read,
				...heading
			}
		}
	})
}
