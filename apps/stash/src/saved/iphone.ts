import {Array, Option, pipe} from 'effect'

import {font, foregroundStyle, frame, lineLimit} from '@expo/ui/swift-ui/modifiers'

import {KEPT_ROW} from '@deslop/components/native/expo-ui'
import {SECONDARY, section, system, text} from '@deslop/components/native/grouped'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState, MirrorChart} from '@deslop/components/native/mirror'

import type {StashScreen} from '#app'

import type {chartOf} from '#home/screen.ts'

const CHART_HEIGHT = 150
// The legend's tags to a line.
const LEGEND_ROW = 3

// Kept across ranges, so a new range redraws the bars in place.
export function savedSection(h: PhoneHost, screen: StashScreen, chart: ReturnType<typeof chartOf>) {
	return section('saved', `Saved · ${screen.home.range}`, [
		BoardState(h, {
			key: 'chart',
			props: {first: 0, span: Option.some(screen.home.range)},
			view: board =>
				system
					.Column<never>()
					.prop('modifiers', [frame({height: CHART_HEIGHT}), KEPT_ROW])
					.children(
						MirrorChart<never>(
							{
								down: [],
								empty: `Nothing saved in the last ${screen.home.range}`,
								readouts: chart.readouts,
								slots: chart.slots,
								span: screen.home.range,
								ticks: chart.ticks,
								up: chart.up,
								whole: true
							},
							board.pick
						)
					)
		}),
		// The colours, named from the busiest tag down.
		!Array.isReadonlyArrayEmpty(chart.legend) &&
			system
				.Column<never>()
				.key('legend')
				.prop('alignment', 'leading')
				.prop('modifiers', [KEPT_ROW])
				.prop('spacing', 4)
				.children(
					pipe(
						chart.legend,
						Array.chunksOf(LEGEND_ROW),
						Array.map(line =>
							system
								.Stack<never>()
								.key(
									pipe(
										line,
										Array.map(entry => entry.key),
										Array.join('|')
									)
								)
								.prop('spacing', 10)
								.children(
									Array.map(line, entry =>
										system
											.Stack<never>()
											.key(entry.key)
											.prop('spacing', 4)
											.children(
												system
													.Image<never>()
													.prop('systemName', 'circle.fill')
													.prop('modifiers', [font({size: 7}), foregroundStyle(entry.color)]),
												text(entry.tag, [font({textStyle: 'caption'}), SECONDARY, lineLimit(1)])
											)
									)
								)
						)
					)
				)
	])
}
