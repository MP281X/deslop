import {Array, Number, Option, Schema, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import {compactCountFormat} from '@deslop/components/format'
import type {MirrorOptions} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {chartCell} from '@deslop/components/native/pane'
import type {RangeOptions} from '@deslop/components/native/range'
import type {SwiftUI} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {ScopeScreen} from '#app'

import {appColor, indexOf, runsUnit} from './screen.ts'
import type {Board} from './screen.ts'
import {sourceMark} from './shared.ts'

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

// The home's one chart over the range: the runs large with the failed under them and the range's pull-down in its header, the chart across the row under it. While the runs are read the figure is a placeholder over the chart's reserved height, so the rows under it never move; a first read that failed keeps only the pull-down, so another range can be asked for. Without a chart to show, such as while searching or in another mode, only the pull-down is drawn.
export function homeChart(
	system: SwiftUI,
	screen: ScopeScreen,
	theme: Theme,
	options: {
		readonly drawn: Option.Option<{readonly board: Board; readonly chart: MirrorOptions}>
		readonly shown: boolean
		readonly state: {readonly pick: View.Part<string, []>; readonly slot: Option.Option<number>}
	}
) {
	// The range every mode reads over; the toolbar's choice carries it as `range:`.
	const range = {
		choose: ((el, event, idOf) =>
			screen.toolbar.choose(el, event, payload =>
				pipe(
					idOf(payload),
					Option.filter(Schema.is(TimeFrame)),
					Option.map(id => `range:${id}`)
				)
			)) satisfies ScopeScreen['toolbar']['choose'],
		ranges: TimeFrame.literals,
		selected: screen.range,
		tint: palettes[theme.scheme].accent.scope
	} satisfies RangeOptions
	const empty = {down: [], readouts: [], slots: 0, span: screen.activityRange, ticks: [], up: []}
	if (!options.shown || screen.activityFailed) {
		return chartCell<never>(system, theme, {chart: empty, pick: options.state.pick, range, total: Option.none()})
	}
	return Option.match(options.drawn, {
		onNone: () =>
			chartCell<never>(system, theme, {
				...runFigure(theme.scheme, {failures: 0, runs: 0}),
				pick: options.state.pick,
				range,
				total: Option.some({unit: 'runs', value: '0000'})
			}),
		onSome: drawn => {
			// The moment a finger is on, else the whole range; a held chart is the range left at full strength, its figure a placeholder until the range chosen answers.
			const held = screen.activityUnread
			const moment = pipe(
				Option.filter(options.state.slot, () => !held),
				Option.flatMap(slot => indexOf(drawn.board, slot)),
				Option.match({
					onNone: () => ({
						failures: Number.sumAll(Array.map(drawn.board.moments, Struct.get('failures'))),
						runs: Number.sumAll(Array.map(drawn.board.moments, Struct.get('runs')))
					}),
					onSome: index => drawn.board.moments[index] ?? {failures: 0, runs: 0}
				})
			)
			return chartCell<never>(system, theme, {
				...runFigure(theme.scheme, moment),
				chart: {...drawn.chart, label: 'Runs', ...(held && {readouts: []})},
				held,
				pick: options.state.pick,
				range
			})
		}
	})
}
