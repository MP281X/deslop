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
	Record,
	Schema,
	String,
	Stream,
	pipe
} from 'effect'

import {Component, Mount} from 'effect/ui'

import {couldNotLoad, readingOf} from '@deslop/components/format'
import {STATE_SYMBOLS, sectionOf} from '@deslop/components/sections'
import {Empty, Spinner} from '@deslop/components/web/feedback'
import {WatchLayout, watch} from '@deslop/components/web/layout'
import type {WebHost} from '@deslop/components/web/page'
import {Leaf, PageStatus, Paper, Reader, ReaderPage, Scan, Scrubber, Strip, Turn} from '@deslop/components/web/reader'

import type {OpmScreen} from '#app'

import {chapterTitle} from '#chapters/contract.ts'
import {pageAspect, pageImage} from '#downloads/screen.ts'
import {SECTIONS, loadingChapter, sectionPath} from '#library/screen.ts'
import {imaged, readerSized, Message} from '#navigation/screen.ts'
import {spreadFrame, LOADING_PAGE, PAGE_WORDS} from '#reader/screen.ts'
import {scanPath, scanBounds} from '#reader/shared.ts'

// The scrubber's arrows as turns: it runs right to left as the pages do, so ← and ↑ go on and → and ↓ go back.
const SCRUB_STEPS: Readonly<Record<string, number>> = {ArrowDown: -1, ArrowLeft: 1, ArrowRight: -1, ArrowUp: 1}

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

// Which third of the page a tap or click landed in, none on a control, on the bar or scrubber, or while the page is zoomed: the outer thirds turn the page, the middle one shows the chapter, its page and Back.
function thirdOf(node: HTMLElement, event: MouseEvent) {
	if ((window.visualViewport?.scale ?? 1) > 1) return undefined
	if (
		event.target instanceof Element &&
		Predicate.isNotNull(event.target.closest('a, button, input, header, footer'))
	) {
		return undefined
	}
	const frame = node.getBoundingClientRect()
	if (frame.width <= 0) return undefined
	const at = (event.clientX - frame.left) / frame.width
	if (at <= 1 / 3) return 'left' as const
	return at >= 2 / 3 ? ('right' as const) : ('middle' as const)
}

// The chapter, its page and Back over the pages: shown for two seconds, or hidden at once by a tap while they show.
function chrome(reader: Element, options: {readonly tapped: boolean}) {
	if (options.tapped && reader.hasAttribute('data-chrome')) {
		return Effect.sync(() => reader.removeAttribute('data-chrome'))
	}
	return pipe(
		Effect.sync(() => reader.setAttribute('data-chrome', '')),
		Effect.andThen(Effect.sleep('2 seconds')),
		Effect.andThen(Effect.sync(() => reader.removeAttribute('data-chrome')))
	)
}

// Whether a mouse moved over the line of the bar or the scrubber, which reveals them; a finger never does, so a touch on a hybrid screen still reaches the page under the hidden controls.
function overChrome(node: HTMLElement, event: PointerEvent) {
	if (event.pointerType !== 'mouse') return false
	return Array.some(Array.fromIterable(node.querySelectorAll(':scope > header, :scope > footer')), line => {
		const frame = line.getBoundingClientRect()
		return Number.between(event.clientY, {maximum: frame.bottom, minimum: frame.top})
	})
}

// On the reader: the chapter, its page and Back show over the pages for two seconds as each chapter opens, also when reading flows on into the next, and on a tap in the middle of the page, a newer reveal restarting the two seconds; they also stay while a mouse rests on their line (`data-pointed`).
const ReaderChrome = Mount.makeStream(
	'Opm/ReaderChrome',
	{args: {chapter: Schema.String}},
	(node: unknown, _args, chapters) => {
		if (!(node instanceof HTMLElement)) return Stream.empty
		const taps = Stream.filter(
			Stream.fromEventListener<MouseEvent>(node, 'click'),
			event => thirdOf(node, event) === 'middle'
		)
		const pointed = pipe(
			Stream.fromEventListener<PointerEvent>(node, 'pointermove', {passive: true}),
			Stream.map(event => overChrome(node, event)),
			Stream.merge(Stream.as(Stream.fromEventListener(node, 'pointerleave'), false)),
			Stream.changes,
			Stream.tap(inside => Effect.sync(() => node.toggleAttribute('data-pointed', inside))),
			Stream.drain
		)
		return pipe(
			chapters,
			Stream.as(false),
			Stream.merge(Stream.as(taps, true)),
			Stream.switchMap(tapped => Stream.fromEffect(chrome(node, {tapped}))),
			Stream.drain,
			Stream.merge(pointed)
		)
	}
)

// Only keys and taps request smooth scrolling. Catching up with a settled swipe never moves the strip.
function navigation(node: HTMLElement, slot: Element, options: {readonly place: boolean}) {
	// The keys reach the whole reader: its page and the scrubber at its foot.
	const parent = node.closest<HTMLElement>('[data-reader]')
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
	// ← turns to the next page and → back, as the pages read; Space turns to the next and Shift+Space back, as a book reader's does.
	function keydown(event: KeyboardEvent) {
		if (event.altKey || event.metaKey || event.ctrlKey) return
		// The scrubber's arrows turn as the page's do, a spread at a time, so a step never lands inside the spread shown and snaps back; its other keys stay its own.
		if (event.target instanceof HTMLInputElement) {
			pipe(
				SCRUB_STEPS,
				Record.get(event.key),
				Option.map(step => {
					event.preventDefault()
					turn(step)
				})
			)
			return
		}
		if (event.key === ' ') {
			event.preventDefault()
			turn(event.shiftKey ? -1 : 1)
			return
		}
		if (event.shiftKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
		event.preventDefault()
		turn(event.key === 'ArrowLeft' ? 1 : -1)
	}
	// A tap or click on the page's outer thirds turns it, within a thumb's reach on a folded phone; the middle third is the chrome's, and any control keeps its own.
	function click(event: MouseEvent) {
		const third = thirdOf(node, event)
		if (third === 'left') turn(1)
		if (third === 'right') turn(-1)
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

// The reader takes focus as it opens, so the arrow keys and Space turn pages without a click; a field being typed in keeps it. Focus it was handed draws no ring over the pages, even as keys turn them, and focus that arrives by Tab draws it at once.
const ReaderFocus = Mount.make('Opm/ReaderFocus', {}, (node: unknown) =>
	Effect.sync(() => {
		if (!(node instanceof HTMLElement)) return Component.noop
		if (node.ownerDocument.activeElement?.matches('input, textarea, select') === true) return Component.noop
		node.setAttribute('data-handed', '')
		node.addEventListener(
			'blur',
			() => {
				node.removeAttribute('data-handed')
			},
			{once: true}
		)
		node.focus({preventScroll: true})
		return Component.noop
	})
)

// The chapter's pages in a strip, one page or the two of a spread to a slot, turned by swipe, by a tap on either side and by the arrow keys.
function strip<M>(h: WebHost<M>, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	return screen
		.watch(ReaderPage(h, reader.title), Mount.map(WatchLayout({}), readerSized))
		.onMount(ReaderFocus({}))
		.key(reader.id)
		.children(
			!reader.ready &&
				(reader.waiting
					? Spinner(h, readingOf(reader.title))
					: Empty(h, {symbol: STATE_SYMBOLS.failed, title: couldNotLoad(reader.title), tone: 'error'})),
			reader.ready &&
				screen
					.watch(
						Strip(h),
						Mount.map(
							Pager({placed: reader.placed, renderer: screen.renderer, selection: reader.selection}),
							Message.Turned
						)
					)
					.key(`strip:${screen.renderer}`)
					.children(
						Array.map(screen.turns, turn =>
							Turn(h, {current: turn.key === reader.selection, key: turn.key}).children(
								// A slot whose pages are not mounted yet, as after a run of quick turns, waits visibly.
								Array.isReadonlyArrayEmpty(turn.pages) && Spinner(h, LOADING_PAGE).key('wait'),
								Array.isReadonlyArrayNonEmpty(turn.pages) &&
									Paper(
										h,
										Option.map(Option.fromUndefinedOr(spreadFrame(turn.pages, screen.readerSize)), found => {
											const width = found.left.width + found.right.width
											const available = `min(calc(100% - var(--reader-seam)), ${width}px)`
											return `calc(${available} * ${found.left.width / width}) calc(${available} * ${found.right.width / width})`
										})
									)
										.key('paper')
										.children(
											Array.map(turn.pages, page =>
												Leaf(h, page.side)
													.key(`${page.index}`)
													.children(
														// The spinner stands where the page will, until the page draws over it.
														!page.failed && !page.drawn && Spinner(h, LOADING_PAGE).key('wait'),
														page.failed
															? PageStatus(h, {
																	symbol: 'arrow.clockwise',
																	text: PAGE_WORDS.retrying(page.page),
																	tone: 'progress'
																})
															: screen
																	.watch(
																		Scan(h, {alt: PAGE_WORDS.page(page.page), src: scanPath(page.src)}),
																		Mount.map(PageShape({src: page.src}), aspect =>
																			imaged(page.index, page.src, aspect, screen.renderer)
																		)
																	)
																	.key(page.src)
													)
											)
										)
							)
						),
						// Until the next chapter's pages arrive, its place at the end of the strip names it.
						Predicate.isNotUndefined(screen.edge) &&
							PageStatus(h, {
								symbol: screen.edge.failed ? 'exclamationmark.triangle' : undefined,
								text: screen.edge.failed
									? couldNotLoad(chapterTitle(screen.edge.number))
									: loadingChapter(screen.edge.number),
								tone: screen.edge.failed ? 'error' : undefined
							})
								.key('edge')
								.attrs({'aria-hidden': screen.edge.selected ? undefined : 'true', 'data-turn': screen.edge.key})
					)
		)
}

// The reader fills the screen with the chapter's pages; Back, the chapter and where you are in it show over the pages for a moment as it opens, on a tap in the middle of the page and on hover, and stay while no pages show.
export function ChapterReader<M>(h: WebHost<M>, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	const line =
		screen.saveProblem ?? pipe([screen.notice ?? '', screen.place], Array.filter(String.isNonEmpty), Array.join(' · '))
	return Reader(h, {
		// Back to the section the chapter was opened from.
		back: {
			href: sectionPath(screen.section),
			label: sectionOf(SECTIONS, screen.section).label,
			press: screen.selection.back
		},
		line: Option.liftPredicate(
			{alert: Predicate.isNotUndefined(screen.saveProblem ?? screen.notice), text: line},
			found => String.isNonEmpty(found.text)
		),
		page: strip(h, screen, reader),
		scrubber:
			Predicate.isUndefined(screen.scrub) || screen.scrub.count < 2
				? undefined
				: screen.scrubbed(Scrubber(h, screen.scrub), 'change', screen.scrub.start),
		title: reader.title
	})
		.attr('data-app', 'opm')
		.onMount(ReaderChrome({chapter: reader.title}))
}
