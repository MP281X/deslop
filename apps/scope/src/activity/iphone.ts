import {Array, Number, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {compactCountFormat, countFormat} from '@deslop/components/format'
import {figureValue} from '@deslop/components/native/figures'
import type {MirrorOptions} from '@deslop/components/native/mirror'
import {MirrorChart} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {section} from '@deslop/components/native/pane'
import type {SwiftUI} from '@deslop/components/native/swift-ui'
import {largeText} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {drawsChart} from '@deslop/components/slots'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {ScopeScreen} from '#app'

import {appColor, indexOf, runsUnit} from './screen.ts'
import type {Board} from './screen.ts'
import {sourceMark} from './shared.ts'

// The summary chart's height beside the figure.
const SUMMARY_HEIGHT = 44

// An app's logo on the neutral tile every row shares, or a terminal glyph in the app's colour.
export function appTile(system: SwiftUI, scheme: Scheme, app: string, apps: readonly string[]) {
	return LogoTile<never>(system, {
		...Option.match(Option.fromUndefinedOr(sourceMark(app)), {onNone: () => ({}), onSome: source => ({source})}),
		scheme,
		symbol: 'terminal',
		tint: appColor(scheme, app, apps)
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

// Failed runs beside what failed: the octagon and the count in the error colour, said as `3 failed` to VoiceOver.
export function failedBadge(system: SwiftUI, scheme: Scheme, count: string) {
	return system
		.Stack<never>()
		.key('failed')
		.prop('spacing', 3)
		.prop('modifiers', [
			Modifier.cases.foregroundStyle.make({style: palettes[scheme].error}),
			Modifier.cases.font.make({textStyle: Option.some('subheadline'), weight: Option.some('semibold')}),
			Modifier.cases.monospacedDigit.make({}),
			Modifier.cases.fixedSize.make({horizontal: true}),
			Modifier.cases.accessibilityLabel.make({label: `${count} failed`})
		])
		.children(system.Image<never>().prop('systemName', 'xmark.octagon'), system.Text<never>().prop('text', count))
}

// The home's summary: the range's runs large at left, the failed runs beside their unit, and the chart of runs over the range at right; at accessibility sizes the chart goes under the figure. While the runs are read the figure is a placeholder and the chart's place is held, so the rows under it never move; a first read that failed keeps only the figure's place.
export function homeSummary(
	system: SwiftUI,
	screen: ScopeScreen,
	scheme: Scheme,
	options: {
		readonly drawn: Option.Option<{readonly board: Board; readonly chart: MirrorOptions}>
		readonly state: {readonly pick: View.Part<string, []>; readonly slot: Option.Option<number>}
	}
) {
	// The moment a finger is on, else the whole range; a held chart is the range left at full strength, its figure a placeholder until the range chosen answers.
	const held = screen.activityUnread || Option.isNone(options.drawn)
	const moment = Option.match(options.drawn, {
		onNone: () => ({failures: 0, runs: 0}),
		onSome: drawn =>
			pipe(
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
	})
	const figure = system
		.Column<never>()
		.key('figure')
		.prop('alignment', 'leading')
		.prop('spacing', 2)
		.children(
			figureValue<never>(system, held ? '0000' : countFormat.format(moment.runs), {held}),
			system
				.Stack<never>()
				.prop('spacing', 6)
				.children(
					system
						.Text<never>()
						.prop('text', runsUnit(moment.runs))
						.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY]),
					!held && moment.failures > 0 && failedBadge(system, scheme, countFormat.format(moment.failures))
				)
		)
	const chart = pipe(
		options.drawn,
		Option.filter(() => !screen.activityFailed),
		Option.map(drawn => ({...drawn.chart, label: 'Runs', ticks: [], ...(held && {readouts: []})})),
		Option.filter(drawsChart)
	)
	const plot = system
		.Column<never>()
		.key('plot')
		.prop('modifiers', [
			Modifier.cases.frame.make({height: Option.some(SUMMARY_HEIGHT), maxWidth: Option.some(Infinity)})
		])
		.children(
			Option.match(chart, {
				onNone: () => system.Spacer<never>(),
				onSome: found => options.state.pick(MirrorChart<never>(found))
			})
		)
	return section<never>(
		system,
		'chart',
		'',
		largeText()
			? system.Column<never>().key('summary').prop('alignment', 'leading').prop('spacing', 12).children(figure, plot)
			: system.Stack<never>().key('summary').prop('spacing', 20).children(figure, plot)
	)
}
