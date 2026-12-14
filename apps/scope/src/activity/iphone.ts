import {Option, Schema, pipe} from 'effect'

import {compactCountFormat} from '@deslop/components/format'
import type {RangeOptions} from '@deslop/components/native/range'
import type {SwiftUI} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {ScopeScreen} from '#app'

import {runsUnit} from './screen.ts'
import {sourceMark} from './shared.ts'

// An app's logo on the neutral tile every row shares, or a terminal glyph in the app's colour.
export function appTile(system: SwiftUI, scheme: Scheme, app: string, options: {readonly failing: boolean}) {
	return LogoTile<never>(system, {
		...Option.match(Option.fromUndefinedOr(sourceMark(app)), {onNone: () => ({}), onSome: source => ({source})}),
		scheme,
		state: options.failing ? 'error' : 'healthy',
		stateLabel: options.failing ? 'Failing' : 'Healthy',
		symbol: 'terminal',
		tint: iphonePalettes[scheme].ink2
	})
}

// Keep the second line in place as a scrub moves between a failed run and a healthy one.
export function runFigure(scheme: Scheme, moment: {readonly failures: number; readonly runs: number}) {
	return {
		detail: {
			color: moment.failures > 0 ? iphonePalettes[scheme].error : iphonePalettes[scheme].ink2,
			text: `${compactCountFormat.format(moment.failures)} failed`
		},
		total: Option.some({unit: runsUnit(moment.runs), value: compactCountFormat.format(moment.runs)})
	}
}

export function rangeOf(screen: ScopeScreen) {
	// The range every mode reads over; the toolbar's choice carries it as `range:`.
	return {
		choose: ((el, event, idOf) =>
			screen.toolbar.choose(el, event, payload =>
				pipe(
					idOf(payload),
					Option.filter(Schema.is(TimeFrame)),
					Option.map(id => `range:${id}`)
				)
			)) satisfies ScopeScreen['toolbar']['choose'],
		ranges: TimeFrame.literals,
		selected: screen.range
	} satisfies RangeOptions
}
