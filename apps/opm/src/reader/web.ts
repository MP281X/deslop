import {Array, Boolean, Effect, Exit, Filter, Function, Number, Option, Predicate, Schema, Stream, pipe} from 'effect'

import {Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {WatchLayout} from '@deslop/components/web'

import type {OpmScreen} from '#app'

import {pageAspect, pageImage} from '#downloads/screen.ts'
import {imaged, readerSized, turned} from '#navigation/screen.ts'
import {spreadFrame} from '#reader/screen.ts'

type ImageEvent = typeof ImageEvent.Type
const ImageEvent = Schema.Literals(['load', 'error'])

export function mountedImage(node: unknown) {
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

// An image's shape once it loads, or none when it failed; a failed one drops its source.
export function loadedImage(image: HTMLImageElement) {
	return Effect.acquireUseRelease(
		Effect.succeed(image),
		node =>
			pipe(
				imageEvents(node, 'load'),
				Stream.merge(imageEvents(node, 'error')),
				Stream.map(() => pageAspect(node.naturalWidth, node.naturalHeight)),
				pageImage
			),
		(node, exit) =>
			Effect.sync(() => {
				if (!node.complete || (Exit.isSuccess(exit) && exit.value <= 0)) node.removeAttribute('src')
			})
	)
}

const PageShape = Mount.makeStream('Opm/PageShape', {args: {}}, (node: unknown) =>
	Stream.fromEffect(loadedImage(mountedImage(node)))
)

const nextFrame = Effect.callback<void>(resume => {
	const frame = requestAnimationFrame(() => resume(Effect.void))
	return Effect.sync(() => cancelAnimationFrame(frame))
})

// The browser scrolls and snaps the strip; the slot it rests on is the turn. A turn made by a button or a key scrolls the strip to its slot, and a reflow of the turns puts it back on the turn shown, never on the slot the old scroll offset names.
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
									behavior: Boolean.match(near && !matchMedia('(prefers-reduced-motion: reduce)').matches, {
										onFalse: Function.constant('instant'),
										onTrue: Function.constant('smooth')
									}),
									block: 'nearest',
									inline: 'start'
								})
							})
						)
					)
				),
				pipe(
					Stream.fromEventListener(node, 'scroll', {passive: true}),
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

// A turn's pages laid out as a spread, or alone.
function paper<M>(h: Html.H<M>, screen: OpmScreen, pages: readonly {aspect: number}[]) {
	return h.div.class('design-book-reader-paper').style({
		'--spread-columns': Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(spreadFrame(pages, screen.readerSize)), found => {
				const width = found.left.width + found.right.width
				const available = `min(calc(100% - var(--reader-seam)), ${width}px)`
				return `calc(${available} * ${found.left.width / width}) calc(${available} * ${found.right.width / width})`
			})
		)
	})
}

// The chapter's pages in a strip, one page or the two of a spread to a slot, turned by swipe, by the buttons at its edges and by the arrow keys.
export function WebReader<M>(h: Html.H<M>, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	function retry(next: boolean) {
		return screen
			.retryChapter(h.button, 'click', next)
			.class('design-control design-book-reader-retry-page')
			.attr('type', 'button')
			.children('Retry')
	}
	// The pages run right to left: the next page lies to the left.
	function turner(id: string, label: string, glyph: string, enabled: boolean) {
		return screen
			.choose(h.button.key(id), 'click', Function.constant(id))
			.class('design-control design-icon-control')
			.attrs({
				'aria-label': label,
				'data-opm-turn': id,
				disabled: Boolean.match(enabled, {onFalse: Function.constant(''), onTrue: Function.constUndefined}),
				type: 'button'
			})
			.children(glyph)
	}
	return screen
		.watch(
			screen.choose(h.div, 'keydown', event => {
				if (!Predicate.hasProperty(event, 'key')) return undefined
				if (event.key === 'ArrowLeft') return 'next-page'
				if (event.key === 'ArrowRight') return 'previous-page'
				return undefined
			}),
			Mount.map(WatchLayout({}), readerSized)
		)
		.key(reader.id)
		.class('design-book-reader-reader design-detail')
		.attrs({'aria-keyshortcuts': 'ArrowLeft ArrowRight', 'aria-label': reader.title, tabindex: '0'})
		.children(
			!reader.ready &&
				Boolean.match(reader.waiting, {
					onFalse: () =>
						h.div
							.attrs({'data-opm-status': '', role: 'status'})
							.children(h.p.children('Chapter unavailable'), retry(false)),
					onTrue: () =>
						h.div
							.class('design-book-reader-page-placeholder')
							.attrs({'aria-busy': 'true', role: 'status'})
							.children(h.p.class('design-muted').children('Loading chapter'))
				}),
			reader.ready &&
				screen
					.watch(h.div, Mount.map(Pager({placed: reader.placed, selection: reader.selection}), turned))
					.attrs({'aria-label': 'Pages', 'data-opm-strip': ''})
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
														.class('design-book-reader-leaf')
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
														.class('design-book-reader-leaf')
														.attr(
															'hidden',
															Boolean.match(Array.isReadonlyArrayNonEmpty(turn.held), {
																onFalse: Function.constUndefined,
																onTrue: Function.constant('')
															})
														)
														.attr('data-side', page.side)
														.children(
															Boolean.match(page.failed, {
																onFalse: () => [
																	screen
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
																		}),
																	!page.loaded &&
																		Array.isReadonlyArrayEmpty(turn.held) &&
																		h.progress.attr('aria-label', `Loading page ${page.index + 1}`)
																],
																onTrue: () =>
																	h.div.children(
																		h.p.class('design-muted').children(`Page ${page.index + 1} unavailable`),
																		screen
																			.retryPage(h.button, 'click', page.src)
																			.class('design-control design-book-reader-retry-page')
																			.attr('type', 'button')
																			.children('Retry')
																	)
															})
														)
												)
											)
								)
						),
						// Until the next chapter's pages arrive, its place at the end of the strip says so, or offers to ask again.
						screen.edge !== undefined &&
							h.div
								.key('edge')
								.attrs({'data-opm-status': '', 'data-turn': screen.edge.key, role: 'status'})
								.children(
									Boolean.match(screen.edge.failed, {
										onFalse: () => [
											h.progress.attr('aria-label', 'Loading chapter'),
											h.p.children(`Chapter ${screen.edge?.number}`)
										],
										onTrue: () => [h.p.children(`Chapter ${screen.edge?.number} unavailable`), retry(true)]
									})
								)
					),
			reader.ready && turner('next-page', 'Next page', '‹', reader.paging.next),
			reader.ready && turner('previous-page', 'Previous page', '›', reader.paging.previous)
		)
}
