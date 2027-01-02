import './layout.css'

import {
	Array,
	Effect,
	Equal,
	Exit,
	Filter,
	Function,
	MutableRef,
	Number,
	Option,
	Predicate,
	Queue,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Component, Mount} from 'effect/ui'

import {couldNotLoad, readingOf} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'
import {RETRY} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import type {Tone} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {Button} from '@deslop/components/web/controls'
import {ActButton, Empty, Spinner} from '@deslop/components/web/feedback'
import {watch} from '@deslop/components/web/layout'
import {Cinema, MediaImage} from '@deslop/components/web/media'
import type {WebHost} from '@deslop/components/web/page'
import {BarStart, OverlayBar, Subtitle, crumbs} from '@deslop/components/web/shell'
import {textStyle} from '@deslop/components/web/type'

import type {OpmScreen} from '#app.ts'

import {chapterTitle} from '#chapters/contract.ts'
import {ReaderSize} from '#chapters/screen.ts'
import {pageAspect, pageImage} from '#downloads/screen.ts'
import {loadingChapter, sectionPath} from '#library/screen.ts'
import {Message} from '#navigation/screen.ts'
import {LOADING_PAGE, PAGE_WORDS, spreadColumns} from '#reader/screen.ts'
import {scanBounds, scanPath} from '#reader/shared.ts'

type ImageEvent = typeof ImageEvent.Type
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
const PageShape = Mount.makeStream('Opm/PageShape', {args: {src: Schema.String}}, (node, params) =>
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

// Whether a tap or click landed on the page itself rather than on Back.
function onPage(event: MouseEvent) {
	return !(event.target instanceof Element && Predicate.isNotNull(event.target.closest('a, button, header')))
}

// The arrow a mouse presses at a side of the pages: ← on the left third, for the next one, and → on the right. The middle is none, and neither is a finger, which swipes; Safari calls a finger's click a mouse's, so the press before it says which it was.
function sideArrow(press: PointerEvent) {
	if (!(press.currentTarget instanceof Element) || press.pointerType !== 'mouse') return Option.none()
	const frame = press.currentTarget.getBoundingClientRect()
	const at = (press.clientX - frame.left) / frame.width
	if (Number.between(at, {maximum: 2 / 3, minimum: 1 / 3})) return Option.none()
	return Option.some(at < 1 / 2 ? 'ArrowLeft' : 'ArrowRight')
}

// A tap reveals Back for two seconds. A second tap dismisses it, and so does turning by a side.
function chrome(reader: Element, options: {readonly turns: boolean}) {
	if (options.turns || reader.hasAttribute('data-chrome')) {
		return Effect.sync(() => reader.removeAttribute('data-chrome'))
	}
	return pipe(
		Effect.sync(() => reader.setAttribute('data-chrome', '')),
		Effect.andThen(Effect.sleep('2 seconds')),
		Effect.andThen(Effect.sync(() => reader.removeAttribute('data-chrome')))
	)
}

// Whether a mouse moved over the page count and Back, which reveals them; a finger never does, so a touch on a hybrid screen still reaches the page under the hidden controls.
function overChrome(node: HTMLElement, event: PointerEvent) {
	if (event.pointerType !== 'mouse') return false
	return Array.some(Array.fromIterable(node.querySelectorAll(':scope > header')), line => {
		const frame = line.getBoundingClientRect()
		return Number.between(event.clientY, {maximum: frame.bottom, minimum: frame.top})
	})
}

// Keep the pages clear until a tap, keyboard focus or a mouse hovering over the header.
const ReaderChrome = Mount.makeStream('Opm/ReaderChrome', {args: {}}, node => {
	if (!(node instanceof HTMLElement)) return Stream.empty
	// Each click with the arrow of its own press, noted as they happen, so two that wait for a busy page never share one.
	const taps = watch<Option.Option<string>>(out => {
		const arrow = MutableRef.make(Option.none<string>())
		const presses = MutableRef.make(0)
		function press(event: PointerEvent) {
			MutableRef.set(arrow, sideArrow(event))
			MutableRef.increment(presses)
		}
		function click(event: MouseEvent) {
			// The second half of a double click that opened the chapter is no press on its pages.
			if (!onPage(event) || event.detail > MutableRef.get(presses)) return
			Queue.offerUnsafe(out, MutableRef.getAndSet(arrow, Option.none()))
		}
		node.addEventListener('pointerdown', press, {passive: true})
		node.addEventListener('click', click)
		return () => {
			node.removeEventListener('pointerdown', press)
			node.removeEventListener('click', click)
		}
	})
	const pointed = pipe(
		Stream.fromEventListener<PointerEvent>(node, 'pointermove', {passive: true}),
		Stream.map(event => overChrome(node, event)),
		Stream.merge(Stream.as(Stream.fromEventListener(node, 'pointerleave'), false)),
		Stream.changes,
		Stream.tap(inside => Effect.sync(() => node.toggleAttribute('data-pointed', inside))),
		Stream.drain
	)
	return pipe(
		taps,
		// A side turns the page as its arrow key does.
		Stream.tap(
			Option.match({
				onNone: () => Effect.void,
				onSome: key =>
					Effect.sync(() => node.dispatchEvent(new KeyboardEvent('keydown', {bubbles: true, cancelable: true, key})))
			})
		),
		Stream.switchMap(arrow => Stream.fromEffect(chrome(node, {turns: Option.isSome(arrow)}))),
		Stream.drain,
		Stream.merge(pointed)
	)
})

// The page a slot of the strip starts with.
function pageAt(slot: Element) {
	return Option.filter(Number.parse(slot.getAttribute('data-turn') ?? ''), Schema.is(Schema.Natural))
}

function slideTo(place: Element) {
	place.scrollIntoView({
		behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
		block: 'nearest',
		inline: 'start'
	})
}

// The slot nearest to rest, and how far from it the strip stands.
function standing(node: HTMLElement) {
	const frame = node.getBoundingClientRect()
	if (frame.width <= 0) return Option.none()
	const slot = node.children.item(Number.round(Math.abs(node.scrollLeft) / frame.width, 0))
	if (Predicate.isNull(slot)) return Option.none()
	return Option.some({left: slot.getBoundingClientRect().left - frame.left, slot})
}

type StripMoves = {
	// The slot the keys last asked for, until a drag, the wheel or the reader itself moves the strip.
	readonly requested: MutableRef.MutableRef<Option.Option<Element>>
	// Where the strip last stood.
	readonly stood: MutableRef.MutableRef<ReturnType<typeof standing>>
}

// Only keys request smooth scrolling. Catching up with a settled swipe never moves the strip.
function navigation(node: HTMLElement, slot: Element, moves: StripMoves) {
	// The keys reach the whole reader.
	const parent = node.closest<HTMLElement>('[data-reader]')
	if (Predicate.isNull(parent)) return Stream.empty
	function reset() {
		MutableRef.set(moves.requested, Option.none())
	}
	return watch<{from: string; page: number}>(out => {
		// Pages read right to left, so a step of 1, to the left, is the next slot and -1, to the right, the one before.
		// Scroll animation can outlast several key presses, and the page shown follows it a moment later, so each goes on from the last requested slot.
		function turn(step: number, event: KeyboardEvent) {
			const current = pipe(
				MutableRef.get(moves.requested),
				Option.filter(Struct.get('isConnected')),
				Option.getOrElse(Function.constant(slot))
			)
			const next = step > 0 ? current.nextElementSibling : current.previousElementSibling
			if (Predicate.isNull(next)) return
			const chapter = slot.getAttribute('data-of')
			// Another chapter is entered before its pages turn on, or a quick run of keys would pass them unseen. A key held down stops at the chapter's end.
			if (next.getAttribute('data-of') !== chapter && (event.repeat || current.getAttribute('data-of') !== chapter)) {
				return
			}
			MutableRef.set(moves.requested, Option.some(next))
			slideTo(next)
			// Within its chapter a page counts from the key on, so leaving while the strip still moves keeps it. Entering another one can bring its earlier pages in between, which would cut the slide, so that counts once it rests.
			const page = Option.getOrUndefined(pageAt(next))
			if (
				Predicate.isNotUndefined(page) &&
				Array.every([current, next], place => place.getAttribute('data-of') === chapter)
			) {
				Queue.offerUnsafe(out, {from: current.getAttribute('data-turn') ?? '', page})
			}
		}
		// ← turns to the next page and → back, as the pages read; Space and Page Down turn to the next, Shift+Space and Page Up back, as a book reader's do.
		function keydown(event: KeyboardEvent) {
			if (Array.contains([event.altKey, event.metaKey, event.ctrlKey], true)) return
			if (Array.contains([' ', 'PageDown', 'PageUp'], event.key)) {
				event.preventDefault()
				turn(event.key === 'PageUp' || (event.key === ' ' && event.shiftKey) ? -1 : 1, event)
				return
			}
			if (event.shiftKey || !Array.contains(['ArrowLeft', 'ArrowRight'], event.key)) return
			event.preventDefault()
			turn(event.key === 'ArrowLeft' ? 1 : -1, event)
		}
		parent.addEventListener('keydown', keydown)
		node.addEventListener('pointercancel', reset)
		node.addEventListener('wheel', reset, {passive: true})
		return () => {
			parent.removeEventListener('keydown', keydown)
			node.removeEventListener('pointercancel', reset)
			node.removeEventListener('wheel', reset)
		}
	})
}

function slotOf(node: HTMLElement, selection: string) {
	return node.querySelector(`[data-turn="${CSS.escape(selection)}"]`)
}

// Puts the strip on a slot at once, with no slide.
function placeOn(node: HTMLElement, selection: string, moves: StripMoves) {
	const slot = slotOf(node, selection)
	MutableRef.set(moves.requested, Option.none())
	if (
		Predicate.isNotNull(slot) &&
		Math.abs(slot.getBoundingClientRect().left - node.getBoundingClientRect().left) > 1
	) {
		slot.scrollIntoView({behavior: 'instant', block: 'nearest', inline: 'start'})
	}
	MutableRef.set(moves.stood, standing(node))
}

const Pager = Mount.makeStream(
	'Opm/Pager',
	// Before the commit, so the strip stands on its page before anything of it is painted.
	{args: {placed: Schema.Natural, renderer: Schema.Natural, selection: Schema.String}, beforeCommit: true},
	(node, initial, changes) => {
		if (!(node instanceof HTMLElement)) return Stream.empty
		const moves: StripMoves = {requested: MutableRef.make(Option.none()), stood: MutableRef.make(Option.none())}
		placeOn(node, initial.selection, moves)
		return changes.pipe(
			Stream.mapAccum(Function.constant(initial.placed), (previous, state) => [
				state.placed,
				[{place: previous !== state.placed, state}]
			]),
			Stream.switchMap(change => {
				const state = change.state
				if (state.renderer !== initial.renderer) return Stream.empty
				const slot = slotOf(node, state.selection)
				if (Predicate.isNull(slot)) return Stream.empty
				if (change.place) placeOn(node, state.selection, moves)
				return Stream.fromEventListener(node, 'scrollend').pipe(
					Stream.filterMap(
						Filter.fromPredicateOption(() => {
							const stood = Option.getOrUndefined(standing(node))
							if (Predicate.isUndefined(stood) || Math.abs(stood.left) > 1) return Option.none()
							return pageAt(stood.slot)
						})
					),
					Stream.filter(page => `${page}` !== state.selection),
					Stream.map(page => ({from: state.selection, page})),
					Stream.merge(navigation(node, slot, moves)),
					Stream.map(turn => ({...turn, placed: state.placed, renderer: state.renderer}))
				)
			}),
			// A tab can close between the key press and the next browser task. Drain the same turn handler before it goes.
			Stream.merge(
				Stream.unwrap(
					Effect.withFiberSucceed(fiber =>
						watch<never>(() => {
							const finish = fiber.currentDispatcher.flush.bind(fiber.currentDispatcher)
							addEventListener('pagehide', finish)
							return () => removeEventListener('pagehide', finish)
						})
					)
				)
			),
			// Safari counts the places a strip rests on from its far end, so a chapter that joins there pushes the reader on by as many pages. The strip goes back to the page it stood on before that is drawn, and a slide goes on.
			Stream.merge(
				watch<never>(() => {
					// Noted as it scrolls, so a chapter that joins finds where the strip stood before it.
					const pages = node
					function scrolled() {
						MutableRef.set(moves.stood, standing(pages))
					}
					const grown = new MutationObserver(() => {
						const stood = Option.getOrUndefined(MutableRef.get(moves.stood))
						if (Predicate.isUndefined(stood) || !stood.slot.isConnected) return
						const left = stood.slot.getBoundingClientRect().left - node.getBoundingClientRect().left - stood.left
						// A slide moves less than this between two frames.
						if (Math.abs(left) < node.clientWidth / 2) return
						// Scrolling by a distance would stop at the first page passed.
						node.scrollTo({behavior: 'instant', left: node.scrollLeft + left})
						Option.map(MutableRef.get(moves.requested), slideTo)
					})
					node.addEventListener('scroll', scrolled, {passive: true})
					grown.observe(node, {childList: true})
					return () => {
						node.removeEventListener('scroll', scrolled)
						grown.disconnect()
					}
				})
			)
		)
	}
)

// The reader's size, as the page gives it.
const WatchLayout = Mount.makeStream('Opm/WatchLayout', {args: {}}, node =>
	watch<{readonly height: number; readonly width: number}>(out => {
		if (!(node instanceof HTMLElement)) throw new TypeError('The design layout mount needs an HTML element')
		const observer = new ResizeObserver(() => {
			const bounds = node.getBoundingClientRect()
			Queue.offerUnsafe(out, {height: bounds.height, width: bounds.width})
		})
		observer.observe(node)
		return () => observer.disconnect()
	})
)

// The reader takes focus as it opens, so the arrow keys and Space turn pages without a click; a field being typed in keeps it. It takes it back from Retry, which leaves with the press. Focus it was handed draws no ring over the pages, even as keys turn them, and focus that arrives by Tab draws it at once.
const ReaderFocus = Mount.make('Opm/ReaderFocus', {}, node =>
	Effect.sync(() => {
		if (!(node instanceof HTMLElement)) return Component.noop
		const reader = node
		function take() {
			reader.setAttribute('data-handed', '')
			reader.addEventListener(
				'blur',
				() => {
					reader.removeAttribute('data-handed')
				},
				{once: true}
			)
			reader.focus({preventScroll: true})
		}
		reader.addEventListener('click', event => {
			if (event.target instanceof Element && Predicate.isNotNull(event.target.closest('button'))) take()
		})
		if (reader.ownerDocument.activeElement?.matches('input, textarea, select') !== true) take()
		return Component.noop
	})
)

// One slot of the strip, a page or a spread `of` its chapter, keyed by its `data-turn`; VoiceOver reads only the current one.
function Turn<M>(h: WebHost<M>, options: {readonly current: boolean; readonly key: string; readonly of: string}) {
	return h.div
		.key(options.key)
		.attrs({'aria-hidden': options.current ? undefined : 'true', 'data-of': options.of, 'data-turn': options.key})
}

// A slot's pages laid out alone or as a spread; `columns` gives a spread's two tracks so both pages share one scale and meet at the spine. `held`, its pages load out of sight.
function Paper<M>(h: WebHost<M>, columns: Option.Option<string>, options: {readonly held: boolean}) {
	return h.div
		.class('app-paper')
		.attr('data-held', options.held ? '' : undefined)
		.style({'--layout-spread-columns': Option.getOrUndefined(columns)})
}

// What stands where a chapter's pages will, its symbol in the state's tone.
function PageStatus<M>(
	h: WebHost<M>,
	options: {readonly symbol?: SymbolName | undefined; readonly text: string; readonly tone?: Tone | undefined}
) {
	return h.span
		.class('app-page-status')
		.attrs(textStyle('status'))
		.attrs({'data-tone': options.tone, role: 'status'})
		.children(Predicate.isUndefined(options.symbol) ? undefined : Icon(h, options.symbol, 20), options.text)
}

// The chapter's pages in a strip, one page or the two of a spread to a slot, turned by swipe and keyboard.
function strip<M>(h: WebHost<M>, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	if (Predicate.isNotUndefined(screen.readerProblem)) {
		return h.div
			.class('app-reader-page')
			.children(
				Empty(h, {
					actions: Option.toArray(Option.map(screen.readerProblem.act, act => ActButton(h, act, screen.retry))),
					cause: screen.readerProblem.cause,
					symbol: STATE_SYMBOLS.failed,
					title: screen.readerProblem.title,
					tone: 'error'
				})
			)
	}
	function held(turn: OpmScreen['turns'][number]) {
		return reader.held && turn.key === reader.selection
	}
	return (
		screen
			.watch(
				h.div
					.class('app-reader-page')
					.attr('data-focus', 'keyboard')
					.attrs({
						'aria-keyshortcuts': 'ArrowLeft ArrowRight Space Shift+Space PageDown PageUp',
						'aria-label': reader.title,
						tabindex: '0'
					}),
				Mount.map(WatchLayout({}), size => Message.ReaderLayout({size: ReaderSize.make(size)}))
			)
			.onMount(ReaderFocus({}))
			// Measured anew each time a chapter opens, also the same one again.
			.key(`${reader.id}:${screen.renderer}`)
			.children(
				!reader.ready && Spinner(h, readingOf(reader.title)),
				reader.ready &&
					screen
						.watch(
							h.div.class('app-strip').attr('data-focus', 'silent').attrs({'aria-label': 'Pages', tabindex: '-1'}),
							Mount.map(
								Pager({placed: reader.placed, renderer: screen.renderer, selection: reader.selection}),
								Message.Turned
							)
						)
						.key(`strip:${screen.renderer}`)
						.children(
							Array.map(screen.turns, turn =>
								Turn(h, {current: turn.key === reader.selection, key: turn.key, of: `${turn.chapter}`}).children(
									// A slot whose pages are not mounted yet, as after a run of quick turns, or can still pair up anew waits visibly.
									(Array.isReadonlyArrayEmpty(turn.pages) || held(turn)) &&
										Spinner(h, LOADING_PAGE).attr('data-immediate', '').key('wait'),
									Array.isReadonlyArrayNonEmpty(turn.pages) &&
										Paper(h, spreadColumns(turn.pages, screen.readerSize), {held: held(turn)})
											.key('paper')
											.children(
												Array.map(turn.pages, page =>
													h.div
														.class('app-leaf')
														.attr('data-side', page.side)
														.key(`${page.index}`)
														.children(
															// The spinner stands where the page will, until the page draws over it.
															!page.gone &&
																!page.missing &&
																!page.drawn &&
																Spinner(h, LOADING_PAGE).attr('data-immediate', '').key('wait'),
															page.gone &&
																h.span
																	.class('app-page-status')
																	.attrs(textStyle('status'))
																	.attrs({'aria-label': PAGE_WORDS.gone(page.page), role: 'img'})
																	.children(Icon(h, STATE_SYMBOLS.picture, 28)),
															page.missing &&
																Empty(h, {
																	actions: [screen.retry(Button(h), 'click').children('Retry')],
																	symbol: STATE_SYMBOLS.picture,
																	title: couldNotLoad(PAGE_WORDS.lost(page.page))
																}),
															(page.drawn || page.asked) &&
																screen
																	.watch(
																		MediaImage(h).attrs({
																			alt: PAGE_WORDS.page(page.page),
																			referrerpolicy: 'no-referrer',
																			src: scanPath(page.src)
																		}),
																		Mount.map(PageShape({src: page.src}), aspect =>
																			Message.Image({
																				aspect,
																				index: page.index,
																				renderer: screen.renderer,
																				src: page.src,
																				uri: Option.none()
																			})
																		)
																	)
																	.key(page.src)
														)
												)
											)
								)
							),
							// Until the next chapter's pages arrive, its place at the end of the strip names it. Its first page takes over that very slot, so the strip stays on it.
							Predicate.isNotUndefined(screen.edge) &&
								Turn(h, {current: screen.edge.selected, key: screen.edge.key, of: `${screen.edge.number}`}).children(
									PageStatus(h, {
										symbol: screen.edge.failed ? 'exclamationmark.triangle' : undefined,
										text: screen.edge.failed
											? couldNotLoad(chapterTitle(screen.edge.number))
											: loadingChapter(screen.edge.number),
										tone: screen.edge.failed ? 'error' : undefined
									}).key('status')
								)
						)
			)
	)
}

// On phones a tap brings back the chapter title and the way back without a page counter.
export function ChapterReader<M>(h: WebHost<M>, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	// Said once: where the pages would be when none could be had, else here.
	const notice = Option.filter(screen.notice, () => Predicate.isUndefined(screen.readerProblem))
	const alert = Option.isSome(notice)
	const showCount =
		screen.readerSize.width >= 640 && matchMedia('(hover: hover)').matches && String.isNonEmpty(screen.place)
	const text = Option.match(notice, {onNone: Function.constant(screen.place), onSome: Struct.get('text')})
	// The pages stay up on their own, so only an update is worth a button over them.
	const act = pipe(
		notice,
		Option.flatMap(Struct.get('act')),
		Option.filter(offered => !Equal.equals(offered, RETRY))
	)
	const back = {href: sectionPath(screen.section), label: 'OPM', press: screen.selection.back}
	return Cinema(h)
		.attrs({'data-app': 'opm', 'data-reader': ''})
		.children(
			strip(h, screen, reader),
			OverlayBar(h).children(
				BarStart(h).children(
					...crumbs(h, {app: 'opm', name: 'OPM', opened: Option.some({back: Option.some(back), title: reader.title})})
				),
				(alert || showCount) &&
					Subtitle(h)
						.key(`${alert}`)
						.attrs(alert ? textStyle('status') : {})
						.attrs({'data-tone': alert ? 'error' : undefined, role: alert ? 'alert' : 'status', title: text})
						.children(alert && Icon(h, 'exclamationmark.triangle', 14), text),
				Option.getOrUndefined(Option.map(act, offered => ActButton(h, offered, screen.retry).key('act')))
			)
		)
		.onMount(ReaderChrome({}))
}
