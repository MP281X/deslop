import {Option, Predicate} from 'effect'

import type {SwiftUI} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import {STATE_INFO, sourceMark} from './shared.ts'

// An app's logo on the neutral tile every row shares, or a terminal glyph in the app's colour.
export function appTile(system: SwiftUI, scheme: Scheme, app: string, options: {readonly failing?: boolean} = {}) {
	return LogoTile<never>(system, {
		...Option.match(Option.fromUndefinedOr(sourceMark(app)), {onNone: () => ({}), onSome: source => ({source})}),
		scheme,
		...(Predicate.isNotUndefined(options.failing) && {
			state: options.failing ? ('error' as const) : ('healthy' as const),
			stateLabel: STATE_INFO[options.failing ? 'failing' : 'healthy'].label
		}),
		symbol: 'terminal',
		tint: iphonePalettes[scheme].ink2
	})
}
