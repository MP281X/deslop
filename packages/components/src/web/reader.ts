import './system.css'
import './reader.css'

import {Option, Predicate, Schema} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Icon} from './icon.ts'
import {crumbs} from './shell.ts'

import type {Press, SymbolName} from '#src/shared/model.ts'
import {STATE_SYMBOLS} from '#src/shared/sections.ts'
import type {Tone} from '#src/shared/tokens.ts'

// The reader: whole pages on black without bars. The app's icon that leads back, the title and where the reader stands show on hover or focus, while the reader carries `data-chrome`, as for a moment after a chapter opens or the middle of the page is tapped, and whenever no pages show; an alert always shows.
export function Reader<M>(
	h: Html.H<M>,
	options: {
		// The app's name in the catalog, such as `opm`, and in its bar.
		readonly app: string
		// Where its icon leads: the list the chapter was opened from. Plain and modified clicks follow the same address.
		readonly back: {readonly href: string; readonly label: string; readonly press: Press}
		// Where the reader stands, such as 3 of 20, or what went wrong, which an alert announces and keeps in sight.
		readonly line: Option.Option<{readonly alert: boolean; readonly text: string}>
		readonly name: string
		readonly page: View.Input<M>
		readonly title: string
	}
) {
	return h.main
		.class('ui-reader')
		.attrs({'data-app': options.app, 'data-reader': ''})
		.children(
			// First, as it opens with the focus: the next Tab reaches Back, in the bar over it.
			options.page,
			h.header.class('ui-bar').children(
				h.div
					.class('ui-bar-start')
					.children(
						...crumbs(h, {...options, opened: Option.some({back: Option.some(options.back), title: options.title})})
					),
				Option.getOrUndefined(
					Option.map(options.line, line =>
						h.span
							.key(`${line.alert}`)
							.class('ui-subtitle')
							.attrs({role: line.alert ? 'alert' : 'status', title: line.text})
							.children(line.text)
					)
				)
			)
		)
}

// Where the pages turn: it takes focus so the arrow keys turn them, and holds the strip or what stands in its place.
export function ReaderPage<M>(h: Html.H<M>, label: string) {
	return h.div
		.class('ui-reader-page')
		.attrs({
			'aria-keyshortcuts': 'ArrowLeft ArrowRight Space Shift+Space PageDown PageUp',
			'aria-label': label,
			tabindex: '0'
		})
}

// The pages right to left, a slot to a page or a spread, each slot a child with its `data-turn`. The page around it takes the focus, so what scrolls is no stop of its own.
export function Strip<M>(h: Html.H<M>) {
	return h.div.class('ui-strip').attrs({'aria-label': 'Pages', tabindex: '-1'})
}

// One slot of the strip, a page or a spread `of` its chapter, keyed by its `data-turn`; VoiceOver reads only the current one.
export function Turn<M>(h: Html.H<M>, options: {readonly current: boolean; readonly key: string; readonly of: string}) {
	return h.div
		.key(options.key)
		.attrs({'aria-hidden': options.current ? undefined : 'true', 'data-of': options.of, 'data-turn': options.key})
}

// A slot's pages laid out alone or as a spread; `columns` gives a spread's two tracks so both pages share one scale and meet at the spine. `held`, its pages load out of sight.
export function Paper<M>(h: Html.H<M>, columns: Option.Option<string>, options: {readonly held: boolean}) {
	return h.div
		.class('ui-paper')
		.attr('data-held', options.held ? '' : undefined)
		.style({'--spread-columns': Option.getOrUndefined(columns)})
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

// What stands for a page its host no longer has.
export function PageGone<M>(h: Html.H<M>, label: string) {
	return h.span
		.class('ui-page-status')
		.attrs({'aria-label': label, role: 'img'})
		.children(Icon(h, STATE_SYMBOLS.picture, 28))
}

// What stands where a chapter's pages will, its symbol in the state's tone.
export function PageStatus<M>(
	h: Html.H<M>,
	options: {readonly symbol?: SymbolName | undefined; readonly text: string; readonly tone?: Tone | undefined}
) {
	return h.span
		.class('ui-page-status')
		.attrs({'data-tone': options.tone, role: 'status'})
		.children(Predicate.isUndefined(options.symbol) ? undefined : Icon(h, options.symbol, 20), options.text)
}
