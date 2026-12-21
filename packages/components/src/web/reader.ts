import './system.css'

import {Option, Predicate, Schema} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Icon} from './icon.ts'
import {ROW_OPEN, RowLink} from './menu.ts'
import type {BackOptions} from './shell.ts'

import type {SymbolName} from '#src/shared/model.ts'
import type {Tone} from '#src/shared/tokens.ts'

// The reader: whole pages on black without bars. Back, the title and where the reader stands show on hover or focus, while the reader carries `data-chrome`, as for a moment after a chapter opens or the middle of the page is tapped, and whenever no pages show; an alert always shows.
export function Reader<M>(
	h: Html.H<M>,
	options: {
		readonly back: BackOptions
		// Where the reader stands, such as 3 of 20, or what went wrong, which an alert announces and keeps in sight.
		readonly line: Option.Option<{readonly alert: boolean; readonly text: string}>
		readonly page: View.Input<M>
		// The scrubber along the foot, shown with the title; none where there is nothing to scrub.
		readonly scrubber?: View.Input<M> | undefined
		readonly title: string
	}
) {
	return h.main
		.class('ui-reader')
		.attr('data-reader', '')
		.children(
			h.header.class('ui-head').children(
				options.back
					.press(
						RowLink(h, Option.some(options.back.href))
							.class('ui-icon-button ui-back')
							.attrs({'aria-label': `Back to ${options.back.label}`, 'data-back': '', title: options.back.label}),
						ROW_OPEN
					)
					.children(Icon(h, 'chevron.left')),
				h.h1.children(options.title),
				Option.getOrUndefined(
					Option.map(options.line, line =>
						h.span
							.class('ui-subtitle')
							.attrs({role: line.alert ? 'alert' : 'status', title: line.text})
							.children(line.text)
					)
				)
			),
			options.page,
			Predicate.isUndefined(options.scrubber) ? undefined : h.footer.class('ui-reader-scrub').children(options.scrubber)
		)
}

// A chapter's pages on a slider that runs as they read, right to left, saying where it stands as `Page 7 of 20`; letting go turns to the page.
export function Scrubber<M>(h: Html.H<M>, options: {readonly count: number; readonly page: number}) {
	return h.input
		.key(`scrub:${options.count}`)
		.attrs({
			'aria-label': 'Page',
			'aria-valuetext': `Page ${options.page} of ${options.count}`,
			max: `${options.count}`,
			min: '1',
			step: '1',
			type: 'range'
		})
		.value(`${options.page}`)
}

// Where the pages turn: it takes focus so the arrow keys turn them, and holds the strip or what stands in its place.
export function ReaderPage<M>(h: Html.H<M>, label: string) {
	return h.div
		.class('ui-reader-page')
		.attrs({'aria-keyshortcuts': 'ArrowLeft ArrowRight Space Shift+Space', 'aria-label': label, tabindex: '0'})
}

// The pages right to left, a slot to a page or a spread, each slot a child with its `data-turn`.
export function Strip<M>(h: Html.H<M>) {
	return h.div.class('ui-strip').attr('aria-label', 'Pages')
}

// One slot of the strip, a page or a spread, keyed by its `data-turn`; VoiceOver reads only the current one.
export function Turn<M>(h: Html.H<M>, options: {readonly current: boolean; readonly key: string}) {
	return h.div.key(options.key).attrs({'aria-hidden': options.current ? undefined : 'true', 'data-turn': options.key})
}

// A slot's pages laid out alone or as a spread; `columns` gives a spread's two tracks so both pages share one scale and meet at the spine.
export function Paper<M>(h: Html.H<M>, columns: Option.Option<string>) {
	return h.div.class('ui-paper').style({'--spread-columns': Option.getOrUndefined(columns)})
}

// Where a page stands in its slot: alone, or the left or right of a spread.
export type LeafSide = typeof LeafSide.Type
export const LeafSide = Schema.Literals(['left', 'right', 'single'])

// One page of a slot.
export function Leaf<M>(h: Html.H<M>, side: LeafSide) {
	return h.div.class('ui-leaf').attr('data-side', side)
}

// A page's scan inside its leaf, which a drag never lifts out.
export function Scan<M>(h: Html.H<M>, options: {readonly alt: string; readonly src: string}) {
	return h.img.attrs({alt: options.alt, draggable: 'false', referrerpolicy: 'no-referrer', src: options.src})
}

// What stands where a page will, such as Retrying page 4, its symbol in the state's tone.
export function PageStatus<M>(
	h: Html.H<M>,
	options: {readonly symbol?: SymbolName | undefined; readonly text: string; readonly tone?: Tone | undefined}
) {
	return h.span
		.class('ui-page-status')
		.attrs({'data-tone': options.tone, role: 'status'})
		.children(Predicate.isUndefined(options.symbol) ? undefined : Icon(h, options.symbol, 20), options.text)
}
