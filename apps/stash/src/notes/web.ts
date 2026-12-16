import {Array, Option, Predicate} from 'effect'

import {colors} from '@deslop/components/tokens'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {clipped, passive} from '@deslop/components/web/styles'
import {LogoTile} from '@deslop/components/web/tile'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import type {TagName} from './contract.ts'

import type {noteRow} from '#home/screen.ts'

export function sourceIcon(h: WebHost, note: ReturnType<typeof noteRow>) {
	return LogoTile(h, {
		...note.mark,
		symbol: Predicate.hasProperty(note.mark, 'symbol') ? note.mark.symbol : 'link',
		tint: colors.ink3
	})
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

// One of a tag's stacked previews: a save's picture alone, cropped square. A stack draws its previews in order, so the last stands in front.
function art(h: WebHost, screen: StashScreen, note: ReturnType<typeof noteRow>) {
	return h.span
		.key(note.id)
		.class('stash-art')
		.children(image(h, screen, note))
}

// A tag's newest pictures, newest last so it stands in front at the end.
export function pile(h: WebHost, screen: StashScreen, previews: readonly ReturnType<typeof noteRow>[]) {
	return (
		Array.isReadonlyArrayNonEmpty(previews) &&
		h.span
			.class('stash-pile')
			.attr('aria-hidden', 'true')
			.children(Array.map(Array.reverse(previews), note => art(h, screen, note)))
	)
}

// A save's tag as a compact pill: its two newest pictures, the newest in front at the start, then its name, which wraps whole. The link around the pill is taller than the pill, so it is easy to hit.
export function tagPill(
	h: WebHost,
	screen: StashScreen,
	found: {readonly previews: readonly ReturnType<typeof noteRow>[]; readonly tag: TagName}
) {
	return screen
		.openTag(
			RowLink(
				h,
				Option.some(StashRoute.Tag.href({params: {tag: found.tag}, search: {range: Option.some(screen.home.range)}}))
			)
				.key(found.tag)
				.class('stash-pill'),
			ROW_OPEN,
			found.tag
		)
		.children(
			h.span.class('stash-chip').children(
				Array.isReadonlyArrayNonEmpty(found.previews) &&
					h.span
						.class('stash-stack')
						.attr('aria-hidden', 'true')
						.children(Array.map(found.previews, note => art(h, screen, note))),
				h.span.class('stash-caption').children(found.tag)
			)
		)
}
