import {Array, Boolean, Function, Number, Option, Schema, String, pipe} from 'effect'

import {Component, Mount, UiSchema} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {stackedStyles} from '@deslop/components/chart'
import type {Absent} from '@deslop/components/model'
import {colors} from '@deslop/components/styles'
import {Icon, webStyle} from '@deslop/components/web'

import {bands, meterValues, processClock, processPlot, processReadout, stackGeometry} from '#processes/screen.ts'
import type {ProcessHistoryOptions} from '#processes/screen.ts'

const GLYPHS = {
	memorychip: 'M2 5h12v5H2z M4 10v2 M6.5 10v2 M9.5 10v2 M12 10v2 M5 7.5h2 M9 7.5h2',
	terminal: 'M2 3.5h12v9H2z M4.5 6l2 2-2 2 M8.5 10h3'
}
type GlyphSymbol = typeof GlyphSymbol.Type
const GlyphSymbol = Schema.Literals(['cpu', 'memorychip', 'terminal'])

export const ProcessPoint = UiSchema.TaggedEnum({Point: {fraction: Schema.Finite}})
const Clock = Component.define({
	message: ProcessPoint,
	model: Schema.Option(Schema.Finite),
	name: 'DeployProcessClock',
	restore: false
}).make({
	init: Option.none,
	parts: (p, fraction) => ({
		fraction: Option.getOrUndefined(fraction),
		watch: p.part((el, mount: Mount.Issued<typeof ProcessPoint.Type, never, unknown, typeof ProcessPoint.Type>) =>
			el.onMount(Mount.map(mount, Function.identity))
		)
	}),
	update: {Point: ($, point) => $.set(Option.some(point.fraction))}
})

function Glyph<M>(h: Html.H<M>, symbol: GlyphSymbol) {
	if (symbol === 'cpu') return Icon(h, symbol, 12).class('design-process-mark')
	return h
		.el('svg')
		.attrs({
			'aria-hidden': 'true',
			class: 'design-process-mark',
			fill: 'none',
			focusable: 'false',
			stroke: 'currentColor',
			'stroke-linecap': 'round',
			'stroke-linejoin': 'round',
			'stroke-width': '1.2',
			viewBox: '0 0 16 16'
		})
		.children(h.el('path').attr('d', GLYPHS[symbol]))
}

// The web's process history, whose tree names link to the service's own detail.
export type WebProcessHistoryOptions = ProcessHistoryOptions & {readonly href?: string | Absent}

export function WebProcessHistory<M>(
	h: Html.H<M>,
	options: WebProcessHistoryOptions,
	pointer: Mount.Issued<typeof ProcessPoint.Type, never, unknown, typeof ProcessPoint.Type>
) {
	const plot = processPlot(options)
	const marks = processClock()
	const axes = [plot.start, (plot.start + plot.end) / 2, plot.end]
	const columns = Array.map(plot.columns, column => {
		const geometry = stackGeometry(column, plot)
		return {
			...column,
			paths: Array.makeBy(geometry[0]?.values.length ?? 0, layer =>
				pipe(
					geometry,
					Array.map(span => {
						const height = span.values[layer] ?? 0
						if (height <= 0) return ''
						const top = 100 - pipe(span.values, Array.take(layer + 1), Number.sumAll)
						return `M${span.left} ${top}H${span.right}v${height}H${span.left}Z`
					}),
					Array.join('')
				)
			)
		}
	})
	return h.div.class('deploy-process-history').children(
		Clock(h, {
			key: `${options.app}:${options.range}`,
			view: cursor => {
				const read = processReadout(plot, cursor.fraction)
				const time = marks.cursor(read.at)
				const maximum = {cpu: columns[1]?.max ?? 1, memory: columns[0]?.max ?? 1}
				return h.div.children(
					h.div
						.class('design-history-head')
						.children(
							h.span.class('design-caption').children(`${plot.title} · last hour`),
							h.time.attr('aria-label', 'Selected sample time').class('design-caption').children(time)
						),
					h.div.class('design-machine-charts').children(
						Array.map(columns, (column, index) =>
							h.section.key(column.label).children(
								h.header.children(
									h.b.children(Glyph(h, column.symbol), column.label),
									h.strong.children(read.values[index] ?? '—')
								),
								cursor
									.watch(
										h.div
											.class('design-grid')
											.attrs({
												'aria-label': `${column.label} time cursor`,
												'aria-valuemax': '100',
												'aria-valuemin': '0',
												'aria-valuenow': String.String(read.fraction * 100),
												'aria-valuetext': `${time}: ${read.values[index]}`,
												'data-plot': column.label,
												role: 'slider',
												tabindex: '0'
											}),
										pointer
									)
									.children(
										h
											.el('svg')
											.attrs({
												'aria-hidden': 'true',
												class: 'design-trace',
												preserveAspectRatio: 'none',
												viewBox: '0 0 100 100'
											})
											.children(
												Array.map(column.paths, (path, layer) =>
													h
														.el('path')
														.key(String.String(layer))
														.attrs({d: path, fill: bands(layer)})
												),
												h
													.el('path')
													.attrs({
														d: `M${read.fraction * 100} 0V100`,
														'data-time-cursor': '',
														stroke: colors.secondary,
														'vector-effect': 'non-scaling-stroke'
													}),
												index === 1 &&
													Array.flatMap(plot.restarts, at => {
														if (at < plot.start || at > plot.end) return []
														return [
															h
																.el('path')
																.key(String.String(at))
																.attrs({
																	d: `M${((at - plot.start) * 100) / (plot.end - plot.start)} 0V100`,
																	stroke: colors.error,
																	'vector-effect': 'non-scaling-stroke'
																})
																.children(h.el('title').children(`Service started · ${marks.cursor(at)}`))
														]
													})
											)
									),
								h.div
									.style(webStyle(stackedStyles.rangeRuler))
									.class('design-caption')
									.children(Array.map(axes, at => h.span.key(String.String(at)).children(marks.axis(at))))
							)
						)
					),
					h.div.class('design-history-head').children(
						h.div.style(webStyle(stackedStyles.legend)).children(
							Array.map(plot.legend, (label, index) =>
								h.span
									.key(label)
									.class('design-caption')
									.children(
										h
											.el('svg')
											.attrs({'aria-hidden': 'true', height: '6', viewBox: '0 0 6 6', width: '6'})
											.children(h.el('circle').attrs({cx: '3', cy: '3', fill: bands(index), r: '3'})),
										' ',
										label
									)
							)
						)
					),
					Array.isArrayEmpty(plot.frames) && h.p.class('design-caption').children('No process readings'),
					!Array.isReadonlyArrayEmpty(options.rows) &&
						h.table
							.class('design-process-table')
							.attr('aria-label', 'Processes · last hour')
							.children(
								h.tbody.children(
									Array.map(options.rows, row => {
										const usage = meterValues(read, row.track, maximum)
										const mark = row.mark
										return h.tr.key(row.track).children(
											h.th.attr('scope', 'row').children(
												h.span
													.class('design-process-name')
													.style({'--process-depth': `${Number.min(36, row.depth * 8)}px`})
													.children(
														mark !== undefined &&
															Option.match(Option.fromUndefinedOr(mark.artwork), {
																onNone: () => Glyph(h, 'terminal'),
																onSome: src =>
																	h.img
																		.class('design-process-mark', mark.pale && 'design-process-pale-mark')
																		.attrs({alt: '', src})
															}),
														Option.match(Option.fromUndefinedOr(options.href), {
															onNone: () => h.span.children(row.label),
															// The service's own link, so a click picks the process in place.
															onSome: href =>
																options
																	.select(
																		h.a
																			.class('design-site-link')
																			.attrs({
																				'aria-current': Boolean.match(row.track === options.focus, {
																					onFalse: Function.constUndefined,
																					onTrue: Function.constant('true' as const)
																				}),
																				href
																			}),
																		'click',
																		row.track
																	)
																	.children(row.label)
														})
													)
											),
											Array.map([usage.memory, usage.cpu], (meter, index) =>
												h.td
													.key(String.String(index))
													.attr('aria-label', `${columns[index]?.label}: ${meter.text}`)
													.children(
														h
															.el('svg')
															.attrs({
																'aria-hidden': 'true',
																height: '5',
																preserveAspectRatio: 'none',
																viewBox: '0 0 100 5',
																width: '25'
															})
															.children(
																h.el('rect').attrs({fill: colors.rule, height: '5', width: '100'}),
																h.el('rect').attrs({fill: bands(0), height: '5', width: String.String(meter.amount)})
															),
														' ',
														meter.text
													)
											)
										)
									})
								)
							)
				)
			}
		})
	)
}
