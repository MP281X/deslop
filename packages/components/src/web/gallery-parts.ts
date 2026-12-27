import './system.css'
import './photos.css'

import {Option, Schema} from 'effect'

import type {Html} from 'effect/ui/html'

import {IconButton} from './controls.ts'
import {Icon} from './icon.ts'
import {RowLink} from './menu.ts'

import type {SymbolName} from '#src/shared/model.ts'
import type {Space} from '#src/shared/tokens.ts'

// A way out of the viewer at its foot, in a new tab, such as to the post a picture is from.
export function IconLink<M>(
	h: Html.H<M>,
	options: {readonly href: string; readonly label: string; readonly symbol: SymbolName}
) {
	return h.a
		.class('ui-icon-button')
		.attrs({'aria-label': options.label, href: options.href, rel: 'noreferrer', target: '_blank', title: options.label})
		.children(Icon(h, options.symbol))
}

export function GalleryDialog<M>(h: Html.H<M>) {
	return h.dialog.class('ui-lightbox')
}

const LinkVariant = Schema.Literals(['facts', 'slide'])

export function GalleryLink<M>(h: Html.H<M>, href: string, variant: typeof LinkVariant.Type) {
	return RowLink(h, Option.some(href)).class(variant === 'facts' ? 'ui-lightbox-facts' : 'ui-lightbox-slide')
}

export function Thumbnail<M>(
	h: Html.H<M>,
	options: {readonly index: number; readonly label: string; readonly src: string}
) {
	return h.button
		.attrs({'aria-label': options.label, 'data-frame': `${options.index}`, type: 'button'})
		.children(h.img.attrs({alt: '', fetchpriority: 'low', loading: 'lazy', src: options.src}))
}

export function Illustration<M>(h: Html.H<M>) {
	return h.button.class('ui-lightbox-placed').attr('type', 'button')
}

export function Source<M>(h: Html.H<M>, options: {readonly gap: Space}) {
	return h.p.class('ui-lightbox-origin').style({gap: `${options.gap}px`})
}

export function Note<M>(h: Html.H<M>) {
	return h.p.class('ui-lightbox-note')
}

export function Tags<M>(h: Html.H<M>, options: {readonly gap: Space}) {
	return h.ul.class('ui-lightbox-tags').style({gap: `${options.gap}px`})
}

export function Thumbnails<M>(h: Html.H<M>, options: {readonly gap: Space}) {
	return h.div.class('ui-lightbox-frames').style({gap: `${options.gap}px`})
}

export function ViewerPage<M>(h: Html.H<M>) {
	return h.div.class('ui-lightbox-page')
}

export function Stage<M>(h: Html.H<M>) {
	return h.div.class('ui-lightbox-picture')
}

export function Carousel<M>(h: Html.H<M>) {
	return h.div.class('ui-lightbox-strip')
}

export function Navigation<M>(h: Html.H<M>) {
	return h.div
		.class('ui-lightbox-turns')
		.children(
			IconButton(h, {label: 'Previous picture', symbol: 'chevron.left'}).attr('data-turn', '-1'),
			IconButton(h, {label: 'Next picture', symbol: 'chevron.right'}).attr('data-turn', '1')
		)
}

export function Description<M>(h: Html.H<M>, options: {readonly gap: Space}) {
	return h.div.class('ui-lightbox-words').style({gap: `${options.gap}px`})
}

export function Actions<M>(h: Html.H<M>, options: {readonly gap: Space}) {
	return h.footer.class('ui-lightbox-foot').style({gap: `${options.gap}px`})
}
