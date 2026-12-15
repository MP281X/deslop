import {String, Array, Function, Option, Predicate, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {countPart, shortHash} from '@deslop/components/format'
import type {Press} from '@deslop/components/model'
import {MirrorChart, boardAxis} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {CHART_HEIGHT, list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {listMessage} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {iphonePalettes} from '@deslop/components/tokens'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {MetricDetail, MetricList} from './contract.ts'
import {chartBars, metricFigures, metricLine, figureText} from './screen.ts'
import type {ScopeMetric} from './screen.ts'

import {retryRow} from '#list/iphone.ts'

// The one figure block: each figure once over the chart of the range, and the count they rest on under it.
function chart(detail: MetricDetail, range: TimeFrame, color: string) {
	const shown = metricFigures(detail)
	const bars = chartBars(detail, color).up
	return section<never>(system, 'chart', '', [
		system
			.Column<never>()
			.key('chart')
			.prop('alignment', 'leading')
			.prop('spacing', 12)
			.children(
				system
					.Stack<never>()
					.key('figures')
					.prop('alignment', 'top')
					.prop('spacing', 12)
					.children(
						// Each figure: its name over the number, the unit beside the number.
						Array.map(shown.figures, item =>
							system
								.Column<never>()
								.key(item.label)
								.prop('alignment', 'leading')
								.prop('spacing', 2)
								.prop('modifiers', [
									Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
								])
								.children(
									system
										.Text<never>()
										.prop('text', item.label)
										.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('footnote')}), SECONDARY]),
									system
										.Stack<never>()
										.prop('alignment', 'firstTextBaseline')
										.prop('spacing', 3)
										.children(
											system
												.Text<never>()
												.prop('text', item.value)
												.prop('modifiers', [
													Modifier.cases.font.make({textStyle: Option.some('title3'), weight: Option.some('bold')}),
													Modifier.cases.monospacedDigit.make({}),
													Modifier.cases.lineLimit.make({limit: 1}),
													Modifier.cases.contentTransition.make({transitionType: 'numericText'})
												]),
											system
												.Text<never>()
												.prop('text', item.unit)
												.prop('modifiers', [
													Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
													SECONDARY,
													Modifier.cases.lineLimit.make({limit: 1})
												])
										)
								)
						)
					),

				system
					.Column<never>()
					.prop('modifiers', [
						Modifier.cases.frame.make({height: Option.some(CHART_HEIGHT)}),
						Modifier.cases.dynamicTypeSize.make({max: 'xxxLarge'})
					])
					.children(
						MirrorChart<never>({
							down: [],
							...boardAxis({first: detail.first, moments: detail.points, slot: detail.slot}, range),
							up: bars
						})
					),
				!String.isEmpty(shown.count) &&
					system
						.Text<never>()
						.prop('text', shown.count)
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('footnote')}),
							Modifier.cases.monospacedDigit.make({}),
							SECONDARY
						])
			)
	])
}

// A metric's detail on the iPhone: its figures over its chart of the range, then one row per label value. Its kind and unit sit under its name, from the list's row until the metric itself is read.
export function metricDetail(
	metric: ScopeMetric,
	look: {
		readonly list: Option.Option<MetricList>
		readonly range: TimeFrame
		readonly retry: Press
		readonly theme: Theme
	}
): ColumnOptions<never> {
	const palette = iphonePalettes[look.theme.scheme]
	const heading = {
		subtitle: pipe(
			AsyncResult.value(metric.result),
			Option.orElse(() =>
				Option.flatMap(look.list, found =>
					Array.findFirst(found.metrics, summary => summary.app === metric.app && summary.name === metric.name)
				)
			),
			Option.match({onNone: () => metric.app, onSome: metricLine})
		),
		title: metric.name
	}
	return Option.match(AsyncResult.value(metric.result), {
		onNone: () => ({
			// Until the metric is read the pane holds its rows as placeholders; a failed read says so.
			content: Function.constUndefined,
			read: metric.read,
			...heading
		}),
		onSome: detail => ({
			content: () =>
				list<never>(system, {
					key: `metric:${metric.app}:${metric.name}`,
					rows: [
						Predicate.isNotUndefined(metric.notice) && retryRow(look.theme, metric.notice, look.retry),
						detail.count === 0
							? listMessage<never>(system, {symbol: 'chart.bar', title: 'No Samples in This Range'})
							: chart(detail, look.range, palette.ink2),
						...Array.map(detail.labels, label =>
							section<never>(
								system,
								`label:${label.key}`,
								label.key,
								Array.map(label.values, entry =>
									row<never>(system, look.theme, {
										color: entry.failing ? palette.error : undefined,
										id: `label:${label.key}:${entry.value}`,
										mark: LogoTile<never>(system, {
											scheme: look.theme.scheme,
											symbol: 'tag',
											...(entry.failing && {state: 'error'})
										}),
										name: entry.failing ? `Failed · ${shortHash(entry.value)}` : shortHash(entry.value),
										subtitle: entry.count > 0 ? countPart(entry.count, 'observation', 'observations') : undefined,
										value: figureText(entry.figure, detail.unit)
									})
								)
							)
						)
					]
				}),
			read: metric.read,
			...heading
		})
	})
}
