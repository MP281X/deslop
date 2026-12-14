import {Option} from 'effect'

import {colors} from '@deslop/components/styles'
import type {WebHost} from '@deslop/components/web/page'
import {clipped, passive} from '@deslop/components/web/styles'
import {LogoTile} from '@deslop/components/web/tile'

import type {StashScreen} from '#app'

import type {noteRow} from '#home/screen.ts'

export function sourceIcon(h: WebHost, note: ReturnType<typeof noteRow>) {
	return LogoTile(h, {...note.mark, symbol: note.mark.symbol ?? 'link', tint: colors.secondary})
}

export function image(h: WebHost, screen: StashScreen, note: ReturnType<typeof noteRow>, alt = '') {
	return Option.getOrUndefined(
		Option.map(screen.picture(note), src =>
			screen.pictureFailed(
				h.img.key(src).attrs({alt, decoding: 'async', loading: 'lazy', referrerpolicy: 'no-referrer', src}),
				'error',
				src
			)
		)
	)
}

// The source stays underneath until the browser has painted the picture.
export function thumbnail(h: WebHost, screen: StashScreen, note: ReturnType<typeof noteRow>) {
	return h.span
		.class('stash-image')
		.style({...passive, ...clipped, placeItems: 'center'})
		.attr('aria-hidden', 'true')
		.children(sourceIcon(h, note).attr('data-artwork', ''), image(h, screen, note))
}
