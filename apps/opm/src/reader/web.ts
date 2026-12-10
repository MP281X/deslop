import {Array, Effect, Exit, Filter, Function, Number, Option, Predicate, Schema, String, Stream, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'

import {Icon} from '@deslop/components/web'
import {WatchLayout} from '@deslop/components/web/layout'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'

import type {OpmScreen} from '#app'

import {pageAspect, pageImage} from '#downloads/screen.ts'
import {OpmRoute} from '#library/screen.ts'
import {imaged, readerSized, turned} from '#navigation/screen.ts'
import {spreadFrame} from '#reader/screen.ts'

type ImageEvent = typeof ImageEvent.Type
const ImageEvent = Schema.Literals(['load', 'error'])

function mountedImage(node: unknown) {
	if (!(node instanceof HTMLImageElement)) throw new TypeError('An image mount needs an image element')
	return node
}

function imageEvents(image: HTMLImageElement, type: ImageEvent) {
	return Stream.fromEventListener<Event>(
		{
			addEventListener(event, listener, options) {
				image.addEventListener(event, listener, options)
				// Check after subscribing: a cached response may have already finished before mount.
				if (image.complete && (image.naturalWidth === 0) === (event === 'error')) listener(new Event(event))
			},
			removeEventListener: image.removeEventListener.bind(image)
		},
		type
	)
}

// A page's shape once it loads, or none when it failed; a failed one drops its source.
const PageShape = Mount.makeStream('Opm/PageShape', {args: {}}, (node: unknown) =>
	Stream.fromEffect(
		Effect.acquireUseRelease(
			Effect.succeed(mountedImage(node)),
			image =>
				imageEvents(image, 'load').pipe(
					Stream.merge(imageEvents(image, 'error')),
					Stream.map(() => pageAspect(image.naturalWidth, image.naturalHeight)),
					pageImage
				),
			(image, exit) =>
				Effect.sync(() => {
					if (!image.complete || (Exit.isSuccess(exit) && exit.value <= 0)) image.removeAttribute('src')
				})
		)
	)
)

const nextFrame = Effect.callback<void>(resume => {
	const frame = requestAnimationFrame(() => resume(Effect.void))
	return Effect.sync(() => cancelAnimationFrame(frame))
})

// The browser scrolls and snaps the strip; the slot it rests on is the turn. A turn made by a key scrolls the strip to its slot, and a reflow of the turns puts it back on the turn shown, never on the slot the old scroll offset names.
const Pager = Mount.makeStream(
	'Opm/Pager',
	{args: {placed: Schema.Natural, selection: Schema.String}},
	(node: unknown, _initial, changes) =>
		Stream.switchMap(changes, state => {
			if (!(node instanceof HTMLElement)) return Stream.empty
			return Stream.concat(
				Stream.drain(
					Stream.fromEffect(
						Effect.andThen(
							nextFrame,
							Effect.sync(() => {
								const slot = node.querySelector(`[data-turn="${CSS.escape(state.selection)}"]`)
								if (slot === null) return
								// Only a turn next to the slot in view glides; a reflow or a jump lands at once.
								const near =
									Math.abs(slot.getBoundingClientRect().left - node.getBoundingClientRect().left) <=
									node.clientWidth * 1.01
								slot.scrollIntoView({
									behavior: near && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant',
									block: 'nearest',
									inline: 'start'
								})
							})
						)
					)
				),
				Stream.fromEventListener(node, 'scroll', {passive: true}).pipe(
					Stream.debounce('120 millis'),
					// The slots are as wide as the strip, so the scroll position says which one rests in view.
					Stream.map(() =>
						Option.fromNullishOr(node.children.item(Number.round(Math.abs(node.scrollLeft) / node.clientWidth, 0)))
					),
					Stream.filterMap(Filter.fromPredicateOption(Function.identity)),
					Stream.filterMap(
						Filter.fromPredicateOption(slot =>
							Option.filter(Number.parse(slot.getAttribute('data-turn') ?? ''), Schema.is(Schema.Natural))
						)
					)
				)
			)
		})
)

// The reader takes focus as it opens, so the arrow keys turn pages without a click; a field being typed in keeps it.
const ReaderFocus = Mount.make('Opm/ReaderFocus', {}, (node: unknown) =>
	Effect.sync(() => {
		if (!(node instanceof HTMLElement)) return Component.noop
		if (node.ownerDocument.activeElement?.matches('input, textarea, select') !== true) node.focus({preventScroll: true})
		return Component.noop
	})
)

// A turn's pages laid out as a spread, or alone.
function paper<M>(h: WebHost<M>, screen: OpmScreen, pages: readonly {aspect: number}[]) {
	return h.div.class('split-paper').style({
		'--spread-columns': Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(spreadFrame(pages, screen.readerSize)), found => {
				const width = found.left.width + found.right.width
				const available = `min(calc(100% - var(--reader-seam)), ${width}px)`
				return `calc(${available} * ${found.left.width / width}) calc(${available} * ${found.right.width / width})`
			})
		)
	})
}

// The chapter's pages in a strip, one page or the two of a spread to a slot, turned by swipe and by the arrow keys.
function strip<M>(h: WebHost<M>, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	return screen
		.watch(
			screen.choose(h.div, 'keydown', event => {
				if (!Predicate.hasProperty(event, 'key')) return Option.none()
				if (event.key === 'ArrowLeft') return Option.some('next-page')
				if (event.key === 'ArrowRight') return Option.some('previous-page')
				return Option.none()
			}),
			Mount.map(WatchLayout({}), readerSized)
		)
		.onMount(ReaderFocus({}))
		.key(reader.id)
		.class('split-page')
		.attrs({'aria-keyshortcuts': 'ArrowLeft ArrowRight', 'aria-label': reader.title, tabindex: '0'})
		.children(
			!reader.ready &&
				(reader.waiting
					? h.div.class('split-page-wait').attrs({'aria-busy': 'true', 'aria-label': 'Loading', role: 'status'})
					: h.div
							.class('split-state')
							.children(
								h.p.attr('role', 'status').children('Chapter unavailable'),
								screen.retry(h.button.class('split-button').attr('type', 'button'), 'click').children('Retry')
							)),
			reader.ready &&
				screen
					.watch(h.div, Mount.map(Pager({placed: reader.placed, selection: reader.selection}), turned))
					.class('split-strip')
					.attr('aria-label', 'Pages')
					.children(
						Array.map(screen.turns, turn =>
							h.div
								.key(turn.key)
								.attrs({'data-turn': turn.key})
								.children(
									// While any page of the turn decodes, the last spread drawn whole stays, and the new pages wait unseen behind it.
									Array.isReadonlyArrayNonEmpty(turn.held) &&
										paper(h, screen, turn.held)
											.key('held')
											.attr('aria-hidden', 'true')
											.children(
												Array.map(turn.held, page =>
													h.div
														.key(`${page.index}`)
														.class('split-leaf')
														.attr('data-side', page.side)
														.children(
															h.img.attrs({alt: '', draggable: 'false', referrerpolicy: 'no-referrer', src: page.src})
														)
												)
											),
									Array.isReadonlyArrayNonEmpty(turn.pages) &&
										paper(h, screen, turn.pages)
											.key('paper')
											.children(
												Array.map(turn.pages, page =>
													h.div
														.key(`${page.index}`)
														.class('split-leaf')
														.attr('hidden', Array.isReadonlyArrayNonEmpty(turn.held) ? '' : undefined)
														.attr('data-side', page.side)
														.children(
															page.failed
																? h.p.class('split-page-status').children(`Page ${page.index + 1} unavailable`)
																: screen
																		.watch(
																			h.img,
																			Mount.map(PageShape({}), aspect => imaged(page.index, page.src, aspect))
																		)
																		.key(page.src)
																		.attrs({
																			alt: `Page ${page.index + 1}`,
																			draggable: 'false',
																			referrerpolicy: 'no-referrer',
																			src: page.src
																		})
														)
												)
											)
								)
						),
						// Until the next chapter's pages arrive, its place at the end of the strip names it.
						screen.edge !== undefined &&
							h.p
								.key('edge')
								.class('split-page-status')
								.attrs({'data-turn': screen.edge.key, role: 'status'})
								.children(
									screen.edge.failed ? `Chapter ${screen.edge.number} unavailable` : `Chapter ${screen.edge.number}`
								)
					)
		)
}

// The reader fills the screen: Back, the chapter and where you are in it over the pages.
export function ReaderPage<M>(h: WebHost<M>, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	const place = pipe(
		Option.fromUndefinedOr(screen.reading),
		Option.flatMap(found =>
			pipe(
				Option.fromUndefinedOr(found.page),
				Option.filter(page => page > 0),
				Option.map(page => `${page} of ${found.count}`)
			)
		),
		Option.getOrElse(Function.constant(''))
	)
	const line =
		screen.saveProblem ??
		pipe([screen.offline ? SAVED_VIEW : '', place], Array.filter(String.isNonEmpty), Array.join(' · '))
	return h.main.class('split-reader').children(
		h.header.class('split-head').children(
			screen.selection
				.back(
					RowLink(
						h,
						Option.some(OpmRoute.print(OpmRoute.Library({params: {}, search: {series: Option.some(screen.series)}})))
					),
					ROW_OPEN
				)
				.class('split-back')
				.attr('aria-label', 'Back')
				.children(Icon(h, 'chevron.left', 16)),
			h.h1.children(reader.title),
			line !== '' && h.span.class('split-reader-line').children(line)
		),
		strip(h, screen, reader)
	)
}
