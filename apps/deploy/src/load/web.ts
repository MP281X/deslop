import {Array, Number, Option, Predicate, String, pipe} from 'effect'

import {SLOTS} from '@deslop/components/board'
import type {Tone} from '@deslop/components/tokens'
import {Plot} from '@deslop/components/web/chart'
import {BlockLabel, Stack} from '@deslop/components/web/detail'
import type {WebHost} from '@deslop/components/web/page'

import type {LoadChart} from './screen.ts'

export type LoadPlotOptions = {
	readonly height: Parameters<typeof Plot>[1]['height']
	// What the chart is about, which names what its pointer reads; none leaves the chart a picture, as in an answer.
	readonly hover?: string | undefined
	// The ink of the line and its restarts while its app needs the person.
	readonly tone: Option.Option<Tone>
}

// One measure over the span on its own scale, an app's CPU before the whole machine's, with a dot at each restart. Until it is read its scale stands in place, so nothing moves when it lands.
export function LoadPlot(h: WebHost, chart: LoadChart, options: LoadPlotOptions) {
	const tone = Option.getOrUndefined(options.tone)
	return Plot(h, {
		format: chart.scaled,
		height: options.height,
		hover:
			chart.read && Predicate.isNotUndefined(options.hover)
				? {
						key: `${options.hover}:${chart.title}`,
						// Its time and its reading, with the whole machine's behind it, as `21:44 37 % of 88 %`.
						read: slot =>
							pipe(
								Array.get(chart.lead, slot),
								Option.flatten,
								Option.map(value => ({
									label: chart.time(slot),
									note: pipe(
										chart.whole,
										Option.flatMap(Array.get(slot)),
										Option.flatten,
										Option.map(whole => ({text: `of ${chart.amount(whole)}`})),
										Option.getOrUndefined
									),
									value: chart.amount(value)
								})),
								Option.toArray
							)
					}
				: undefined,
		label: `${chart.title}, ${chart.read ? String.uncapitalize(chart.spoken) : chart.note}`,
		marks: Array.isReadonlyArrayNonEmpty(chart.restarts) ? {at: chart.restarts, tone: tone ?? 'inactive'} : undefined,
		series: chart.read
			? [
					...Option.toArray(Option.map(chart.whole, points => ({key: 'machine', points, quiet: true}))),
					{key: 'lead', points: chart.lead, tone}
				]
			: [],
		slots: SLOTS,
		// The first and last moments keep inside the plot's edges.
		ticks: [
			...Array.map(chart.ticks, tick => ({label: tick.label, x: Number.max(0, tick.x)})),
			{label: chart.end, x: Number.decrement(SLOTS)}
		],
		top: chart.top
	})
}

// The measure under its name and its peak in its own unit.
export function LoadBlock(h: WebHost, chart: LoadChart, options: LoadPlotOptions) {
	return Stack(h)
		.key(chart.title)
		.children(
			BlockLabel(h, {label: chart.title, trailing: chart.read ? `peak ${chart.peakAmount}` : chart.note}),
			LoadPlot(h, chart, options)
		)
}
