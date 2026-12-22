import './system.css'

import {Array, Function, Match, Number, Option, Predicate, Queue, Record, String, Struct, pipe} from 'effect'

import {Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {ExternalLink} from './detail.ts'
import {Hover} from './hover.ts'
import type {HoverOptions} from './hover.ts'
import {Icon} from './icon.ts'
import {watch} from './layout.ts'

import type {SymbolName} from '#src/shared/model.ts'
import {drawsChart, mirrorSpans} from '#src/shared/slots.ts'
import type {MirrorBar, MirrorTick, PlotPoint} from '#src/shared/slots.ts'
import type {Tone} from '#src/shared/tokens.ts'

// A bar fills this much of its slot, leaving the rest as the gap to the next.
const BAR = 0.62
// The round steps a gridline may take, times a power of ten.
const STEPS = [1, 2, 2.5, 5, 10]

// A chosen slot, and whether the keyboard chose it.
export type BarsTap = {readonly index: number; readonly keyed: boolean}

// The slot the chart's range lands on.
export const Tap = Mount.makeStream('DeslopBarsTap', {args: {}}, (node: unknown) =>
	watch<BarsTap>(out => {
		if (!(node instanceof HTMLElement)) throw new TypeError('The bar chart needs an HTML element')
		const plot = node
		// The range inside the plot moves by pointer or keys; the last press says which, and whether it moved the range.
		const press = {keyed: false, moved: false}
		function offer(event: Event) {
			if (event.target instanceof HTMLInputElement) {
				Option.map(Number.parse(event.target.value), index => {
					Queue.offerUnsafe(out, {index, keyed: press.keyed})
				})
			}
		}
		// A held chart keeps its slider, so focus stays on it, but no key or tap moves it.
		function held() {
			return Predicate.isNotNull(plot.closest('[data-held]'))
		}
		function down(event: Event) {
			if (held()) {
				if (event instanceof KeyboardEvent && event.key !== 'Tab') event.preventDefault()
				return
			}
			press.keyed = event.type === 'keydown'
			press.moved = false
		}
		function change(event: Event) {
			if (held()) return
			press.moved = true
			offer(event)
		}
		// A tap on the moment already chosen leaves the range where it is, so only its click can name it again.
		function click(event: Event) {
			if (!press.moved && !held()) offer(event)
		}
		plot.addEventListener('pointerdown', down)
		plot.addEventListener('keydown', down)
		plot.addEventListener('input', change)
		plot.addEventListener('click', click)
		return () => {
			plot.removeEventListener('pointerdown', down)
			plot.removeEventListener('keydown', down)
			plot.removeEventListener('input', change)
			plot.removeEventListener('click', click)
		}
	})
)

export type BarsOptions = {
	readonly down: readonly MirrorBar[]
	// Round gridlines over a whole chart, each labelled by this, and the bars drawn to that scale.
	readonly grid?: (value: number) => string
	// A CSS length: the height of both halves and the gap between them.
	readonly height: `${number}px` | `clamp(${number}px, ${number}dvh, ${number}px)`
	// Data that is no longer current: the chart is dimmed, says it is updating and answers no tap or key.
	readonly held?: boolean
	// What a slot reads, such as 14:00 · 3 allowed, over its bar under the pointer, also while a slider lies over the bars.
	readonly hover?: HoverOptions | undefined
	readonly label: string
	// The moment the chart shows: its slot and what it reads there. Given, the chart is one slider the arrow keys move; none leaves it a picture.
	readonly moment?: {readonly index: number; readonly text: string}
	// The slot a tap chose, marked behind its bar.
	readonly picked?: number | undefined
	readonly slots: number
	// A summary keeps the full chart scale and omits the axes.
	readonly summary?: boolean
	// Labels under chosen slots; none leaves the time axis out.
	readonly ticks: readonly MirrorTick[]
	readonly up: readonly MirrorBar[]
	// The chart's tap, from a component's part.
	readonly watch?: View.Part<string, [mount: Mount.Issued<BarsTap, never, unknown, BarsTap>]>
}

function chartSlider<M>(
	h: Html.H<M>,
	options: {readonly held?: boolean; readonly label: string; readonly slots: number},
	moment: NonNullable<BarsOptions['moment']>
) {
	const held = options.held === true
	return (
		h.input
			.key('scrub')
			.class('ui-bars-scrub')
			.attrs({
				'aria-disabled': held ? 'true' : undefined,
				'aria-label': options.label,
				'aria-valuetext': held ? `${moment.text}, updating` : moment.text,
				max: String.String(Number.decrement(options.slots)),
				min: '0',
				step: '1',
				type: 'range'
			})
			// Its thumb is a slot wide, so a press lands on the slot under it.
			.style({'--slots': String.String(options.slots)})
			.value(String.String(moment.index))
	)
}

function half<M>(
	h: Html.H<M>,
	bars: readonly PlotPoint[],
	slots: number,
	options: {readonly up: boolean; readonly width?: number}
) {
	const width = options.width ?? BAR
	// Bars of one colour share a path.
	const groups = Array.groupBy(mirrorSpans(bars), Struct.get('color'))
	return h
		.el('svg')
		.attrs({'aria-hidden': 'true', preserveAspectRatio: 'none', viewBox: `0 0 ${slots} 100`})
		.children(
			Array.map(Record.toEntries(groups), entry =>
				h
					.el('path')
					.key(entry[0])
					.attrs({
						d: pipe(
							entry[1],
							Array.map(span => {
								const top = options.up ? (1 - span.to) * 100 : span.from * 100
								// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- an SVG path's h command after a coordinate, not an hour.
								return `M${(span.x + (1 - width) / 2).toFixed(2)} ${top.toFixed(2)}h${width}v${((span.to - span.from) * 100).toFixed(2)}h-${width}z`
							}),
							Array.join('')
						),
						style: `fill:${entry[0]}`
					})
			)
		)
}

// Round steps from zero over the tallest stack in a half, such as 0, 1M, 2M and 3M.
function gridOf(bars: readonly MirrorBar[], format: (value: number) => string, minSteps: number) {
	const most = Number.max(
		1,
		pipe(
			Array.groupBy(bars, bar => String.String(bar.x)),
			Record.values,
			Array.map(column => Number.sumAll(Array.map(column, Struct.get('value')))),
			Array.reduce(0, Number.max)
		)
	)
	const power = 10 ** Math.floor(Math.log10(most / minSteps))
	// Counts never step by a fraction, so 2.5 is no step below 10.
	const step = Number.max(
		1,
		pipe(
			Array.findFirst(STEPS, size => (size * power) % 1 === 0 && size * power >= most / minSteps),
			Option.getOrElse(Function.constant(10)),
			size => size * power
		)
	)
	const top = step * Number.max(minSteps, Math.ceil(most / step))
	return {format, lines: Array.makeBy(Number.increment(Number.round(top / step, 0)), index => index * step), top}
}

// Each line of a grid carries its label, out in the gutter at the plot's end.
function gridLines<M>(
	h: Html.H<M>,
	grid: {readonly format: (value: number) => string; readonly lines: readonly number[]; readonly top: number}
) {
	return Array.map(grid.lines, value =>
		h.span
			.key(String.String(value))
			.style({'--at': String.String(value / grid.top)})
			.children(h.span.children(grid.format(value)))
	)
}

// Labels under chosen slots, the first and the last kept inside the plot.
function slotTicks<M>(h: Html.H<M>, ticks: readonly MirrorTick[], slots: number) {
	if (Array.isReadonlyArrayEmpty(ticks)) return undefined
	return h.div
		.key('ticks')
		.class('ui-bars-ticks')
		.attr('aria-hidden', 'true')
		.children(
			Array.map(ticks, tick =>
				h.span
					.key(String.String(tick.x))
					.style({'--at': String.String((tick.x + 0.5) / slots)})
					.attr(
						'data-edge',
						pipe(
							Match.value(tick.x),
							Match.when(0, Function.constant('start')),
							Match.when(Number.decrement(slots), Function.constant('end')),
							Match.orElse(Function.constUndefined)
						)
					)
					.children(tick.label)
			)
		)
}

// Bars over the range, or two charts back to back about a centre line, such as CPU above and memory below. Every chart drawn with the same slots lines up with the others.
export function Bars<M>(h: Html.H<M>, options: BarsOptions) {
	// The chart fills its height with one half, and mirrors about the centre line once the lower half carries bars.
	const hasDown = Array.some(options.down, bar => bar.y > 0)
	const grid = Option.map(Option.fromUndefinedOr(options.grid), format => gridOf(options.up, format, 3))
	const downGrid = Option.flatMap(Option.fromUndefinedOr(options.grid), format =>
		hasDown ? Option.some(gridOf(options.down, format, 1)) : Option.none()
	)
	const up = Option.match(grid, {
		onNone: () => options.up,
		onSome: found => Array.map(options.up, bar => ({...bar, y: bar.value / found.top}))
	})
	const down = Option.match(downGrid, {
		onNone: () => options.down,
		onSome: found => Array.map(options.down, bar => ({...bar, y: bar.value / found.top}))
	})
	const upperHalf = h.div
		.class('ui-bars-half')
		.children(
			...Option.toArray(
				Option.map(grid, found =>
					h.div.key('grid').class('ui-bars-grid').attr('aria-hidden', 'true').children(gridLines(h, found))
				)
			),
			half(h, up, options.slots, {up: true})
		)
	const lowerHalf =
		hasDown &&
		h.div.class('ui-bars-half ui-bars-lower').children(
			...Option.toArray(
				Option.map(downGrid, found =>
					h.div
						.key('down-grid')
						.class('ui-bars-grid')
						.attr('aria-hidden', 'true')
						.children(
							h.span
								.key('peak')
								.style({'--at': '1'})
								.children(h.span.children(found.format(found.top)))
						)
				)
			),
			half(h, down, options.slots, {up: false})
		)
	const held = options.held === true
	const plot = h.div
		.class('ui-bars-plot')
		.attrs({
			'data-slots': String.String(options.slots),
			...Option.match(Option.fromUndefinedOr(options.moment), {
				onNone: () => ({'aria-label': held ? `${options.label}, updating` : options.label, role: 'img'}),
				onSome: moment => ({'data-index': String.String(moment.index)})
			})
		})
		.children(
			Predicate.isNotUndefined(options.picked) &&
				h.span
					.key('picked')
					.class('ui-bars-picked')
					.attr('aria-hidden', 'true')
					.style({'--at': String.String(options.picked / options.slots), '--width': String.String(1 / options.slots)}),
			upperHalf,
			lowerHalf,
			Predicate.isNotUndefined(options.hover) && Hover(h, {...options.hover, band: true, slots: options.slots}),
			// A held chart keeps its slider in place, so focus on it survives the next read; it reads as updating and moves no more.
			Predicate.isNotUndefined(options.moment) && chartSlider(h, options, options.moment)
		)
	return h.div
		.class('ui-bars')
		.attr('data-summary', options.summary === true ? '' : undefined)
		.attr('data-held', held ? '' : undefined)
		.attr('data-grid', Option.isSome(grid) ? '' : undefined)
		.style({'--bars-height': options.height})
		.children(
			Option.match(Option.fromUndefinedOr(options.watch), {
				onNone: Function.constant(plot),
				onSome: watching => watching(plot, Tap({}))
			}),
			options.summary !== true && slotTicks(h, options.ticks, options.slots)
		)
}

// Unbroken runs of readings over a viewBox one unit per slot wide and 100 high: a slot not read breaks the line and its fill.
export function plotPaths(
	points: readonly Option.Option<number>[],
	top: number,
	// `edges` carries the first and the last reading to the plot's own ends, half a slot past their middles.
	options: {readonly edges?: boolean} = {}
) {
	const readings = Array.map(points, (point, index) =>
		Option.map(point, value => ({
			at: index,
			y: (100 - (Number.clamp(value, {maximum: top, minimum: 0}) / top) * 100).toFixed(2)
		}))
	)
	const runs = Array.isReadonlyArrayNonEmpty(readings)
		? pipe(
				readings,
				Array.groupWith((left, right) => Option.isSome(left) === Option.isSome(right)),
				Array.map(group => Array.getSomes(group)),
				Array.map(run =>
					options.edges === true
						? [
								...pipe(
									run,
									Array.takeWhile(point => point.at === 0),
									Array.map(point => ({at: -0.5, y: point.y}))
								),
								...run,
								...pipe(
									run,
									Array.filter(point => point.at === Number.decrement(points.length)),
									Array.map(point => ({at: point.at + 0.5, y: point.y}))
								)
							]
						: run
				)
			)
		: []
	const line = pipe(
		runs,
		Array.map(
			Array.match({
				onEmpty: Function.constant(''),
				onNonEmpty: run =>
					`M${pipe(
						run,
						Array.map(point => `${point.at} ${point.y}`),
						Array.join('L')
					)}${run.length === 1 ? 'h0' : ''}`
			})
		),
		Array.join('')
	)
	return {
		fill: pipe(
			runs,
			Array.map(
				Array.match({
					onEmpty: Function.constant(''),
					onNonEmpty: run =>
						`M${Array.headNonEmpty(run).at} 100L${pipe(
							run,
							Array.map(point => `${point.at} ${point.y}`),
							Array.join('L')
						)}L${Array.lastNonEmpty(run).at} 100Z`
				})
			),
			Array.join('')
		),
		line,
		viewBox: `-0.5 0 ${Number.max(1, points.length)} 100`
	}
}

export type SparkOptions = {
	// A bar per slot instead of a line over its faint area.
	readonly bars?: boolean | undefined
	// What a slot of a track reads, where the pointer stands.
	readonly hover?: HoverOptions | undefined
	readonly label: string
	// With bars: the slots to read, such as those with a failed run, in the spark's tone; the others are quiet.
	readonly marked?: readonly boolean[] | undefined
	// The value the top of the cell stands for, such as the machine's capacity.
	readonly max: number
	// The highest slot, dotted in its state's ink: a line that needs a look says where without tinting the rest of the span.
	readonly peak?: {readonly index: number; readonly tone: Tone} | undefined
	// Nothing read yet: a dashed, breathing baseline.
	readonly pending?: boolean | undefined
	readonly points: readonly Option.Option<number>[]
	// A 24 px spark, for a row with room, such as a timeline's.
	readonly tall?: boolean | undefined
	readonly tone?: Tone | undefined
	// A 40 px line over the span in a stack of tracks, such as a detail's CPU over RAM.
	readonly track?: boolean | undefined
}

// One bar per slot read; a reading above zero keeps at least `least` of the height, so a slot read small never looks unread.
function barPath(points: readonly Option.Option<number>[], top: number, least: number) {
	return pipe(
		points,
		Array.map((point, index) =>
			pipe(
				point,
				Option.filter(value => value > 0),
				Option.match({
					onNone: Function.constant(''),
					onSome: value => {
						const tall = Number.max(least, (Number.min(value, top) / top) * 100)
						// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- an SVG path's h command after a coordinate, not an hour.
						return `M${(index + 0.15).toFixed(2)} ${(100 - tall).toFixed(2)}h0.7v${tall.toFixed(2)}h-0.7z`
					}
				})
			)
		),
		Array.join('')
	)
}

// A small series in a row's cell, at the cell's width: CPU over the last hour, or requests per hour. It reads as one image named by `label`.
export function Spark<M>(h: Html.H<M>, options: SparkOptions) {
	const read = Array.isReadonlyArrayNonEmpty(Array.getSomes(options.points))
	const top = Number.max(options.max, 1e-9)
	const plot = plotPaths(options.points, top)
	const slots = Number.max(1, options.points.length)
	// One pixel of the spark's 16 or 24 px height, in its 100-unit viewBox.
	const pixel = 100 / (options.tall === true ? 24 : 16)
	const bars = Array.map(options.points, (point, index) =>
		Option.filter(point, () => options.marked?.[index] !== false)
	)
	const quiet = Array.map(options.points, (point, index) =>
		Option.filter(point, () => options.marked?.[index] === false)
	)
	return h.span
		.class('ui-spark')
		.attrs({
			'aria-label': options.label,
			'data-empty': !read && options.pending !== true ? '' : undefined,
			'data-pending': options.pending === true ? '' : undefined,
			'data-tall': options.tall === true ? '' : undefined,
			'data-tone': options.tone,
			'data-track': options.track === true ? '' : undefined,
			role: 'img',
			title: Predicate.isUndefined(options.hover) ? options.label : undefined
		})
		.children(
			read && options.track === true && Predicate.isNotUndefined(options.hover) && Hover(h, {...options.hover, slots}),
			read &&
				Predicate.isNotUndefined(options.peak) &&
				h.i
					.key('peak')
					.attrs({'aria-hidden': 'true', 'data-tone': options.peak.tone})
					.style({
						bottom: `${((pipe(Array.get(options.points, options.peak.index), Option.flatten, Option.getOrElse(Function.constant(0)), Number.clamp({maximum: top, minimum: 0})) / top) * 100).toFixed(2)}%`,
						left: `${(((options.peak.index + 0.5) / slots) * 100).toFixed(2)}%`
					}),
			read &&
				h
					.el('svg')
					.attrs({
						'aria-hidden': 'true',
						preserveAspectRatio: 'none',
						viewBox: options.bars === true ? `0 0 ${slots} 100` : plot.viewBox
					})
					.children(
						options.bars === true
							? [
									Predicate.isNotUndefined(options.marked) &&
										h
											.el('path')
											.key('quiet')
											.attrs({d: barPath(quiet, top, pixel), 'data-quiet': ''}),
									h
										.el('path')
										.key('bars')
										.attrs({d: barPath(bars, top, pixel), 'data-bars': ''})
								]
							: [
									h.el('path').key('area').attrs({d: plot.fill, 'data-area': ''}),
									h.el('path').key('line').attrs({d: plot.line, 'data-line': ''})
								]
					)
		)
}

// One line of a plot, over its faint area: `quiet` for what it is compared with, such as the whole machine behind one app.
export type PlotSeriesOptions = {
	readonly key: string
	readonly points: readonly Option.Option<number>[]
	readonly quiet?: boolean | undefined
	readonly tone?: Tone | undefined
}

// Lines over one span on one round scale, such as an app's CPU before its machine's, with three gridlines, the time under them, a dot on the floor at each moment that matters, such as a restart, and what it reads under the pointer.
export function Plot<M>(
	h: Html.H<M>,
	options: {
		readonly format: (value: number) => string
		readonly height: BarsOptions['height']
		readonly hover?: HoverOptions | undefined
		readonly label: string
		readonly marks?: {readonly at: readonly number[]; readonly tone: Tone} | undefined
		// Drawn in their order, so the one to read comes last.
		readonly series: readonly PlotSeriesOptions[]
		readonly slots: number
		readonly ticks: readonly MirrorTick[]
		readonly top: number
	}
) {
	const top = Number.max(options.top, 1e-9)
	const lines = [0, top / 2, top]
	return h.div
		.class('ui-bars ui-plot')
		.attrs({
			'data-grid': '',
			'data-wide': Array.some(lines, line => String.length(options.format(line)) > 6) ? '' : undefined
		})
		.style({'--bars-height': options.height})
		.children(
			h.div
				.class('ui-bars-plot')
				.attrs({'aria-label': options.label, role: 'img'})
				.children(
					h.div.class('ui-bars-half').children(
						h.div
							.key('grid')
							.class('ui-bars-grid')
							.attr('aria-hidden', 'true')
							.children(gridLines(h, {format: options.format, lines, top})),
						Array.map(options.series, series => {
							const paths = plotPaths(series.points, top, {edges: true})
							return h
								.el('svg')
								.key(series.key)
								.attrs({
									'aria-hidden': 'true',
									'data-quiet': series.quiet === true ? '' : undefined,
									'data-tone': series.tone,
									preserveAspectRatio: 'none',
									viewBox: `-0.5 0 ${options.slots} 100`
								})
								.children(
									h.el('path').key('area').attrs({d: paths.fill, 'data-area': ''}),
									h.el('path').key('line').attrs({d: paths.line, 'data-line': ''})
								)
						})
					),
					Predicate.isNotUndefined(options.marks) &&
						Array.map(options.marks.at, slot =>
							h.i
								.key(`mark:${slot}`)
								.attrs({'aria-hidden': 'true', 'data-tone': options.marks?.tone})
								.style({'--at': `${(slot + 0.5) / options.slots}`})
						),
					Predicate.isNotUndefined(options.hover) && Hover(h, {...options.hover, slots: options.slots})
				),
			slotTicks(h, options.ticks, options.slots)
		)
}

// A time axis under or over the sparks it labels, such as −1h … now.
export function Axis<M>(h: Html.H<M>, ticks: readonly string[]) {
	return h.span
		.class('ui-axis')
		.attr('aria-hidden', 'true')
		.children(Array.map(ticks, (tick, index) => h.span.key(`${index}`).children(tick)))
}

// Moments over the span, such as a service's restarts, as dots on a hairline that runs from `from`, where their reading starts; slot `i` is drawn at `i`, as a spark draws it, so a dot sits under the spike above it.
export function Moments<M>(
	h: Html.H<M>,
	options: {
		readonly at: readonly number[]
		readonly from: number
		readonly label: string
		readonly slots: number
		// Where the hairline ends: now, which may fall inside the newest slot.
		readonly to: number
		readonly tone?: Tone | undefined
	}
) {
	const slots = Number.max(1, options.slots)
	function share(at: number) {
		return (Number.clamp(at + 0.5, {maximum: slots, minimum: 0}) / slots) * 100
	}
	return h.span
		.class('ui-moments')
		.attrs({'aria-label': options.label, 'data-tone': options.tone, role: 'img', title: options.label})
		.children(
			h.i
				.key('track')
				.attr('data-track', '')
				.style({left: `${share(options.from).toFixed(2)}%`, right: `${(100 - share(options.to)).toFixed(2)}%`}),
			Array.map(options.at, (at, index) => h.i.key(`${index}`).style({left: `${share(at).toFixed(2)}%`}))
		)
}

// One track of a stack: a quiet header, what it is and trailing its peak or count, over its chart.
export type TrackOptions<M> = {
	readonly chart: View.Input<M>
	readonly key: string
	readonly label: string
	readonly note: string
	readonly tone?: Tone | undefined
}

// Tracks over one span on one time axis, such as a service's CPU over its RAM over its restarts, so a spike reads straight down to the restart under it; `columns` sets them side by side, such as a machine's CPU · RAM · Disk, the axis under all of them.
export function Tracks<M>(
	h: Html.H<M>,
	options: {
		readonly axis: readonly string[]
		readonly columns?: boolean | undefined
		readonly key: string
		readonly label: string
		readonly tracks: readonly TrackOptions<M>[]
	}
) {
	const columns = options.columns === true
	return h.div
		.key(options.key)
		.class('ui-tracks')
		.attrs({'aria-label': options.label, 'data-columns': columns ? '' : undefined, role: 'group'})
		.children(
			!columns && Axis(h, options.axis),
			h.div
				.key('tracks')
				.children(
					Array.map(options.tracks, track =>
						h.div
							.key(track.key)
							.children(
								h.div.children(
									h.small.children(track.label),
									h.span.attr('data-tone', track.tone).children(track.note)
								),
								track.chart
							)
					)
				),
			columns && Axis(h, options.axis)
		)
}

// A chart's key: a square in each series' colour beside its name.
export function Key<M>(h: Html.H<M>, items: readonly {readonly color: string; readonly label: string}[]) {
	return h.span
		.class('ui-key')
		.children(Array.map(items, item => h.span.key(item.label).style({'--key': item.color}).children(item.label)))
}

// The one chart over a range, under its readout when it has one, such as 7.1M tokens.
export function ChartBlock<M>(
	h: Html.H<M>,
	options: {
		readonly caption?: string
		readonly chart: BarsOptions
		readonly total: Option.Option<{readonly unit: string; readonly value: string}>
	}
) {
	const drawn = drawsChart(options.chart)
	if (!drawn && Option.isNone(options.total)) return false
	return h.div
		.key('chart')
		.class('ui-stack')
		.children(
			Option.getOrUndefined(
				Option.map(options.total, total =>
					h.p.class('ui-readout').children(h.b.children(total.value, h.i.children(total.unit)))
				)
			),
			drawn && Bars(h, options.chart),
			drawn && Predicate.isNotUndefined(options.caption) && h.p.class('ui-meta').children(options.caption)
		)
}

export type WaterfallRowOptions = {
	readonly depth: number
	// Where the bar starts and how much of the scale it takes, each 0–1.
	readonly left: number
	readonly name: string
	readonly root: boolean
	readonly state?: string | undefined
	readonly value: string
	readonly width: number
}

// A span's name, its bar on the scale and its duration, the cells of every kind of row.
function waterfallCells<M>(h: Html.H<M>, options: WaterfallRowOptions) {
	return [
		h.span.children(options.name),
		h.span
			.class('ui-waterfall-track')
			.attr('aria-hidden', 'true')
			.children(h.i.style({'--left': `${options.left * 100}%`, '--width': `${options.width * 100}%`})),
		h.span.children(options.value)
	]
}

function waterfallButton<M>(h: Html.H<M>, options: WaterfallRowOptions) {
	return h.button
		.class('ui-waterfall-row')
		.style({'--depth': `${options.depth}`})
		.attrs({'data-root': options.root ? '' : undefined, 'data-state': options.state, type: 'button'})
		.children(waterfallCells(h, options))
}

// A waterfall: the scale's line, then a row per span, each opening what it holds beneath it.
export const Waterfall = {
	// One span that opens what it holds in place, under its row, with no script, such as in an MCP view; `open` starts it opened, such as a failed span.
	Fold: <M>(
		h: Html.H<M>,
		options: WaterfallRowOptions & {readonly key: string; readonly label: string; readonly open?: boolean | undefined},
		more: View.Input<M>
	) =>
		h.details
			.key(options.key)
			.class('ui-waterfall-fold')
			.attr('open', options.open === true ? '' : undefined)
			.children(
				h.summary
					.class('ui-waterfall-row')
					.style({'--depth': `${options.depth}`})
					.attrs({'aria-label': options.label, 'data-root': options.root ? '' : undefined, 'data-state': options.state})
					.children(waterfallCells(h, options)),
				h.div
					.class('ui-waterfall-more')
					.style({'--depth': `${options.depth}`})
					.children(more)
			),
	// What a span holds, opened under its row.
	More: <M>(h: Html.H<M>, options: {readonly depth: number; readonly id: string}) =>
		h.div
			.class('ui-waterfall-more')
			.attr('id', options.id)
			.style({'--depth': `${options.depth}`}),
	// The rows of one trace, which the arrow keys walk.
	Root: <M>(h: Html.H<M>) => h.div.class('ui-waterfall').attrs({'aria-label': 'Spans', role: 'group'}),
	// One span: its name indented by its depth, its bar and its duration; `wire` gives the button its press, such as opening the span.
	Row: <M, R>(h: Html.H<M>, options: WaterfallRowOptions, wire: (button: ReturnType<typeof waterfallButton<M>>) => R) =>
		wire(waterfallButton(h, options)),
	// The time scale: where it starts, its ticks at quarters and its unit.
	Scale: <M>(
		h: Html.H<M>,
		options: {readonly start: string; readonly ticks: readonly string[]; readonly unit: string}
	) =>
		h.div
			.key('scale')
			.class('ui-waterfall-scale')
			.attr('aria-hidden', 'true')
			.children(
				h.span.children(options.start),
				h.span.class('ui-waterfall-ticks').children(
					Array.map(options.ticks, (tick, index) =>
						h.span
							.key(`tick:${index}`)
							.style({'--tick': `${(index * 100) / Number.max(1, Number.decrement(options.ticks.length))}%`})
							.children(tick)
					)
				),
				h.span.children(options.unit)
			)
}

// A process tree: each process under its parent.
export function Tree<M>(h: Html.H<M>, label: string) {
	return h.div.class('ui-tree').attrs({'aria-label': label, role: 'group'})
}

// One process: its depth, a symbol or the gap where its parent's fold would be, its name, its arguments and its memory.
export function TreeRow<M>(
	h: Html.H<M>,
	options: {
		readonly depth: number
		readonly key: string
		readonly lead?: View.Input<M>
		readonly meta?: string | undefined
		readonly name: string
		readonly symbol?: SymbolName | undefined
		readonly trailing?: string | undefined
	}
) {
	return h.div
		.key(options.key)
		.class('ui-tree-row')
		.style({'--depth': `${options.depth}`})
		.children(
			options.lead ??
				Option.match(Option.fromUndefinedOr(options.symbol), {
					onNone: () => h.span.class('ui-tree-gap'),
					onSome: symbol => Icon(h, symbol, 14)
				}),
			h.span.attr('title', options.name).children(options.name),
			Predicate.isNotUndefined(options.meta) &&
				h.span.class('ui-meta').attr('title', options.meta).children(options.meta),
			Predicate.isNotUndefined(options.trailing) && h.span.class('ui-meta').children(options.trailing)
		)
}

// A timeline: stops down a rail with the legs between them.
export function Timeline<M>(h: Html.H<M>, label: string) {
	return h.div.class('ui-timeline').attrs({'aria-label': label, role: 'list'})
}

// Where a stop is, in the text's full weight; with a link, it leads there on a map, `label` saying so.
export type StopPlaceOptions = {
	readonly link?: {readonly href: string; readonly label: string; readonly title: string} | undefined
	readonly name: string
}

// One stop: its time, its mark on the rail, and what happens there: its place, its quiet lines, such as its platform, then what acts on it; minor stops, such as a change, draw a smaller mark.
export function Stop<M>(
	h: Html.H<M>,
	options: {
		readonly key: string
		readonly lines?: readonly string[]
		readonly minor?: boolean
		readonly place?: StopPlaceOptions | undefined
		readonly time: string
		readonly tone?: Tone | undefined
		readonly trailing?: View.Input<M>
	}
) {
	return h.div
		.key(options.key)
		.class('ui-stop')
		.attrs({'data-minor': options.minor === true ? '' : undefined, 'data-tone': options.tone, role: 'listitem'})
		.children(
			h.span.class('ui-stop-time').children(options.time),
			h.span.class('ui-stop-rail').attr('aria-hidden', 'true'),
			h.div.class('ui-stop-body').children(
				Predicate.isNotUndefined(options.place) &&
					h.strong.children(
						Predicate.isUndefined(options.place.link)
							? options.place.name
							: ExternalLink(h, options.place.link).children(options.place.name)
					),
				Array.map(options.lines ?? [], line => h.span.children(line)),
				options.trailing
			)
		)
}
