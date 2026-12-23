import './system.css'

import {Array, Function, MutableRef, Number, Option, Predicate, Queue, Schema} from 'effect'

import {Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {IconButton} from './controls.ts'
import {watch} from './layout.ts'

import type {Press} from '#src/shared/model.ts'

// Pictures standing together, such as a post's four photos: one grid of equal tiles, two across and three on a wide column, each a `PhotoOpen` holding its picture. Every tile keeps its box from the first frame, so nothing under the grid moves as they load.
export function PhotoGrid<M>(h: Html.H<M>, options: {readonly count: number; readonly label: string}) {
	return h.div
		.class('ui-photo-grid')
		.attrs({'aria-label': options.label, 'data-count': `${options.count}`, role: 'group'})
}

// A picture that opens the viewer on it: in a `PhotoGrid` it fills its tile, cropped; alone it keeps its own shape.
export function PhotoOpen<M>(h: Html.H<M>, label: string) {
	return h.button.class('ui-photo-open').attrs({'aria-haspopup': 'dialog', 'aria-label': label, type: 'button'})
}

// Where the viewer stands: the slot that fills its strip, counted from 1.
function shown(strip: HTMLElement) {
	return strip.clientWidth <= 0 ? 1 : Number.increment(Number.round(strip.scrollLeft / strip.clientWidth, 0))
}

// A double tap or click zooms a picture to its own size, and back.
function zoom(event: MouseEvent) {
	if (!(event.target instanceof HTMLImageElement)) return
	event.target.closest('[data-slide]')?.toggleAttribute('data-zoomed')
}

// The viewer opens on the picture tapped and reports the `src` of each picture it turns to, so the page reopens there; ← and → or its buttons turn the pictures, a double tap or click zooms one to its full size and back, and a click on the black around a picture closes it as Escape does.
const LightboxPlace = Mount.makeStream(
	'PhotoLightboxPlace',
	{args: {index: Schema.Int}},
	(node: unknown, initial: {readonly index: number}) =>
		watch<string>(out => {
			if (!(node instanceof HTMLDialogElement)) throw new TypeError('The photo viewer needs a dialog element')
			const dialog = node
			const found = dialog.querySelector<HTMLElement>('[data-strip]')
			const place = dialog.querySelector<HTMLElement>('[data-place]')
			if (Predicate.isNull(found)) return Function.constVoid
			// Every handler below turns this strip, found once as the viewer opens.
			const strip: HTMLElement = found
			// The picture tapped takes focus back once the viewer closes, so a keyboard carries on from it.
			const opener = dialog.ownerDocument.activeElement
			const turned = MutableRef.make(initial.index)
			// The picture it is headed for: where a key or button sends it, and where a swipe settles, so a resize mid-turn lands on a whole picture.
			const aim = MutableRef.make(initial.index)
			function settle(behavior: ScrollBehavior) {
				strip.scrollTo({behavior, left: MutableRef.get(aim) * strip.clientWidth})
			}
			// A turn to the picture beside the one it is headed for: the slot itself, so a swipe, a key and a button move one way.
			function turn(step: number) {
				if (strip.clientWidth <= 0) return
				MutableRef.set(
					aim,
					Number.clamp(MutableRef.get(aim) + step, {maximum: Number.decrement(strip.children.length), minimum: 0})
				)
				settle(matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth')
			}
			function settled() {
				MutableRef.set(aim, Number.decrement(shown(strip)))
			}
			// Where it stands among the pictures there now, which may grow as the note's words load; the others stay out of reach of a screen reader, and the page learns of each turn.
			function mark() {
				const slides = Array.fromIterable(strip.children)
				const at = Number.decrement(shown(strip))
				// Nothing stands before the first picture or after the last. A button that goes quiet under the keyboard hands its focus to the strip, whose arrows still turn.
				for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-turn]')) {
					const ends = button.dataset['turn'] === '-1' ? at <= 0 : at >= Number.decrement(slides.length)
					if (ends && button === document.activeElement) strip.focus({preventScroll: true})
					button.disabled = ends
				}
				if (Predicate.isNotNull(place) && slides.length > 1) {
					place.textContent = `${Number.increment(at)} of ${slides.length}`
				}
				Array.forEach(slides, (slide, index) => {
					if (index === at) slide.removeAttribute('aria-hidden')
					else slide.setAttribute('aria-hidden', 'true')
				})
				const src = slides[at]?.getAttribute('data-src')
				if (at === MutableRef.get(turned) || Predicate.isNullish(src)) return
				MutableRef.set(turned, at)
				Queue.offerUnsafe(out, src)
			}
			function keydown(event: KeyboardEvent) {
				if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
				if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
				event.preventDefault()
				turn(event.key === 'ArrowLeft' ? -1 : 1)
			}
			function click(event: MouseEvent) {
				if (!(event.target instanceof Element)) return
				const step = event.target.closest<HTMLElement>('[data-turn]')
				if (Predicate.isNotNull(step)) {
					turn(Option.getOrElse(Number.parse(step.dataset['turn'] ?? ''), Function.constant(0)))
					return
				}
				// The black around a picture closes the viewer, as Escape does; the bar's controls do their own work.
				if (event.target === strip || event.target.hasAttribute('data-slide')) {
					dialog.dispatchEvent(new Event('cancel', {cancelable: true}))
				}
			}
			dialog.addEventListener('keydown', keydown)
			dialog.addEventListener('click', click)
			dialog.addEventListener('dblclick', zoom)
			strip.addEventListener('scroll', mark, {passive: true})
			strip.addEventListener('scrollend', settled)
			// A window resized mid-turn keeps the picture it was headed for, whole.
			const resized = new ResizeObserver(() => settle('instant'))
			resized.observe(strip)
			// Pictures that land after it opens take their place in the count and out of a screen reader's reach.
			const arrivals = new MutationObserver(mark)
			arrivals.observe(strip, {childList: true})
			// It opens on the picture tapped, already in place, never sliding there.
			const frame = requestAnimationFrame(() => {
				strip.scrollTo({behavior: 'instant', left: initial.index * strip.clientWidth})
				mark()
			})
			return () => {
				cancelAnimationFrame(frame)
				requestAnimationFrame(() => {
					if (
						!dialog.isConnected &&
						document.activeElement === document.body &&
						opener instanceof HTMLElement &&
						opener.isConnected
					) {
						opener.focus({preventScroll: true})
					}
				})
				dialog.removeEventListener('keydown', keydown)
				dialog.removeEventListener('click', click)
				dialog.removeEventListener('dblclick', zoom)
				strip.removeEventListener('scroll', mark)
				strip.removeEventListener('scrollend', settled)
				resized.disconnect()
				arrivals.disconnect()
			}
		})
)

// A note's pictures over everything, as a photos app shows them: black, one picture at a time at its whole shape, a swipe or ← → turning to the next, a pinch zooming in. Where it stands, as `2 of 4`, and ✕ sit in the bar along its top; Escape, ✕ or a click on the black closes it.
export function Lightbox<M>(
	h: Html.H<M>,
	options: {
		readonly dismiss: Press
		readonly index: number
		readonly label: string
		readonly pictures: readonly {readonly alt: string; readonly src: string}[]
		// Learns of each turn, with the `src` of the picture it shows, so the page reopens there: the page's part that maps the viewer's mount to its message.
		readonly turned: View.Part<string, [mount: ReturnType<typeof LightboxPlace>]>
	}
) {
	const several = options.pictures.length > 1
	return options
		.dismiss(
			options.turned(
				h.dialog.modal(true).attr('closedby', 'any').on('cancel', Function.constUndefined, {preventDefault: 'always'}),
				LightboxPlace({index: options.index})
			),
			'cancel'
		)
		.class('ui-lightbox')
		.attr('aria-label', options.label)
		.children(
			h.header.class('ui-lightbox-bar').children(
				h.span
					.class('ui-lightbox-place')
					.attrs({'aria-live': 'polite', 'data-place': ''})
					.children(several ? `${Number.increment(options.index)} of ${options.pictures.length}` : ''),
				options.dismiss(IconButton(h, {label: 'Close', symbol: 'xmark'}), 'click')
			),
			h.div
				.class('ui-lightbox-strip')
				// The strip takes focus as the viewer opens, so ← and → turn at once and no ring lands on ✕.
				.attrs({autofocus: '', 'data-strip': '', tabindex: '-1'})
				.children(
					...Array.map(options.pictures, (picture, at) =>
						h.figure
							.key(picture.src)
							.class('ui-lightbox-slide')
							.attrs({'data-slide': '', 'data-src': picture.src})
							.children(
								h.img.attrs({
									alt: picture.alt,
									decoding: 'async',
									draggable: 'false',
									// The neighbours load with the one shown, so a turn never waits on its picture.
									loading: Math.abs(at - options.index) <= 1 ? 'eager' : 'lazy',
									referrerpolicy: 'no-referrer',
									src: picture.src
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
		)
}
