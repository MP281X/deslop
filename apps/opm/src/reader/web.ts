import {
	Array,
	Effect,
	Exit,
	Filter,
	Function,
	MutableRef,
	Number,
	Option,
	Predicate,
	Schema,
	String,
	Stream,
	pipe
} from 'effect'

import {Component, Mount} from 'effect/ui'

import {colors} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {WatchLayout, watch} from '@deslop/components/web/layout'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {clipped, container, fill, grid, muted, passive, positioned, statusMessage} from '@deslop/components/web/styles'

import type {OpmScreen} from '#app'

import {pageAspect, pageImage} from '#downloads/screen.ts'
import {OpmRoute} from '#library/screen.ts'
import {imaged, readerSized, Message} from '#navigation/screen.ts'
import {spreadFrame} from '#reader/screen.ts'
import {scanPath, scanBounds} from '#reader/shared.ts'

export type ImageEvent = typeof ImageEvent.Type
export const ImageEvent = Schema.Literals(['load', 'error'])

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

function frameScan(image: HTMLImageElement) {
	const width: number = image.naturalWidth
	const height: number = image.naturalHeight
	const original = pageAspect(width, height)
	if (
		width >= height ||
		width * height > 16_000_000 ||
		!String.startsWith(image.getAttribute('src') ?? '', '/api/scans/')
	) {
		return original
	}
	const canvas = document.createElement('canvas')
	canvas.width = width
	canvas.height = height
	const context = canvas.getContext('2d')
	if (Predicate.isNull(context)) return original
	context.drawImage(image, 0, 0)
	const frame = scanBounds(width, height, context.getImageData(0, 0, width, height).data)
	canvas.width = 0
	if (frame.width === width && frame.height === height) return original
	const style: CSSStyleDeclaration = image.style
	style.setProperty('--pixel', `min(100cqw / ${frame.width},100cqh / ${frame.height})`)
	style.width = `calc(var(--pixel) * ${width})`
	style.height = `calc(var(--pixel) * ${height})`
	style.left = `calc(50% - var(--pixel) * ${frame.left + frame.width / 2})`
	style.top = `calc(50% - var(--pixel) * ${frame.top + frame.height / 2})`
	style.clipPath = `inset(${(100 * frame.top) / height}% ${(100 * (width - frame.width - frame.left)) / width}% ${(100 * (height - frame.height - frame.top)) / height}% ${(100 * frame.left) / width}%)`
	return pageAspect(frame.width, frame.height)
}

// A page's shape once it loads, or none when it failed; a failed one drops its source.
const PageShape = Mount.makeStream('Opm/PageShape', {args: {src: Schema.String}}, (node: unknown, params) =>
	Stream.fromEffect(
		Effect.acquireUseRelease(
			Effect.succeed(mountedImage(node)),
			image =>
				imageEvents(image, 'load').pipe(
					Stream.merge(imageEvents(image, 'error')),
					Stream.filter(event => {
						if (event.type !== 'error' || image.getAttribute('src') === params.src) return true
						// The original still works when the same-origin reader is unreachable.
						image.setAttribute('src', params.src)
						return false
					}),
					Stream.map(() => frameScan(image)),
					pageImage
				),
			(image, exit) =>
				Effect.sync(() => {
					if (!image.complete || (Exit.isSuccess(exit) && exit.value <= 0)) image.removeAttribute('src')
				})
		)
	)
)

// Only keys and taps request smooth scrolling. Catching up with a settled swipe never moves the strip.
function navigation(node: HTMLElement, slot: Element, options: {readonly place: boolean}) {
	const parent = node.parentElement
	if (Predicate.isNull(parent)) return Stream.empty
	// Pages read right to left, so a step of 1, to the left, is the next slot and -1, to the right, the one before.
	// Scroll animation can outlast several key presses or taps. Advance the last requested
	// slot until the strip settles or the reader interrupts it with a drag.
	const requested = MutableRef.make(slot)
	function reset(event: Event) {
		if (event.type === 'pointercancel' || event.target === node) MutableRef.set(requested, slot)
	}
	function turn(step: number) {
		const current = MutableRef.get(requested)
		const next = step > 0 ? current.nextElementSibling : current.previousElementSibling
		if (Predicate.isNull(next)) return
		MutableRef.set(requested, next)
		next.scrollIntoView({
			behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
			block: 'nearest',
			inline: 'start'
		})
	}
	function keydown(event: KeyboardEvent) {
		if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
		if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
		event.preventDefault()
		turn(event.key === 'ArrowLeft' ? 1 : -1)
	}
	// A tap or click on the page's outer thirds turns it, within a thumb's reach on a folded phone; the middle third and any control keep theirs.
	function click(event: MouseEvent) {
		if ((window.visualViewport?.scale ?? 1) > 1) return
		if (event.target instanceof Element && Predicate.isNotNull(event.target.closest('a, button'))) return
		const frame = node.getBoundingClientRect()
		if (frame.width <= 0) return
		const at = (event.clientX - frame.left) / frame.width
		if (at > 1 / 3 && at < 2 / 3) return
		turn(at <= 1 / 3 ? 1 : -1)
	}
	return watch<never>(() => {
		parent.addEventListener('keydown', keydown)
		node.addEventListener('click', click)
		node.addEventListener('pointercancel', reset)
		node.addEventListener('scrollend', reset)
		const frame = requestAnimationFrame(() => {
			if (options.place && Math.abs(slot.getBoundingClientRect().left - node.getBoundingClientRect().left) > 1) {
				slot.scrollIntoView({behavior: 'instant', block: 'nearest', inline: 'start'})
			}
		})
		return () => {
			cancelAnimationFrame(frame)
			parent.removeEventListener('keydown', keydown)
			node.removeEventListener('click', click)
			node.removeEventListener('pointercancel', reset)
			node.removeEventListener('scrollend', reset)
		}
	})
}

function settledPage(node: HTMLElement) {
	return Stream.filterMap(
		Predicate.hasProperty(node, 'onscrollend')
			? Stream.fromEventListener(node, 'scrollend')
			: Stream.debounce(Stream.fromEventListener(node, 'scroll', {passive: true}), '120 millis'),
		Filter.fromPredicateOption(() => {
			const frame = node.getBoundingClientRect()
			if (frame.width <= 0) return Option.none()
			const slot = node.children.item(Number.round(Math.abs(node.scrollLeft) / frame.width, 0))
			if (Predicate.isNull(slot) || Math.abs(slot.getBoundingClientRect().left - frame.left) > 1) return Option.none()
			return Option.filter(Number.parse(slot.getAttribute('data-turn') ?? ''), Schema.is(Schema.Natural))
		})
	)
}

const Pager = Mount.makeStream(
	'Opm/Pager',
	{args: {placed: Schema.Natural, renderer: Schema.Natural, selection: Schema.String}},
	(node: unknown, initial, changes) =>
		changes.pipe(
			Stream.mapAccum(Function.constant(-1), (previous, state) => [
				state.placed,
				[{place: previous !== state.placed, state}]
			]),
			Stream.switchMap(change => {
				const state = change.state
				if (!(node instanceof HTMLElement) || state.renderer !== initial.renderer) return Stream.empty
				const slot = node.querySelector(`[data-turn="${CSS.escape(state.selection)}"]`)
				if (Predicate.isNull(slot)) return Stream.empty
				return Stream.merge(
					navigation(node, slot, {place: change.place}),
					settledPage(node).pipe(
						Stream.filter(page => `${page}` !== state.selection),
						Stream.map(page => ({from: state.selection, page, placed: state.placed, renderer: state.renderer}))
					)
				)
			})
		)
)

// The reader takes focus as it opens, so the arrow keys turn pages without a click; a field being typed in keeps it.
const ReaderFocus = Mount.make('Opm/ReaderFocus', {}, (node: unknown) =>
	Effect.sync(() => {
		if (!(node instanceof HTMLElement)) return Component.noop
		if (node.ownerDocument.activeElement?.matches('input, textarea, select') !== true) node.focus({preventScroll: true})
		return Component.noop
	})
)

// The chapter's pages in a strip, one page or the two of a spread to a slot, turned by swipe, by a tap on either side and by the arrow keys.
function strip<M>(h: WebHost<M>, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	return screen
		.watch(h.div, Mount.map(WatchLayout({}), readerSized))
		.onMount(ReaderFocus({}))
		.key(reader.id)
		.class('split-page')
		.style({
			...positioned,
			...clipped,
			background: colors.canvas,
			minHeight: '0',
			touchAction: 'pan-x pinch-zoom',
			userSelect: 'none'
		})
		.attrs({'aria-keyshortcuts': 'ArrowLeft ArrowRight', 'aria-label': reader.title, tabindex: '0'})
		.children(
			!reader.ready &&
				(reader.waiting
					? h.span.class('opm-spinner').attrs({'aria-label': `Loading ${reader.title}`, role: 'status'})
					: h.div
							.class('split-state')
							.style(statusMessage)
							.children(
								h.span.style({color: colors.error}).children(Icon(h, 'exclamationmark.triangle', 24)),
								h.p.attr('role', 'status').children(`Couldn’t Load ${reader.title}`)
							)),
			reader.ready &&
				screen
					.watch(
						h.div,
						Mount.map(
							Pager({placed: reader.placed, renderer: screen.renderer, selection: reader.selection}),
							Message.Turned
						)
					)
					.key(`strip:${screen.renderer}`)
					.class('split-strip')
					.style({
						inset: '0',
						overflowX: 'auto',
						overflowY: 'hidden',
						overscrollBehaviorX: 'contain',
						scrollbarWidth: 'none',
						touchAction: 'pan-x pinch-zoom'
					})
					.attr('aria-label', 'Pages')
					.children(
						Array.map(screen.turns, turn =>
							h.div
								.key(turn.key)
								.attrs({'aria-hidden': turn.key === reader.selection ? undefined : 'true', 'data-turn': turn.key})
								.children(
									// A slot whose pages are not mounted yet, as after a run of quick turns, waits visibly.
									Array.isReadonlyArrayEmpty(turn.pages) &&
										h.span.key('wait').class('opm-spinner').attrs({'aria-label': 'Loading page', role: 'status'}),
									Array.isReadonlyArrayNonEmpty(turn.pages) &&
										// The turn's pages laid out as a spread, or alone.
										h.div
											.class('split-paper')
											.style({
												...fill,
												...grid,
												...passive,
												'--spread-columns': Option.getOrUndefined(
													Option.map(Option.fromUndefinedOr(spreadFrame(turn.pages, screen.readerSize)), found => {
														const width = found.left.width + found.right.width
														const available = `min(calc(100% - var(--reader-seam)), ${width}px)`
														return `calc(${available} * ${found.left.width / width}) calc(${available} * ${found.right.width / width})`
													})
												),
												columnGap: 'var(--reader-seam)',
												gridTemplateColumns: 'var(--spread-columns, minmax(0, 1fr) minmax(0, 1fr))',
												gridTemplateRows: 'minmax(0, 1fr)',
												justifyContent: 'center'
											})
											.key('paper')
											.children(
												Array.map(turn.pages, page =>
													h.div
														.key(`${page.index}`)
														.class('split-leaf')
														.style({minHeight: '0', placeItems: 'center'})
														.attr('data-side', page.side)
														.children(
															// The spinner stands where the page will, until the page draws over it.
															!page.failed &&
																!page.drawn &&
																h.span
																	.key('wait')
																	.class('opm-spinner')
																	.attrs({'aria-label': 'Loading page', role: 'status'}),
															page.failed
																? h.span
																		.class('split-page-status')
																		.style({...statusMessage, gap: '8px', margin: '0'})
																		.attrs({role: 'status'})
																		.children(
																			h.span.style({color: colors.progress}).children(Icon(h, 'arrow.clockwise', 20)),
																			`Retrying Page ${Number.increment(page.page)}`
																		)
																: screen
																		.watch(
																			h.img,
																			Mount.map(PageShape({src: page.src}), aspect =>
																				imaged(page.index, page.src, aspect, screen.renderer)
																			)
																		)
																		.key(page.src)
																		.attrs({
																			alt: `Page ${Number.increment(page.page)}`,
																			draggable: 'false',
																			referrerpolicy: 'no-referrer',
																			src: scanPath(page.src)
																		})
														)
												)
											)
								)
						),
						// Until the next chapter's pages arrive, its place at the end of the strip names it.
						Predicate.isNotUndefined(screen.edge) &&
							h.span
								.key('edge')
								.class('split-page-status')
								.style({
									...statusMessage,
									color: screen.edge.failed ? colors.error : undefined,
									gap: '8px',
									margin: '0'
								})
								.attrs({
									'aria-hidden': screen.edge.selected ? undefined : 'true',
									'data-turn': screen.edge.key,
									role: 'status'
								})
								.children(
									screen.edge.failed && Icon(h, 'exclamationmark.triangle', 20),
									screen.edge.failed
										? `Couldn’t Load Chapter ${screen.edge.number}`
										: `Loading Chapter ${screen.edge.number}`
								)
					)
		)
}

// The reader fills the screen: Back, the chapter and where you are in it over the pages.
export function ReaderPage<M>(h: WebHost<M>, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	const place = Predicate.isUndefined(screen.reading) ? '' : `${screen.reading.page} of ${screen.reading.count}`
	const line =
		screen.saveProblem ?? pipe([screen.notice ?? '', place], Array.filter(String.isNonEmpty), Array.join(' · '))
	return h.main
		.class('split-reader')
		.attr('data-opm', '')
		.style({
			...clipped,
			background: colors.canvas,
			color: colors.ink,
			flexDirection: 'column',
			fontFamily: 'var(--font-sans)',
			fontSize: '13px',
			lineHeight: '19px'
		})
		.children(
			h.header
				.class('split-head')
				.style(container)
				.children(
					screen.selection
						.back(RowLink(h, Option.some(OpmRoute.print(OpmRoute.Library({params: {}, search: {}})))), ROW_OPEN)
						.class('split-back')
						.attr('aria-label', 'Back')
						.children(Icon(h, 'chevron.left', 16)),
					h.h1.children(reader.title),
					!String.isEmpty(line) &&
						h.span
							.attr('role', Predicate.isNotUndefined(screen.saveProblem ?? screen.notice) ? 'alert' : 'status')
							.style({
								...muted,
								...clipped,
								flex: '1 1 0',
								fontFamily: 'var(--font-mono)',
								fontSize: '12px',
								fontVariantNumeric: 'tabular-nums',
								minWidth: '0',
								textOverflow: 'ellipsis'
							})
							.children(line)
				),
			strip(h, screen, reader)
		)
}
