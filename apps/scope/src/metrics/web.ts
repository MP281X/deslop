import {Array, Option, String, Struct, pipe} from 'effect'

import {ticksOf} from '@deslop/components/board'
import {countPart, shortHash, noneWithin} from '@deslop/components/format'
import {colors} from '@deslop/components/tokens'
import {AnswerLead} from '@deslop/components/web/answer'
import {ChartBlock} from '@deslop/components/web/chart'
import {Stack} from '@deslop/components/web/detail'
import type {WebHost} from '@deslop/components/web/page'
import {Cell, Meta, Table, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {MetricDetail} from './contract.ts'
import {chartBars, figureText, metricFigures, metricLine, failingName, scaleText} from './screen.ts'

const LABEL = {
	figure: {end: true, label: 'Value', width: 'max-content'},
	value: {label: 'Label', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

// The query_metric view: its figure, what it is of, the chart over the range, then one table per label, the failing values first.
export function metricView(h: WebHost, detail: MetricDetail, range: TimeFrame) {
	const read = metricFigures(detail)
	const lead = Array.head(read.figures)
	const rest = Array.drop(read.figures, 1)
	return [
		AnswerLead(h, {
			note: {
				text: Array.join(
					[
						...Option.toArray(Option.map(lead, Struct.get('label'))),
						detail.name,
						metricLine(detail),
						...Array.map(rest, figure => `${figure.label} ${figure.text}`),
						read.count
					],
					' · '
				),
				tone: Option.none()
			},
			value: {
				text: pipe(
					lead,
					Option.filter(() => detail.count > 0),
					Option.match({onNone: () => noneWithin('samples', range), onSome: Struct.get('text')})
				),
				tone: Option.none()
			}
		}),
		Stack(h).children(
			detail.count > 0 &&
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
					// The lead already says the figure.
					total: Option.none()
				}),
			...Array.map(detail.labels, label =>
				Table(h, {
					columns: [{...LABEL.value, label: label.key}, LABEL.figure],
					key: `label:${label.key}`,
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
