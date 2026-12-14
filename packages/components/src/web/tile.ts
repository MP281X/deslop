import './tile.css'

import {Option, Predicate} from 'effect'

import type {Html} from 'effect/ui/html'

import {Icon} from './style.ts'

import type {SymbolName} from '#src/shared/model.ts'
import {colors} from '#src/shared/styles.ts'
import {inlineRow, positioned} from '#src/web/styles.ts'

export type TileOptions = {
	// A small secondary glyph placed at the bottom-trailing corner, such as a device icon beside a browser mark.
	readonly badge?: SymbolName
	// A mark that needs a dark tile in light mode, such as a white logo.
	readonly pale?: boolean
	readonly pixel?: boolean
	// The official logo or app icon, as a data URL.
	readonly source?: string
	// An SF Symbol's name, when there is no logo.
	readonly symbol: SymbolName
	readonly tint: string
}

// The neutral square every service's mark sits on.
export const tile = {
	...positioned,
	alignItems: 'center',
	boxSizing: 'border-box',
	color: `var(--tile-tint, ${colors.secondary})`,
	justifyContent: 'center'
} satisfies Html.Style

// A logo on the neutral square tile every service shares, or a glyph in its colour.
export function LogoTile<M>(h: Html.H<M>, options: TileOptions) {
	return h.span
		.class('design-tile')
		.attrs({'aria-hidden': 'true', 'data-pale': options.pale === true ? '' : undefined})
		.style({...tile, '--tile-tint': options.tint})
		.children(
			Option.match(Option.fromUndefinedOr(options.source), {
				onNone: () => Icon(h, options.symbol, 14),
				onSome: source => h.img.attrs({alt: '', 'data-pixel': options.pixel === true ? '' : undefined, src: source})
			}),
			Predicate.isNotUndefined(options.badge) &&
				h.span
					.style({
						...inlineRow,
						background: colors.surface,
						borderRadius: '4px',
						bottom: '-3px',
						height: '14px',
						justifyContent: 'center',
						position: 'absolute',
						right: '-3px',
						width: '14px'
					})
					.children(Icon(h, options.badge, 10))
		)
}
