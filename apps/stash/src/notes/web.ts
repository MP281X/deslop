import {Array, Function, Match, Option, pipe} from 'effect'

import type {SymbolName} from '@deslop/components/model'
import {colors} from '@deslop/components/tokens'
import type {WebHost} from '@deslop/components/web/page'
import {clipped, passive} from '@deslop/components/web/styles'
import {LogoTile} from '@deslop/components/web/tile'

import type {StashScreen} from '#app'

import {tagSymbolOf} from './contract.ts'
import type {TagName} from './contract.ts'

import type {noteRow} from '#home/screen.ts'

export function tagIcon(tag: TagName, stored: Option.Option<string>): SymbolName {
	return pipe(
		Option.getOrElse(stored, () => tagSymbolOf(tag)),
		Match.value,
		Match.when('book.closed', Function.constant<SymbolName>('book.closed.fill')),
		Match.when('graduationcap', Function.constant<SymbolName>('book.closed.fill')),
		Match.when('brain.head.profile', Function.constant<SymbolName>('magnifyingglass')),
		Match.when('bubble.left.and.bubble.right', Function.constant<SymbolName>('ellipsis')),
		Match.when('chart.line.uptrend.xyaxis', Function.constant<SymbolName>('waveform.path.ecg')),
		Match.when(
			value => Array.contains(['cube', 'puzzlepiece.extension', 'shippingbox'], value),
			Function.constant<SymbolName>('cube')
		),
		Match.when('globe', Function.constant<SymbolName>('globe')),
		Match.when(
			value => Array.contains(['hammer', 'lightbulb', 'sparkles', 'wrench.and.screwdriver'], value),
			Function.constant<SymbolName>('bolt')
		),
		Match.when('link', Function.constant<SymbolName>('link')),
		Match.when(
			value => Array.contains(['paintpalette', 'paintbrush.pointed', 'photo', 'theatermasks'], value),
			Function.constant<SymbolName>('photo')
		),
		Match.when(value => Array.contains(['swift', 'terminal'], value), Function.constant<SymbolName>('terminal')),
		Match.when('textformat', Function.constant<SymbolName>('doc.text')),
		Match.orElse(Function.constant<SymbolName>('tag'))
	)
}

export function sourceIcon(h: WebHost, note: ReturnType<typeof noteRow>) {
	return LogoTile(h, {...note.mark, symbol: note.mark.symbol ?? 'link', tint: colors.ink3})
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
