import './tile.css'

import {Array, Match, Option, pipe} from 'effect'

import type {Html} from 'effect/ui/html'

export type TileOptions = {
	// A small secondary glyph placed at the bottom-trailing corner, such as a device icon beside a browser mark.
	readonly badge?: string
	// A mark that needs a dark tile in light mode, such as a white logo.
	readonly pale?: boolean
	readonly pixel?: boolean
	// The official logo or app icon, as a data URL.
	readonly source?: string
	// An SF Symbol's name, when there is no logo.
	readonly symbol?: string
	readonly tint: string
}

function glyphSvg<M>(h: Html.H<M>, symbol: Option.Option<string>) {
	return h
		.el('svg')
		.attrs({
			fill: 'none',
			focusable: 'false',
			stroke: 'currentColor',
			'stroke-linecap': 'round',
			'stroke-linejoin': 'round',
			'stroke-width': '1.2',
			viewBox: '0 0 16 16'
		})
		.children(
			Array.map(
				pipe(
					Match.value(Option.getOrUndefined(symbol)),
					Match.when('cube.fill', () => ['M8 1.5 14 4.75v6.5L8 14.5 2 11.25v-6.5z', 'M2 4.75 8 8l6-3.25 M8 8v6.5']),
					Match.when('airplane', () => [
						'M8 1.5c.8 0 1.2.8 1.2 1.8V6l5.3 3.4v1.4L9.2 9.2v3l1.8 1.3v1.1L8 13.7 5 14.6v-1.1l1.8-1.3v-3L1.5 10.8V9.4L6.8 6V3.3C6.8 2.3 7.2 1.5 8 1.5z'
					]),
					Match.when('airplane.departure', () => [
						'M2 13.5h12',
						'M2.5 9.5l1.5.5 2.5-1.2 4-1.5c1-.4 2.2-.3 2.5.4.3.7-.3 1.5-1.3 1.9l-6.7 2.4-2.5-1.2z',
						'M6.5 7.5 5 3.5l1.5-.5 3.2 3.2'
					]),
					Match.when('airplane.arrival', () => [
						'M2 13.5h12',
						'M3 5l1.3-.3 2 1.8 4 1.5c1 .4 1.8 1.2 1.5 1.9-.3.7-1.4.8-2.4.4L3 8l-.5-2.5z',
						'M7.8 6.5 9 2.8l1.5.5-.6 4.2'
					]),
					Match.when('app', () => ['M3 3h10v10H3z']),
					Match.when('train.side.front.car', () => [
						'M5 1.5h6A1.5 1.5 0 0 1 12.5 3v7.5A1.5 1.5 0 0 1 11 12H5a1.5 1.5 0 0 1-1.5-1.5V3A1.5 1.5 0 0 1 5 1.5z',
						'M3.5 6.5h9',
						'M6 9.25h.01 M10 9.25h.01',
						'M6 12l-1.5 2.5 M10 12l1.5 2.5'
					]),
					Match.when('location', () => ['M14 2 2 7.25l5.75 1L8.75 14z']),
					Match.when('plus', () => ['M8 3v10', 'M3 8h10']),
					Match.when('globe', () => [
						'M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z',
						'M1.5 8h13',
						'M8 1.5c-2 2-2.8 4-2.8 6.5s.8 4.5 2.8 6.5c2-2 2.8-4 2.8-6.5S10 3.5 8 1.5z'
					]),
					Match.whenOr('doc.text', 'note.text', () => ['M3.5 1.5h9v13h-9z', 'M5.5 5h5 M5.5 8h5 M5.5 11h3']),
					Match.when('photo', () => ['M2 3h12v10H2z', 'M2 11.5l3.5-3.5 3 3 2-2 3.5 3.5']),
					Match.when('rectangle.on.rectangle', () => ['M5.5 2.5h8v7h-8z', 'M2.5 5.5v8h8']),
					Match.when('link', () => [
						'M7 9a2.5 2.5 0 0 0 3.5 0l2-2a2.5 2.5 0 0 0-3.5-3.5l-.75.75',
						'M9 7a2.5 2.5 0 0 0-3.5 0l-2 2a2.5 2.5 0 0 0 3.5 3.5l.75-.75'
					]),
					Match.when('iphone', () => ['M5 1.5h6q.5 0 .5.5v12q0 .5-.5.5H5q-.5 0-.5-.5V2q0-.5.5-.5z', 'M7 12.25h2']),
					Match.when('ipad', () => ['M3.5 1.5h9q.5 0 .5.5v12q0 .5-.5.5h-9q-.5 0-.5-.5V2q0-.5.5-.5z', 'M7 12.25h2']),
					Match.when('laptopcomputer', () => ['M3 3h10v7.5H3z', 'M1.5 12.5h13']),
					Match.when('desktopcomputer', () => ['M2 2.5h12v8H2z', 'M5.5 13.5h5 M8 10.5v3']),
					Match.orElse(() => ['M2 3.5h12v9H2z', 'M4.5 6l2 2-2 2', 'M8.5 10h3'])
				),
				d => h.el('path').key(d).attr('d', d)
			)
		)
}

// A logo on the neutral square tile every service shares, or a glyph in its colour.
export function LogoTile<M>(h: Html.H<M>, options: TileOptions) {
	return h.span
		.class('design-tile')
		.attrs({'aria-hidden': 'true', 'data-pale': options.pale === true ? '' : undefined})
		.style({'--tile-tint': options.tint})
		.children(
			Option.match(Option.fromUndefinedOr(options.source), {
				onNone: () => glyphSvg(h, Option.fromUndefinedOr(options.symbol)),
				onSome: source => h.img.attrs({alt: '', 'data-pixel': options.pixel === true ? '' : undefined, src: source})
			}),
			options.badge !== undefined && h.span.class('design-tile-badge').children(glyphSvg(h, Option.some(options.badge)))
		)
}
