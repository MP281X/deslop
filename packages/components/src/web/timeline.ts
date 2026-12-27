import './system.css'
import './trip.css'

import {Option} from 'effect'

import type {Html} from 'effect/ui/html'

import {RowLink} from './menu.ts'

export type TrackOptions = {readonly dashed?: boolean; readonly ink: string}

// A stretch of the line straight down its lane: whole where it is ridden, dashed where it is waited.
export function track<M>(h: Html.H<M>, options: TrackOptions) {
	return h
		.el('svg')
		.attrs({
			'aria-hidden': 'true',
			class: 'ui-track',
			'data-dashed': options.dashed === true ? '' : undefined,
			'data-ink': options.ink
		})
		.children(h.el('line').attrs({x1: '50%', x2: '50%', y2: '100%'}))
}

export function Bend<M>(h: Html.H<M>, ink: string) {
	return h
		.el('svg')
		.attrs({'aria-hidden': 'true', class: 'ui-bend', 'data-ink': ink, viewBox: '0 0 100 160'})
		.children(h.el('path').attrs({d: 'M0 -2V13.4A40 40 0 0 0 11.7 41.7L88.3 118.3A40 40 0 0 1 100 146.6V162'}))
}

// A code on its own white, opening over the page for the scanner. Always white, so it scans in the dark as in the light.
export function CodeTile<M>(h: Html.H<M>, options: {readonly label: string; readonly src: Option.Option<string>}) {
	return h.button
		.class('ui-code')
		.attrs({
			'aria-busy': Option.isNone(options.src) ? 'true' : undefined,
			'aria-haspopup': 'dialog',
			'aria-label': options.label,
			disabled: Option.isNone(options.src) ? '' : undefined,
			type: 'button'
		})
		.children(
			Option.match(options.src, {onNone: () => h.i, onSome: src => h.img.attrs({alt: '', draggable: 'false', src})})
		)
}

// The way to the code on a phone, under the thumb.
export function ThumbButton<M>(h: Html.H<M>, options: {readonly disabled: boolean; readonly label: string}) {
	return h.button
		.class('ui-thumb')
		.attrs({'aria-haspopup': 'dialog', disabled: options.disabled ? '' : undefined, type: 'button'})
		.children(h.span.children(options.label))
}

export function SegmentLink<M>(h: Html.H<M>, href: string, place: {readonly lane: number; readonly next: number}) {
	return RowLink(h, Option.some(href))
		.class('ui-stretch')
		.style({'--lane': `${place.lane}`, '--next': `${place.next}`})
}

export function Sheet<M>(h: Html.H<M>) {
	return h.dialog.class('ui-ticket-viewer')
}

export function Timeline<M>(h: Html.H<M>) {
	return h.div.class('ui-lines')
}

export function Adjacent<M>(h: Html.H<M>) {
	return h.nav.class('ui-lines ui-next-days')
}

export function Group<M>(h: Html.H<M>) {
	return h.section.class('ui-line')
}

export function Skeleton<M>(h: Html.H<M>) {
	return h.div.class('ui-line-bones').attrs({'aria-label': 'Loading', role: 'status'})
}

export function Station<M>(h: Html.H<M>) {
	return h.div.class('ui-stop')
}

export function Rail<M>(h: Html.H<M>) {
	return h.span.class('ui-way')
}

export function StopLabel<M>(h: Html.H<M>) {
	return h.span.class('ui-stop-name')
}

export function Segment<M>(h: Html.H<M>) {
	return h.div.class('ui-ridden')
}

export function Countdown<M>(h: Html.H<M>) {
	return h.strong.class('ui-left')
}

export function Pause<M>(h: Html.H<M>) {
	return h.div.class('ui-wait')
}

export function Identifier<M>(h: Html.H<M>) {
	return h.span.class('ui-ride-name')
}

export function Facts<M>(h: Html.H<M>) {
	return h.dl.class('ui-ride-facts')
}

export function Current<M>(h: Html.H<M>, place: {readonly lane: number; readonly next: number}) {
	return h.article.class('ui-stretch').style({'--lane': `${place.lane}`, '--next': `${place.next}`})
}

export function Codes<M>(h: Html.H<M>) {
	return h.div.class('ui-codes')
}
