import {Array, Effect, Function, Schema, Struct} from 'effect'

import type {View} from 'effect/ui'
import {Html, HtmlServer} from 'effect/ui/html'

import type {WebHost} from './page.ts'

// The public poster of El Purcît in Ostarie: a document visitors read outside the house apps, laid out by purcit.css. Each part names what it is; the app gives it the words.

// The page's markup alone, for a build that sends visitors no script.
export function drawPoster(view: (h: WebHost) => View.Content<never>) {
	const page = Html.component({message: Schema.Never, model: Schema.Null, name: 'Poster'}).make({
		init: Function.constNull,
		update: Function.constNull,
		view
	})
	return Effect.map(HtmlServer.renderToHtml(page, {}, {static: true}), Struct.get('html'))
}

// The page: the lettering, the painting and the links, side by side or stacked as the window allows.
export function Poster(h: WebHost) {
	return h.main.class('poster')
}

// The festival's name in Friulian, a line each, between its occasion and its town.
export function PosterHead(
	h: WebHost,
	options: {
		readonly name: readonly [first: string, joint: string, last: string]
		readonly occasion: string
		readonly region: string
		readonly town: string
	}
) {
	return h.header
		.class('poster-head')
		.children(
			h.p.class('poster-occasion').children(options.occasion),
			h.h1
				.attr('lang', 'fur')
				.children(
					h.span.children(`${options.name[0]} `),
					h.i.children(`${options.name[1]} `),
					h.span.children(options.name[2])
				),
			h.p.class('poster-town').children(options.town),
			h.p.class('poster-region').children(options.region)
		)
}

// The painting. Its size keeps its room while it loads.
export function PosterPicture(
	h: WebHost,
	options: {readonly alt: string; readonly height: number; readonly src: string; readonly width: number}
) {
	return h.figure
		.class('poster-picture')
		.children(
			h.img.attrs({
				alt: options.alt,
				fetchpriority: 'high',
				height: `${options.height}`,
				src: options.src,
				width: `${options.width}`
			})
		)
}

export function PosterLinks(
	h: WebHost,
	options: {readonly label: string; readonly links: readonly {readonly label: string; readonly url: string}[]}
) {
	return h.nav
		.class('poster-links')
		.attr('aria-label', options.label)
		.children(Array.map(options.links, link => h.a.key(link.url).attr('href', link.url).children(link.label)))
}
