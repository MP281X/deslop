import {String, Array, Function, Option, Predicate} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {ticksOf} from '@deslop/components/board'
import {countPart, shortHash, noneWithin} from '@deslop/components/format'
import {sectionOf} from '@deslop/components/sections'
import {colors} from '@deslop/components/tokens'
import {ChartBlock} from '@deslop/components/web/chart'
import {Block, BlockLabel, Readouts} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Cell, Meta, Table, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {MetricDetail} from './contract.ts'
import {chartBars, figureText, metricFigures, metricLine, failingName, scaleText} from './screen.ts'
import type {ScopeMetric} from './screen.ts'

import {SECTIONS, appTitle} from '#activity/shared.ts'
import {appMark} from '#activity/web.ts'

const LABEL = {
	figure: {end: true, label: 'Value', width: 'max-content'},
	value: {label: 'Label', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

// A metric's figures and chart over the range with the count they rest on, then one block per label, the failing values first: the detail's content on the page and the query_metric view alike.
export function metricBlocks(h: WebHost, detail: MetricDetail, range: TimeFrame) {
	return [
		detail.count === 0
			? Empty(h, {symbol: sectionOf(SECTIONS, 'overview').symbol, title: noneWithin('samples', range)}).key('none')
			: Block(h, {key: 'chart'}).children(
					Readouts(
						h,
						'figures',
						Array.map(metricFigures(detail).figures, figure => ({label: figure.label, value: figure.text}))
					),
					ChartBlock(h, {
						chart: {
							down: [],
							// A slow metric's scale reads 15 s, never 15K.
							grid: value => scaleText(value, detail.unit),
							height: 'clamp(160px, 28dvh, 320px)',
							label: `${detail.name} over ${range}`,
							slots: detail.points.length,
							ticks: ticksOf({first: detail.first, moments: detail.points, slot: detail.slot}, range),
							up: chartBars(detail, colors.muted).up
						},
						// The figures above already say the headline.
						total: Option.none()
					}),
					Meta(h, metricFigures(detail).count)
				),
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
									text: failingName(shortHash(entry.value), {failing: entry.failing}),
									tone: entry.failing ? 'error' : undefined
								}),
								entry.count > 0 && Meta(h, countPart(entry.count, 'observation', 'observations'))
							),
							Cell(h, LABEL.figure).children(
								Option.getOrUndefined(Option.liftPredicate(figureText(entry.figure, detail.unit), String.isNonEmpty))
							)
						)
					)
				})
			)
		)
	]
}

// The query_metric view: the metric's name with its app, kind and unit over the same blocks as its detail.
export function metricView(h: WebHost, detail: MetricDetail, range: TimeFrame) {
	return [
		Block(h, {key: 'metric'}).children(
			BlockLabel(h, {label: detail.name, lead: appMark(h, detail.app), trailing: metricLine(detail)})
		),
		...metricBlocks(h, detail, range)
	]
}

// A metric's detail beside or over the list: its app, kind and unit under its name, then its blocks.
export function metricDetail(h: WebHost, metric: ScopeMetric, range: TimeFrame): PaneOptions<never> {
	const summary = Option.getOrUndefined(AsyncResult.value(metric.result))
	const heading = {
		code: true,
		lead: appMark(h, metric.app),
		subtitle: Predicate.isUndefined(summary) ? appTitle(metric.app) : metricLine(summary),
		title: metric.name
	}
	return Option.match(AsyncResult.value(metric.result), {
		onNone: () => ({content: Function.constUndefined, read: metric.read, ...heading}),
		onSome: detail => ({content: () => metricBlocks(h, detail, range), read: metric.read, ...heading})
	})
}
