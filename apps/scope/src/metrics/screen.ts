import {Array, Duration, Number, Option, Predicate, String, pipe} from 'effect'

import {HEADROOM, bars} from '@deslop/components/board'
import {appTitle} from '@deslop/components/components'
import {
	Figure,
	compactCountFormat,
	countPart,
	durationFigure,
	figureText as textOf,
	STATUS
} from '@deslop/components/format'
import type {AppName} from '@deslop/runtime/shared/activity'

import type {MetricDetail, MetricFigure, MetricKind} from './contract.ts'

// The units of time a sender may report in, by their OpenTelemetry names, in milliseconds.
const TIME_UNITS: Readonly<Record<string, number>> = {
	h: 3_600_000,
	min: 60_000,
	ms: 1,
	ns: 0.000001,
	s: 1000,
	us: 0.001
}

function kindOf(kind: MetricKind) {
	if (kind === 'counter') return 'Counter'
	if (kind === 'gauge') return 'Gauge'
	return 'Histogram'
}

// A metric's figure in the unit it reports: a time as a duration, anything else as a compact number, its unit apart so a surface can set it dimmer.
function metricFigure(value: number, unit: string) {
	const time = TIME_UNITS[unit]
	if (Predicate.isNotUndefined(time)) return durationFigure(Duration.millis(value * time))
	return Figure.make({
		prefix: '',
		slot: 'none',
		unit: unit === '1' ? '' : unit,
		value: compactCountFormat.format(value)
	})
}

// A figure as far as the range bounds it: a dash when it bounds nothing, and `≥` before one only known from below.
function boundedFigure(figure: Option.Option<MetricFigure | number>, unit: string) {
	return Option.match(figure, {
		onNone: () => Figure.make({prefix: '', slot: 'none', unit: '', value: '—'}),
		onSome: found => {
			if (Predicate.isNumber(found)) return metricFigure(found, unit)
			const shown = metricFigure(found.value, unit)
			return found.atLeast ? Figure.make({prefix: '≥', slot: shown.slot, unit: shown.unit, value: shown.value}) : shown
		}
	})
}

// The figure as one line of text, its unit after a space no line breaks.
export function figureText(figure: Option.Option<MetricFigure | number>, unit: string) {
	return textOf(boundedFigure(figure, unit))
}

// A mark on a metric's scale: a time as a duration, anything else as the number alone, since the figures above say its unit.
export function scaleText(value: number, unit: string) {
	return Predicate.isUndefined(TIME_UNITS[unit]) ? compactCountFormat.format(value) : textOf(metricFigure(value, unit))
}

// One figure over a metric's chart: its name, the number large and its unit beside it.
function figureOf(label: string, figure: Option.Option<MetricFigure | number>, unit: string) {
	const shown = boundedFigure(figure, unit)
	return {label, text: textOf(shown), unit: shown.unit, value: `${shown.prefix}${shown.value}`}
}

// The figures of a metric's view, each fact once, and the count they rest on: a histogram's percentiles and extremes, a gauge's latest and range, a counter's total and latest.
export function metricFigures(detail: MetricDetail) {
	if (detail.kind === 'histogram') {
		return {
			count: countPart(detail.count, 'observation', 'observations'),
			figures: [
				figureOf('Typical', detail.p50, detail.unit),
				figureOf('95th', detail.p95, detail.unit),
				figureOf('Fastest', detail.min, detail.unit),
				figureOf('Slowest', detail.max, detail.unit)
			]
		}
	}
	const count = countPart(detail.count, 'sample', 'samples')
	if (detail.kind === 'gauge') {
		return {
			count,
			figures: [
				figureOf('Latest', detail.latest, detail.unit),
				figureOf('Min', detail.min, detail.unit),
				figureOf('Max', detail.max, detail.unit)
			]
		}
	}
	return {
		count,
		figures: [figureOf('Total', detail.total, detail.unit), figureOf('Latest', detail.latest, detail.unit)]
	}
}

// The line under a metric's name: its app, its kind and its unit, as `Trips · Histogram · ms`.
export function metricLine(metric: {readonly app: AppName; readonly kind: MetricKind; readonly unit: string}) {
	return pipe(
		[appTitle(metric.app), kindOf(metric.kind), metric.unit === '1' ? '' : metric.unit],
		Array.filter(String.isNonEmpty),
		Array.join(' · ')
	)
}

// The range's points drawn as one bar per slot, every bar against the busiest.
export function chartBars(detail: MetricDetail, color: string) {
	const peak = Array.reduce(detail.points, 0, (most, point) => Number.max(most, point.value))
	const scale = Number.max(1, peak * HEADROOM)
	return {peak, up: Array.flatMap(detail.points, (point, index) => bars(index, [{color, value: point.value}], scale))}
}

// A metric or label value that failed, named as its view lists it.
export function failingName(name: string, options: {readonly failing: boolean}) {
	return options.failing ? `${STATUS.failed} · ${name}` : name
}
