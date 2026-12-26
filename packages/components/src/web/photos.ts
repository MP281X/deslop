import './system.css'
import './photos.css'

import {
	Array,
	Effect,
	Function,
	MutableRef,
	Number,
	Option,
	Predicate,
	Record,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'

import {Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {IconButton} from './controls.ts'
import {Icon} from './icon.ts'
import {hasModifier, watch} from './layout.ts'
import {Markdown} from './markdown.ts'
import {RowLink} from './menu.ts'
import {rowOf} from './split.ts'

import type {Press, SymbolName} from '#src/shared/model.ts'
import type {PaneRead} from '#src/shared/panes.ts'

// How long after the viewer opens a second click still belongs to the double click that opened it.
const DOUBLE_CLICK_MS = 500
const TURNS: Readonly<Record<string, number>> = {ArrowLeft: -1, ArrowRight: 1}

// Where the viewer stands: the slot that fills its strip, counted from 1.
function shown(strip: HTMLElement) {
	return strip.clientWidth <= 0 ? 1 : Number.increment(Number.round(strip.scrollLeft / strip.clientWidth, 0))
}

// Where a picture is drawn inside its own box, which it fills but for the black at two of its sides.
function drawn(image: HTMLImageElement) {
	const box = image.getBoundingClientRect()
	const scale = Number.min(box.width / image.naturalWidth, box.height / image.naturalHeight)
	const width = image.naturalWidth * scale
	const height = image.naturalHeight * scale
	return {height, left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width}
}

// The viewer also owns keys when the focused button has gone.
function belongsTo(dialog: HTMLElement, event: KeyboardEvent) {
	return event.target === document.body || (event.target instanceof Node && dialog.contains(event.target))
}

function scrollsPage(event: KeyboardEvent, page: HTMLElement) {
	if (!Array.contains(['ArrowDown', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp'], event.key)) return false
	if (!page.contains(document.activeElement)) page.focus({preventScroll: true})
	return true
}

function pictureIndex(frame: HTMLElement) {
	return Option.getOrElse(Number.parse(frame.dataset['frame'] ?? frame.dataset['placed'] ?? ''), Function.constant(0))
}

// Whether a press on a slide missed its picture.
function isBeside(target: Element, event: MouseEvent) {
	if (!(target instanceof HTMLImageElement) || target.naturalWidth === 0) return target.matches('[data-slide]')
	const box = drawn(target)
	return (
		Math.abs(event.clientX - box.left - box.width / 2) > box.width / 2 ||
		Math.abs(event.clientY - box.top - box.height / 2) > box.height / 2
	)
}

// A double tap or click zooms a picture to its own size around that spot, and back. One not there yet stays as it is.
function zoom(event: MouseEvent) {
	if (!(event.target instanceof HTMLImageElement)) return
	const slide = event.target.closest('[data-slide]')
	const whole = slide?.querySelector<HTMLImageElement>('img:not([data-small])')
	if (Predicate.isNullish(slide) || Predicate.isNullish(whole) || whole.naturalWidth === 0) return
	const box = drawn(event.target)
	const across = (event.clientX - box.left) / box.width
	const down = (event.clientY - box.top) / box.height
	slide.toggleAttribute('data-zoomed')
	slide.scrollTo({
		left: whole.offsetLeft + across * whole.offsetWidth - slide.clientWidth / 2,
		top: whole.offsetTop + down * whole.offsetHeight - slide.clientHeight / 2
	})
}

// A later turn can be the first request for a lazy image. Its own retries must not start another round.
function firstFailure(event: Event) {
	if (!(event.target instanceof HTMLImageElement)) return false
	event.target.toggleAttribute('hidden', String.isEmpty(event.target.alt))
	return !event.target.hasAttribute('data-retried')
}

// The stream can hide short restarts. Stop retrying missing files once it is healthy.
const everySecond = Stream.tick('1 second')
const attempts = Stream.take(everySecond, 4)

function retry(dialog: HTMLDialogElement) {
	for (const image of dialog.querySelectorAll('img')) {
		if (image.complete && image.naturalWidth === 0) {
			image.setAttribute('data-retried', '')
			image.hidden = false
			image.setAttribute('src', image.src)
		}
	}
}

// The viewer opens on the picture tapped; ← and →, its buttons or a tap on a small picture turn the pictures, a double tap or click zooms one to its full size over the page and back, and a click on the black around a picture closes it as Escape does.
const LightboxPlace = Mount.makeStream(
	'PhotoLightboxPlace',
	{args: {connected: Schema.Boolean, index: Schema.Int}},
	(dialog: HTMLDialogElement, initial, changes) =>
		watch<never>(() => {
			const found = dialog.querySelector<HTMLElement>('[data-strip]')
			const place = dialog.querySelector<HTMLElement>('[data-place]')
			const content = dialog.querySelector<HTMLElement>('[data-page]')
			if (Predicate.isNull(found) || Predicate.isNull(content)) return Function.constVoid
			const page = content
			// Every handler below turns this strip, found once as the viewer opens.
			const strip = found
			const openedAt = performance.now()
			// The page takes the shape of the picture it opens on, which its tile has mostly drawn already, and keeps it, so that no other picture moves the page.
			function fit() {
				const small = strip.querySelector<HTMLImageElement>('img[data-small]')
				if (Predicate.isNull(small) || String.isNonEmpty(dialog.style.getPropertyValue('--shape'))) return
				for (const image of document.images) {
					if (image.src === small.src && image.naturalHeight > 0) {
						const shape = image.naturalWidth / image.naturalHeight
						dialog.style.setProperty('--shape', `${Number.clamp(shape, {maximum: 2.2, minimum: 0.46})}`)
						dialog.toggleAttribute('data-wide', shape > 1.2)
						return
					}
				}
				small.addEventListener('load', fit, {once: true})
			}
			fit()
			// The picture it is headed for: where a key or button sends it, and where a swipe settles, so a resize mid-turn lands on a whole picture.
			const aim = MutableRef.make(initial.index)
			// Whether a picture stood zoomed over the page, which it then stops.
			function rest() {
				const zoomed = strip.querySelector('[data-zoomed]')
				zoomed?.removeAttribute('data-zoomed')
				return Predicate.isNotNull(zoomed)
			}
			function settle(behavior: ScrollBehavior) {
				strip.scrollTo({behavior, left: MutableRef.get(aim) * strip.clientWidth})
			}
			// A turn to the picture beside the one it is headed for: the slot itself, so a swipe, a key and a button move one way.
			function turn(step: number) {
				if (strip.clientWidth <= 0) return
				const zoomed = rest()
				MutableRef.set(
					aim,
					Number.clamp(MutableRef.get(aim) + step, {maximum: Number.decrement(strip.children.length), minimum: 0})
				)
				settle(zoomed || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth')
			}
			function settled() {
				MutableRef.set(aim, Number.decrement(shown(strip)))
			}
			const marked = MutableRef.make('')
			// Where it stands among the pictures there now; the others stay out of reach of a screen reader.
			function mark() {
				const slides = Array.fromIterable(strip.children)
				const at = Number.decrement(shown(strip))
				const words = `${Number.increment(at)} of ${slides.length}`
				if (words === MutableRef.get(marked)) return
				MutableRef.set(marked, words)
				// Nothing stands before the first picture or after the last. A button that goes quiet under the keyboard hands its focus to the page, where the arrows still turn.
				for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-turn]')) {
					const ends = button.dataset['turn'] === '-1' ? at <= 0 : at >= Number.decrement(slides.length)
					if (ends && button === document.activeElement) page.focus({preventScroll: true})
					button.disabled = ends
				}
				// Read out as it changes, so the same words are not written again.
				if (Predicate.isNotNull(place) && slides.length > 1 && place.textContent !== words) place.textContent = words
				Array.forEach(slides, (slide, index) => {
					if (index === at) slide.removeAttribute('aria-hidden')
					else slide.setAttribute('aria-hidden', 'true')
				})
				// The small pictures are one stop for Tab, at the one shown, which the keyboard's focus follows.
				const small = Array.fromIterable(dialog.querySelectorAll<HTMLElement>('[data-frame]'))
				const within = Array.some(small, frame => frame === document.activeElement)
				Array.forEach(small, (frame, index) => {
					frame.setAttribute('tabindex', index === at ? '0' : '-1')
					if (index === at) frame.setAttribute('aria-current', 'true')
					else frame.removeAttribute('aria-current')
					if (index === at && within) frame.focus({preventScroll: true})
				})
			}
			// Also with the focus on nothing, as after a button that went.
			function keydown(event: KeyboardEvent) {
				if (!belongsTo(dialog, event)) return
				// Escape takes a zoomed picture back to its place first.
				if (event.key === 'Escape' && rest()) event.preventDefault()
				if (hasModifier(event) || event.shiftKey) return
				// What scrolls does so from the buttons at the foot too: the browser moves what has the focus.
				if (scrollsPage(event, page)) return
				const direction = Option.getOrUndefined(Record.get(TURNS, event.key))
				if (Predicate.isUndefined(direction)) return
				// A wide table with the focus scrolls sideways itself.
				if (document.activeElement?.matches('[role="region"]') === true) return
				event.preventDefault()
				turn(direction)
			}
			function click(event: MouseEvent) {
				if (!(event.target instanceof Element)) return
				const step = event.target.closest<HTMLElement>('[data-turn]')
				if (Predicate.isNotNull(step)) {
					turn(Option.getOrElse(Number.parse(step.dataset['turn'] ?? ''), Function.constant(0)))
					return
				}
				const frame = event.target.closest<HTMLElement>('[data-frame], [data-placed]')
				if (Predicate.isNotNull(frame)) {
					// It shows large at once, in sight also where the page had scrolled past it.
					MutableRef.set(aim, pictureIndex(frame))
					settle('instant')
					strip.scrollIntoView({behavior: 'instant', block: 'nearest'})
					return
				}
				// The black around a picture closes the viewer, as Escape does; the page's controls do their own work.
				if (event.timeStamp - openedAt < DOUBLE_CLICK_MS) return
				if (event.target === strip || (strip.contains(event.target) && isBeside(event.target, event))) {
					dialog.dispatchEvent(new Event('cancel', {cancelable: true}))
				}
			}
			function doubleClick(event: MouseEvent) {
				if (event.timeStamp - openedAt >= DOUBLE_CLICK_MS) zoom(event)
			}
			document.addEventListener('keydown', keydown)
			dialog.addEventListener('click', click)
			dialog.addEventListener('dblclick', doubleClick)
			strip.addEventListener('scroll', mark, {passive: true})
			strip.addEventListener('scrollend', settled)
			// A window resized mid-turn keeps the picture it was headed for, whole.
			const resized = new ResizeObserver(() => settle('instant'))
			resized.observe(strip)
			// Pictures that land after it opens, or anew at other addresses, take their place in the count and out of a screen reader's reach.
			const arrivals = new MutationObserver(() => {
				fit()
				MutableRef.set(marked, '')
				mark()
			})
			arrivals.observe(strip, {childList: true})
			// It opens on the picture tapped, already in place, never sliding there.
			const frame = requestAnimationFrame(() => {
				settle('instant')
				mark()
			})
			return () => {
				cancelAnimationFrame(frame)
				// Its tile takes the focus once the viewer closes, so a keyboard carries on from it, also after a reload.
				requestAnimationFrame(() => {
					if (dialog.isConnected || document.activeElement !== document.body) return
					document.querySelector<HTMLElement>(rowOf(dialog))?.focus({preventScroll: true})
				})
				document.removeEventListener('keydown', keydown)
				dialog.removeEventListener('click', click)
				dialog.removeEventListener('dblclick', doubleClick)
				strip.removeEventListener('scroll', mark)
				strip.removeEventListener('scrollend', settled)
				resized.disconnect()
				arrivals.disconnect()
			}
		}).pipe(
			Stream.merge(Stream.switchMap(changes, state => (state.connected ? attempts : everySecond))),
			Stream.merge(
				Stream.fromEventListener<Event>(dialog, 'error', true).pipe(
					Stream.filter(firstFailure),
					Stream.switchMap(Function.constant(attempts))
				)
			),
			Stream.merge(Stream.fromEventListener(window, 'online')),
			Stream.tap(() => Effect.sync(() => retry(dialog))),
			Stream.drain
		)
)

// A way out of the viewer at its foot, in a new tab, such as to the post a picture is from.
export function LightboxLink<M>(
	h: Html.H<M>,
	options: {readonly href: string; readonly label: string; readonly symbol: SymbolName}
) {
	return h.a
		.class('ui-icon-button')
		.attrs({'aria-label': options.label, href: options.href, rel: 'noreferrer', target: '_blank', title: options.label})
		.children(Icon(h, options.symbol))
}

export type LightboxOptions<M> = {
	// At its foot, before ✕: icon buttons and links, first the one filled by `data-variant` where there is one.
	readonly actions: View.Input<M>
	// The app's name in the catalog, whose colour marks the picture shown.
	readonly app: string
	readonly connected: boolean
	readonly dismiss: Press
	// The address of its tile.
	readonly href: string
	readonly index: number
	readonly label: string
	// Before `origin`.
	readonly mark: View.Input<M>
	// Over the summary, such as why a save is stuck.
	readonly note?: string | undefined
	// Where it is from and since when.
	readonly origin: string
	// What is said over it, such as a write that failed: nothing of the page under it shows.
	readonly over: readonly View.Input<M>[]
	readonly pictures: readonly string[]
	// The site name when the logo stands in for it visually, read out by screen readers.
	readonly site?: string | undefined
	// The one it opens on, small, as this device already has it: under the whole one until that comes, or in its place offline.
	readonly small: Option.Option<string>
	readonly summary: string
	readonly tags: readonly string[]
	// A picture's small copy.
	readonly thumbnail: (picture: string) => string
	// What it says, in Markdown that places its pictures by their number, read once it opens. A shape is a picture's width over its height.
	readonly words: {
		readonly read: PaneRead
		readonly retry: Press
		readonly shapes: Readonly<Record<string, number>>
		readonly text: string
	}
}

function facts<M>(h: Html.H<M>, options: LightboxOptions<M>) {
	return RowLink(h, Option.some(options.href))
		.attrs({draggable: 'false', tabindex: '-1'})
		.class('ui-lightbox-facts')
		.children(
			h.p
				.class('ui-lightbox-origin')
				.children(
					options.mark,
					Predicate.isNotUndefined(options.site) && h.span.class('ui-hidden').children(`${options.site}, `),
					h.span.children(options.origin)
				),
			h.h2.children(options.label),
			Predicate.isNotUndefined(options.note) && h.p.class('ui-lightbox-note').children(options.note),
			String.isNonEmpty(options.summary) && h.p.children(options.summary),
			Array.isReadonlyArrayNonEmpty(options.tags) &&
				h.ul.class('ui-lightbox-tags').children(Array.map(options.tags, tag => h.li.key(tag).children(tag)))
		)
}

// Every picture small, the shown one marked.
function frames<M>(h: Html.H<M>, options: LightboxOptions<M>) {
	return h.div
		.class('ui-lightbox-frames')
		.attr('data-many', options.pictures.length > 12 ? '' : undefined)
		.children(
			Array.map(options.pictures, (picture, at) =>
				h.button
					.key(picture)
					.attrs({'aria-label': `Picture ${Number.increment(at)} of ${options.pictures.length}`, 'data-frame': `${at}`})
					.children(
						h.img.attrs({
							alt: '',
							// After the large one.
							fetchpriority: 'low',
							loading: 'lazy',
							src: options.thumbnail(picture)
						})
					)
			)
		)
}

// A save opened over everything: black, its pictures one at a time at their whole shape, a swipe or ← → turning to the next and a pinch zooming in, and beside or under them what it is, what it says, and every picture small with the shown one marked. What it offers and ✕ sit at its foot; Escape, ✕ or a click on the black around a picture closes it.
export function Lightbox<M>(h: Html.H<M>, options: LightboxOptions<M>) {
	const several = options.pictures.length > 1
	return options
		.dismiss(
			h.dialog
				.modal(true)
				.attr('closedby', 'any')
				.on('cancel', Function.constUndefined, {preventDefault: 'always'})
				.onMount(LightboxPlace({connected: options.connected, index: options.index})),
			'cancel'
		)
		.class('ui-lightbox')
		.attrs({'aria-label': options.label, 'data-app': options.app, 'data-opened': options.href})
		.children(
			h.div
				.class('ui-lightbox-page')
				// It takes focus as the viewer opens, so ← and → turn at once and no ring lands on a button.
				.attrs({autofocus: '', 'data-page': '', tabindex: '-1'})
				.children(
					h.div.class('ui-lightbox-picture').children(
						h.span.class('ui-hidden').attrs({'aria-live': 'polite', 'data-place': ''}),
						h.div
							.class('ui-lightbox-strip')
							// ← and → turn it from anywhere, so it is no stop of its own.
							.attrs({'data-strip': '', tabindex: '-1'})
							.children(
								Array.map(options.pictures, (src, at) =>
									RowLink(h, Option.some(options.href))
										.attrs({'data-slide': '', draggable: 'false', tabindex: '-1'})
										.key(src)
										.class('ui-lightbox-slide')
										.children(
											at === options.index &&
												Array.map(Option.toArray(options.small), picture =>
													h.img.attrs({alt: options.label, 'data-small': '', draggable: 'false', src: picture})
												),
											h.img.attrs({
												// Without a word of its own, one that never comes leaves the small one alone.
												alt: at === options.index && Option.isSome(options.small) ? '' : options.label,
												decoding: 'async',
												draggable: 'false',
												// The neighbours load with the one shown, so a turn never waits on its picture.
												loading: Math.abs(at - options.index) <= 1 ? 'eager' : 'lazy',
												src
											})
										)
								)
							),
						several &&
							h.div
								.class('ui-lightbox-turns')
								.children(
									IconButton(h, {label: 'Previous picture', symbol: 'chevron.left'}).attr('data-turn', '-1'),
									IconButton(h, {label: 'Next picture', symbol: 'chevron.right'}).attr('data-turn', '1')
								)
					),
					facts(h, options),
					h.div.class('ui-lightbox-words').children(
						Markdown(h, {
							...options.words,
							picture: (picture, placed) =>
								pipe(
									options.pictures,
									Array.get(picture.position),
									Option.map(key =>
										h.button
											.class('ui-lightbox-placed')
											.attrs({
												'aria-label': picture.label,
												'data-placed': `${picture.position}`,
												'data-small': placed.small ? '' : undefined
											})
											.style({
												'--shape': `${pipe(options.words.shapes, Record.get(`${picture.position}`), Option.getOrElse(Function.constant(1)))}`
											})
											.children(
												h.img.attrs({
													alt: '',
													fetchpriority: 'low',
													loading: 'lazy',
													src: placed.small ? options.thumbnail(key) : key
												})
											)
									),
									Option.getOrUndefined
								)
						}),
						several && frames(h, options)
					)
				),
			h.footer
				.class('ui-lightbox-foot')
				.children(options.actions, options.dismiss(IconButton(h, {label: 'Close', symbol: 'xmark'}), 'click')),
			...options.over
		)
}
