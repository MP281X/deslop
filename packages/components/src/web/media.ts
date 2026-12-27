import './system.css'

import {Option, Predicate, Schema} from 'effect'

import type {Html} from 'effect/ui/html'

import {Icon} from './icon.ts'

import type {SymbolName} from '#src/shared/model.ts'

export function MediaImage<M>(h: Html.H<M>) {
	return h.img.attr('draggable', 'false')
}

export function Hidden<M>(h: Html.H<M>) {
	return h.span.class('ui-hidden')
}

export function IconLink<M>(
	h: Html.H<M>,
	options: {readonly href: string; readonly label: string; readonly symbol: SymbolName}
) {
	return h.a
		.class('ui-icon-button')
		.attrs({'aria-label': options.label, href: options.href, rel: 'noreferrer', target: '_blank', title: options.label})
		.children(Icon(h, options.symbol))
}

// A full-window dialog for a document, an image on black, or a code on white paper.
const Surface = Schema.Literals(['document', 'cinema', 'paper'])

export function Viewer<M>(h: Html.H<M>, surface: typeof Surface.Type) {
	return h.dialog.attr('data-viewer', surface).class(surface === 'cinema' ? 'ui-cinema' : 'ui-viewer')
}

export function Cinema<M>(h: Html.H<M>) {
	return h.main.class('ui-cinema')
}

export function PictureButton<M>(h: Html.H<M>) {
	return h.button.class('ui-picture-button').attr('type', 'button')
}

export function Thumbnail<M>(h: Html.H<M>, options: {readonly label: string; readonly src: string}) {
	return h.button
		.class('ui-thumbnail')
		.attrs({'aria-label': options.label, type: 'button'})
		.children(h.img.attrs({alt: '', fetchpriority: 'low', loading: 'lazy', src: options.src}))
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

// A high-contrast action opening a dialog, sized for a thumb.
export function ThumbButton<M>(h: Html.H<M>, options: {readonly disabled: boolean; readonly label: string}) {
	return h.button
		.class('ui-thumb')
		.attrs({'aria-haspopup': 'dialog', disabled: options.disabled ? '' : undefined, type: 'button'})
		.children(h.span.children(options.label))
}

// Decorative strokes share their weight, dash rhythm and state palette. The diagram supplies its geometry.
export function Connector<M>(
	h: Html.H<M>,
	options: {
		readonly dashed?: boolean
		readonly ink: string
		readonly path?: {readonly d: string; readonly viewBox: string}
	}
) {
	const line = h
		.el('svg')
		.attrs({
			'aria-hidden': 'true',
			'data-connector': '',
			'data-dashed': options.dashed === true ? '' : undefined,
			'data-ink': options.ink
		})
	return Predicate.isNotUndefined(options.path)
		? line.attr('viewBox', options.path.viewBox).children(h.el('path').attr('d', options.path.d))
		: line.children(h.el('line').attrs({x1: '50%', x2: '50%', y2: '100%'}))
}

const MarkerStyle = Schema.Literals(['ring', 'muted', 'solid'])
export function Marker<M>(h: Html.H<M>, style: typeof MarkerStyle.Type) {
	return h.b.attrs({'aria-hidden': 'true', 'data-marker': style})
}
