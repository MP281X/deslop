import {String, Array, Function, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {ticksOf} from '@deslop/components/board'
import {compactCountFormat, countPart, noneWithin, rangeLabel, shortHash} from '@deslop/components/format'
import {colors} from '@deslop/components/tokens'
import {ChartBlock} from '@deslop/components/web/chart'
import {Block, BlockLabel, Facts, Readouts} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Cell, Meta, Table, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {chartBars, metricFacts, metricKpis, figureText} from './screen.ts'
import type {ScopeMetric} from './screen.ts'

import {appTitle} from '#activity/shared.ts'
import {appMark} from '#activity/web.ts'

const LABEL = {
	figure: {end: true, label: 'Value', width: 'max-content'},
	value: {label: 'Label', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

// A metric's detail beside or over the list: its figures and chart over the range, its facts, then one row per label value.
export function metricDetail(h: WebHost, metric: ScopeMetric, range: TimeFrame): PaneOptions<never> {
	const heading = {code: true, lead: appMark(h, metric.app), subtitle: appTitle(metric.app), title: metric.name}
	return Option.match(AsyncResult.value(metric.result), {
		onNone: () => ({content: Function.constUndefined, read: metric.read, ...heading}),
		onSome: detail => ({
			content: () => [
				detail.count === 0
					? Empty(h, {title: noneWithin('samples', rangeLabel(range))}).key('none')
					: Block(h, {key: 'chart'}).children(
							Readouts(h, 'kpis', metricKpis(detail)),
							ChartBlock(h, {
								chart: {
									down: [],
									grid: compactCountFormat.format,
									height: 'clamp(160px, 28dvh, 320px)',
									label: `${metric.name} over ${range}`,
									slots: detail.points.length,
									ticks: ticksOf({first: detail.first, moments: detail.points, slot: detail.slot}, range),
									up: chartBars(detail, colors.muted).up
								},
								// The figures above already say the headline.
								total: Option.none()
							})
						),
				Block(h, {key: 'facts', label: 'Details'}).children(Facts(h, 'facts', metricFacts(detail))),
				...Array.map(detail.labels, label =>
					Block(h, {flush: true, key: `label:${label.key}`, label: label.key}).children(
						BlockLabel(h, {count: label.values.length, label: label.key}),
						Table(h, {
							columns: [LABEL.value, LABEL.figure],
							headless: true,
							key: 'values',
							label: label.key,
							rows: Array.map(label.values, entry =>
								TableRow(h, {key: entry.value}).children(
									Cell(h, LABEL.value, {code: true, name: true}).children(
										Text(h, {
											full: entry.value,
											text: entry.failing ? `Failed · ${shortHash(entry.value)}` : shortHash(entry.value),
											tone: entry.failing ? 'error' : undefined
										}),
										entry.count > 0 && Meta(h, countPart(entry.count, 'observation', 'observations'))
									),
									Cell(h, LABEL.figure).children(
										Option.getOrUndefined(
											Option.liftPredicate(figureText(entry.figure, detail.unit), String.isNonEmpty)
										)
									)
								)
							)
						})
					)
				)
			],
			read: metric.read,
			...heading
		})
	})
}
