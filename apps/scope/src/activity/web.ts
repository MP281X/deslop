import {Option, Predicate} from 'effect'

import {colors} from '@deslop/components/tokens'
import type {WebHost} from '@deslop/components/web/page'
import {LogoTile} from '@deslop/components/web/tile'

import {sourceMark} from './shared.ts'

// An app's logo on the neutral tile every row shares, or a terminal glyph in the app's colour.
export function appTile(h: WebHost, app: string, options: {readonly failing?: boolean} = {}) {
	return LogoTile(h, {
		...Option.match(Option.fromUndefinedOr(sourceMark(app)), {
			onNone: () => ({}),
			onSome: source => ({pixel: true, source})
		}),
		...(Predicate.isNotUndefined(options.failing) && {
			state: options.failing ? ('error' as const) : ('healthy' as const)
		}),
		symbol: 'terminal',
		tint: colors.ink2
	})
}
