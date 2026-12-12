import {Array, Number, Option, pipe} from 'effect'

import {momentLabel, ticksOf} from '@deslop/components/board'
import {chartInk} from '@deslop/components/native/drawing'
import type {MirrorOptions} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import type {SwiftUI} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import type {MirrorBar} from '@deslop/components/slots'
import type {Scheme} from '@deslop/components/styles'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {appColor} from './screen.ts'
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
