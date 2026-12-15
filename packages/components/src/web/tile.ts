import './tile.css'

import {Option, Predicate, String} from 'effect'

import type {Html} from 'effect/ui/html'

import {Icon} from './style.ts'

import {brandMarks, type MarkOptions} from '#src/shared/marks.ts'
import type {SymbolName} from '#src/shared/model.ts'
import type {Tone} from '#src/shared/tokens.ts'
import {colors} from '#src/shared/tokens.ts'
import {inlineRow, positioned} from '#src/web/styles.ts'

export type TileOptions = MarkOptions & {
	// A small secondary glyph placed at the bottom-trailing corner, such as a device icon beside a browser mark.
	readonly badge?: SymbolName
	// A mark that needs a dark tile in light mode, such as a white logo.
	readonly pale?: boolean
	// A state dot at the tile's corner, for items whose state applies to the mark itself.
	readonly state?: Tone
	// An SF Symbol's name, when there is no logo.
	readonly symbol?: SymbolName
	readonly tint?: string
}

// The neutral square every service's mark sits on.
const tile = {
	...positioned,
	alignItems: 'center',
	boxSizing: 'border-box',
	color: `var(--tile-tint, ${colors.ink3})`,
	justifyContent: 'center'
} satisfies Html.Style

// A logo on the neutral square tile every service shares, or a glyph in its colour.
export function LogoTile<M>(h: Html.H<M>, options: TileOptions) {
	return h.span
		.class('design-tile')
		.attrs({'aria-hidden': 'true', 'data-brand': options.brand, 'data-pale': options.pale === true ? '' : undefined})
		.style({...tile, '--tile-tint': options.tint})
		.children(
			Option.match(
				Option.fromUndefinedOr(Predicate.isUndefined(options.brand) ? options.source : brandMarks[options.brand]),
				{
					onNone: () => Icon(h, options.symbol ?? 'app', 16),
					onSome: source => h.img.attrs({alt: '', 'data-pixel': options.pixel === true ? '' : undefined, src: source})
				}
			),
			Predicate.isNotUndefined(options.badge) &&
				h.span
					.style({
						...inlineRow,
						background: colors.canvas,
						borderRadius: '4px',
						bottom: '-3px',
						height: '14px',
						justifyContent: 'center',
						position: 'absolute',
						right: '-3px',
						width: '14px'
					})
					.children(Icon(h, options.badge, 10)),
			Predicate.isNotUndefined(options.state) &&
				h.span
					.class('design-tile-state')
					.style({background: colors[options.state]})
					.attrs({'data-state': options.state})
		)
}

export function thumbnail<M>(h: Html.H<M>, source: string, options: {readonly height: number; readonly width: number}) {
	return h.img
		.key(source)
		.class('design-picture')
		.attrs({
			alt: '',
			height: String.String(options.height),
			loading: 'lazy',
			referrerpolicy: 'no-referrer',
			src: source,
			width: String.String(options.width)
		})
}
