import {Array, Number, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {momentLabel, ticksOf} from '@deslop/components/board'
import {compactCountFormat} from '@deslop/components/format'
import {chartInk} from '@deslop/components/native/drawing'
import type {MirrorOptions} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {chartCell} from '@deslop/components/native/pane'
import type {RangeOptions} from '@deslop/components/native/range'
import type {SwiftUI} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import type {MirrorBar} from '@deslop/components/slots'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {ScopeScreen} from '#app'

import {appColor, indexOf, runsUnit} from './screen.ts'
import type {Board, Row} from './screen.ts'
import {sourceMark} from './shared.ts'

// The sparkline's geometry: the range's 60 slots summed into 12 bars, runs rising from a centre line and failures hanging under it.
const SPARK = {bar: 3, buckets: 12, down: 5, gap: 1, up: 12} as const
const SPARK_WIDTH = SPARK.buckets * SPARK.bar + (SPARK.buckets - 1) * SPARK.gap
const SPARK_HEIGHT = SPARK.up + SPARK.gap + SPARK.down

// An app's logo on the neutral tile every row shares, or a terminal glyph in the app's colour.
export function appTile(system: SwiftUI, scheme: Scheme, app: string, apps: readonly string[]) {
	return LogoTile<never>(system, {
		...Option.match(Option.fromUndefinedOr(sourceMark(app)), {onNone: () => ({}), onSome: source => ({source})}),
		scheme,
		symbol: 'terminal',
		tint: appColor(scheme, app, apps)
	})
}

// Bars over a board's moments: time along the foot, and a finger across them names each moment.
export function boardChart(
	board: Board,
	range: TimeFrame,
	bars: {readonly down: readonly MirrorBar[]; readonly up: readonly MirrorBar[]}
) {
	return {
		down: bars.down,
		readouts: Array.makeBy(board.moments.length, index => momentLabel(board, range, index)),
		slots: board.moments.length,
		span: range,
		ticks: Array.filter(ticksOf(board, range), (_tick, index) => index % 2 === 0),
		up: bars.up
	} satisfies MirrorOptions
}

function sparkBar(system: SwiftUI, height: number, color: string) {
	return system
		.Spacer<never>()
		.prop('modifiers', [
			Modifier.cases.frame.make({height: Option.some(height), width: Option.some(SPARK.bar)}),
			Modifier.cases.background.make({
				cornerRadius: Option.some(1),
				shape: Option.some('roundedRectangle'),
				style: color
			})
		])
}

// An operation's runs and failures over the range as a small mirror beside its count, each half on the operation's own scale; an operation the board doesn't hold keeps the place empty, so every count stands in one column.
export function sparkline(system: SwiftUI, row: Option.Option<Row>) {
	const frame = [
		Modifier.cases.frame.make({height: Option.some(SPARK_HEIGHT), width: Option.some(SPARK_WIDTH)}),
		Modifier.cases.accessibilityHidden.make({hidden: true})
	]
	return Option.match(row, {
		onNone: () => system.Spacer<never>().prop('modifiers', frame),
		onSome: found => {
			// The slots summed into the bars, each half on its own scale.
			const size = found.slots.length / SPARK.buckets
			const buckets = Array.makeBy(SPARK.buckets, index => {
				const slots = pipe(found.slots, Array.drop(index * size), Array.take(size))
				return {
					failures: Number.sumAll(Array.map(slots, slot => slot.failures)),
					runs: Number.sumAll(Array.map(slots, slot => slot.runs))
				}
			})
			const peak = {
				failures: pipe(
					buckets,
					Array.map(bucket => bucket.failures),
					Array.reduce(1, Number.max)
				),
				runs: pipe(
					buckets,
					Array.map(bucket => bucket.runs),
					Array.reduce(1, Number.max)
				)
			}
			const bars = Array.map(buckets, bucket => ({
				down: bucket.failures > 0 ? Number.max(1, Number.round((bucket.failures / peak.failures) * SPARK.down, 0)) : 0,
				up: bucket.runs > 0 ? Number.max(1, Number.round((bucket.runs / peak.runs) * SPARK.up, 0)) : 0
			}))
			return system
				.Stack<never>()
				.prop('spacing', SPARK.gap)
				.prop('modifiers', frame)
				.children(
					Array.map(bars, (bucket, index) =>
						system
							.Column<never>()
							.key(`${index}`)
							.prop('spacing', SPARK.gap)
							.prop('modifiers', [
								Modifier.cases.frame.make({height: Option.some(SPARK_HEIGHT), width: Option.some(SPARK.bar)})
							])
							.children(
								system
									.Column<never>()
									.prop('spacing', 0)
									.prop('modifiers', [Modifier.cases.frame.make({height: Option.some(SPARK.up)})])
									.children(
										system.Spacer<never>().prop('minLength', 0),
										bucket.up > 0 && sparkBar(system, bucket.up, chartInk.current)
									),
								system
									.Column<never>()
									.prop('spacing', 0)
									.prop('modifiers', [Modifier.cases.frame.make({height: Option.some(SPARK.down)})])
									.children(
										bucket.down > 0 && sparkBar(system, bucket.down, chartInk.error),
										system.Spacer<never>().prop('minLength', 0)
									)
							)
					)
				)
		}
	})
}

// Keep the second line in place as a scrub moves between a failed run and a healthy one.
export function runFigure(scheme: Scheme, moment: {readonly failures: number; readonly runs: number}) {
	return {
		detail: {
			color: moment.failures > 0 ? palettes[scheme].error : palettes[scheme].secondary,
			text: `${compactCountFormat.format(moment.failures)} failed`
		},
		total: Option.some({unit: runsUnit(moment.runs), value: compactCountFormat.format(moment.runs)})
	}
}

// The home's one chart over the range, with its figure and the range's pull-down. While the runs are read its place is held: a redacted figure and the height the chart will take, so the rows under it never move when it arrives, and nothing in it is a reading. A first read that failed keeps only the pull-down, so another range can be asked for.
export function homeChart(
	system: SwiftUI,
	screen: ScopeScreen,
	scheme: Scheme,
	options: {
		readonly drawn: Option.Option<{readonly board: Board; readonly chart: MirrorOptions}>
		readonly range: RangeOptions
		readonly state: {readonly pick: View.Part<string, [event: string]>; readonly slot: Option.Option<number>}
	}
) {
	return Option.match(options.drawn, {
		onNone: () =>
			screen.activityFailed
				? chartCell<never>(system, {
						chart: {down: [], readouts: [], slots: 0, span: screen.activityRange, ticks: [], up: []},
						pick: options.state.pick,
						range: options.range,
						total: Option.none()
					})
				: chartCell<never>(system, {
						detail: {color: palettes[scheme].secondary, text: '0 failed'},
						pick: options.state.pick,
						range: options.range,
						total: Option.some({unit: 'runs', value: '0000'})
					}),
		onSome: drawn => {
			// The moment a finger is on, else the whole range; a held chart is a picture of the range left at full strength, its figure a placeholder until the range chosen answers.
			const held = screen.activityUnread
			const moment = pipe(
				Option.filter(options.state.slot, () => !held),
				Option.flatMap(slot => indexOf(drawn.board, slot)),
				Option.match({
					onNone: () => ({
						failures: Number.sumAll(Array.map(drawn.board.moments, found => found.failures)),
						runs: Number.sumAll(Array.map(drawn.board.moments, found => found.runs))
					}),
					onSome: index => drawn.board.moments[index] ?? {failures: 0, runs: 0}
				})
			)
			return chartCell<never>(system, {
				...runFigure(scheme, moment),
				chart: held ? {...drawn.chart, readouts: []} : drawn.chart,
				held,
				pick: options.state.pick,
				range: options.range
			})
		}
	})
}
