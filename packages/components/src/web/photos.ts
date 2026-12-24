import './system.css'

import {Array, Function, MutableRef, Number, Option, Predicate, Schema, pipe} from 'effect'

import {Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {IconButton} from './controls.ts'
import {Icon} from './icon.ts'
import {watch} from './layout.ts'

import type {Press, SymbolName} from '#src/shared/model.ts'

// How long after the viewer opens a second click still belongs to the double click that opened it.
const DOUBLE_CLICK_MS = 500

// Where the viewer stands: the slot that fills its strip, counted from 1.
function shown(strip: HTMLElement) {
	return strip.clientWidth <= 0 ? 1 : Number.increment(Number.round(strip.scrollLeft / strip.clientWidth, 0))
}

// A double tap or click zooms a picture to its own size around that spot, and back. One not there yet stays as it is.
function zoom(event: MouseEvent) {
	if (!(event.target instanceof HTMLImageElement)) return
	const slide = event.target.closest<HTMLElement>('[data-slide]')
	const whole = slide?.querySelector<HTMLImageElement>('img:not([data-small])')
	if (Predicate.isNullish(slide) || Predicate.isNullish(whole) || whole.naturalWidth === 0) return
	const box = event.target.getBoundingClientRect()
	const across = (event.clientX - box.left) / box.width
	const down = (event.clientY - box.top) / box.height
	slide.toggleAttribute('data-zoomed')
	slide.scrollTo({
		left: whole.offsetLeft + across * whole.offsetWidth - slide.clientWidth / 2,
		top: whole.offsetTop + down * whole.offsetHeight - slide.clientHeight / 2
	})
}

// The viewer opens on the picture tapped; ← and → or its buttons turn the pictures, a double tap or click zooms one to its full size and back, and a click on the black around a picture closes it as Escape does.
const LightboxPlace = Mount.makeStream(
	'PhotoLightboxPlace',
	{args: {index: Schema.Int}},
	(node: unknown, initial: {readonly index: number}) =>
		watch<never>(() => {
			if (!(node instanceof HTMLDialogElement)) throw new TypeError('The photo viewer needs a dialog element')
			const dialog = node
			const found = dialog.querySelector<HTMLElement>('[data-strip]')
			const place = dialog.querySelector<HTMLElement>('[data-place]')
			if (Predicate.isNull(found)) return Function.constVoid
			// Every handler below turns this strip, found once as the viewer opens.
			const strip: HTMLElement = found
			const openedAt = performance.now()
			// The picture tapped takes focus back once the viewer closes, so a keyboard carries on from it.
			const opener = dialog.ownerDocument.activeElement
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
			// Where it stands among the pictures there now; the others stay out of reach of a screen reader.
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
				if (event.timeStamp - openedAt < DOUBLE_CLICK_MS) return
				if (event.target === strip || event.target.hasAttribute('data-slide')) {
					dialog.dispatchEvent(new Event('cancel', {cancelable: true}))
				}
			}
			function doubleClick(event: MouseEvent) {
				if (event.timeStamp - openedAt >= DOUBLE_CLICK_MS) zoom(event)
			}
			dialog.addEventListener('keydown', keydown)
			dialog.addEventListener('click', click)
			dialog.addEventListener('dblclick', doubleClick)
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
				dialog.removeEventListener('dblclick', doubleClick)
				strip.removeEventListener('scroll', mark)
				strip.removeEventListener('scrollend', settled)
				resized.disconnect()
				arrivals.disconnect()
			}
		})
)

export type LightboxLinkOptions = {
	readonly href: string
	readonly label: string
	// The one filled button; any other shows its symbol alone.
	readonly leads: boolean
	readonly symbol: SymbolName
}

// A way out of the viewer at its foot, in a new tab, such as to the post a picture is from.
export function LightboxLink<M>(h: Html.H<M>, options: LightboxLinkOptions) {
	const link = h.a.attrs({href: options.href, rel: 'noreferrer', target: '_blank'})
	return options.leads
		? link.class('ui-lightbox-action').children(Icon(h, options.symbol), options.label)
		: link
				.class('ui-icon-button')
				.attrs({'aria-label': options.label, title: options.label})
				.children(Icon(h, options.symbol))
}

// The one filled button at the viewer's foot, such as Try again.
export function LightboxButton<M>(h: Html.H<M>, options: {readonly disabled: boolean; readonly label: string}) {
	return h.button
		.class('ui-lightbox-action')
		.attrs({disabled: options.disabled ? '' : undefined, type: 'button'})
		.children(options.label)
}

// A save opened over everything, as a photos app shows it: black, one picture at a time at its whole shape, a swipe or ← → turning to the next, a pinch zooming in, or its name where it has none. Where it stands, as `2 of 4`, and ✕ sit along its top, and what it offers at its foot; Escape, ✕ or a click on the black closes it.
export function Lightbox<M>(
	h: Html.H<M>,
	options: {
		// At its foot: a `LightboxButton` or a `LightboxLink` first, then icon buttons.
		readonly actions: View.Input<M>
		// The app's name in the catalog, whose colour the filled button takes.
		readonly app: string
		readonly dismiss: Press
		readonly index: number
		readonly label: string
		// In the picture's place where there is none.
		readonly mark: View.Input<M>
		// Over the actions, such as why a save is stuck.
		readonly note?: string | undefined
		readonly pictures: readonly string[]
		// The one it opens on, small, as this device already has it: under the whole one until that comes, or in its place offline.
		readonly small?: Option.Option<string>
	}
) {
	const several = options.pictures.length > 1
	const small = options.small ?? Option.none<string>()
	return options
		.dismiss(
			h.dialog
				.modal(true)
				.attr('closedby', 'any')
				.on('cancel', Function.constUndefined, {preventDefault: 'always'})
				.onMount(LightboxPlace({index: options.index})),
			'cancel'
		)
		.class('ui-lightbox')
		.attrs({'aria-label': options.label, 'data-app': options.app})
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
					Array.isReadonlyArrayEmpty(options.pictures) &&
						h.div
							.class('ui-lightbox-slide')
							.attr('data-slide', '')
							.children(h.div.class('ui-tile-words').children(options.mark, h.span.children(options.label))),
					...Array.map(options.pictures, (src, at) =>
						h.figure
							.key(src)
							.class('ui-lightbox-slide')
							.attr('data-slide', '')
							.children(
								...Option.toArray(
									pipe(
										small,
										Option.filter(() => at === options.index),
										Option.map(picture =>
											h.img.attrs({
												alt: options.label,
												'data-small': '',
												draggable: 'false',
												referrerpolicy: 'no-referrer',
												src: picture
											})
										)
									)
								),
								h.img.attrs({
									// Without a word of its own, one that never comes leaves the small one alone.
									alt: at === options.index && Option.isSome(small) ? '' : options.label,
									decoding: 'async',
									draggable: 'false',
									// The neighbours load with the one shown, so a turn never waits on its picture.
									loading: Math.abs(at - options.index) <= 1 ? 'eager' : 'lazy',
									referrerpolicy: 'no-referrer',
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
					),
			h.footer
				.class('ui-lightbox-foot')
				.children(Predicate.isNotUndefined(options.note) && h.p.children(options.note), h.div.children(options.actions))
		)
}
