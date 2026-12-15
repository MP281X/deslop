import {Option, Predicate, Schema, pipe} from 'effect'

import type {RangeOptions} from '@deslop/components/native/range'
import type {SwiftUI} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {ScopeScreen} from '#app'

import {sourceMark} from './shared.ts'

// An app's logo on the neutral tile every row shares, or a terminal glyph in the app's colour.
export function appTile(system: SwiftUI, scheme: Scheme, app: string, options: {readonly failing?: boolean} = {}) {
	return LogoTile<never>(system, {
		...Option.match(Option.fromUndefinedOr(sourceMark(app)), {onNone: () => ({}), onSome: source => ({source})}),
		scheme,
		...(Predicate.isNotUndefined(options.failing) && {
			state: options.failing ? ('error' as const) : ('healthy' as const),
			stateLabel: options.failing ? 'Failing' : 'Healthy'
		}),
		symbol: 'terminal',
		tint: iphonePalettes[scheme].ink2
	})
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
