import {Array, Function, MutableRef, Number, Option, Predicate, Schema, String, pipe} from 'effect'

import {Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {focusStop} from './focus.ts'
import {watch} from './layout.ts'
import {DESTRUCTIVE} from './menu.ts'

// The tiles a read will fill, as `Tiles` will draw them.
export type BonesOptions = {
	readonly leads: boolean
	readonly narrow?: number | undefined
	readonly rows: number
	readonly shape: number
}

// Tiles where a read's will land, so nothing moves when they do. They appear only after 150 ms, so an answer that lands sooner replaces nothing that was drawn; their room is held from the first frame.
export function onTheirWay<M>(h: Html.H<M>, tiles: View.Input<M>) {
	return h.div
		.key('bones')
		.class('ui-bones')
		.attrs({'aria-busy': 'true', role: 'status'})
		.children(h.span.key('label').class('ui-hidden').children('Loading'), tiles)
}

export function bones<M>(h: Html.H<M>, options: BonesOptions) {
	return onTheirWay(
		h,
		h.div
			.key('tiles')
			.class('ui-tiles')
			.attrs({'aria-hidden': 'true', 'data-leads': options.leads ? '' : undefined})
			.style({'--narrow-columns': `${options.narrow ?? 3}`, '--shape': `${options.shape}`})
			.children(
				h.div
					.class('ui-tiles-grid')
					.children(Array.makeBy(options.rows, index => h.span.key(String.String(index)).class('ui-tile-cover')))
			)
	)
}

// How long a list opened far down waits to be tall enough, about half a second.
const OPENING_FRAMES = 30

// On a list's scroller drawn for one key, such as a section: it opens where that key was last left in this tab, also after another page or a reload, and remembers each scroll.
export const ListPlace = Mount.makeStream('SplitListPlace', {args: {key: Schema.String}}, (node: HTMLElement, args) =>
	watch<never>(() => {
		const place = `deslop.place.${args.key}`
		const top = pipe(
			// A browser that refuses storage opens every list at its top.
			Option.liftThrowable(() => sessionStorage.getItem(place))(),
			Option.flatMap(Option.fromNullishOr),
			Option.flatMap(Number.parse),
			Option.getOrElse(Function.constant(0))
		)
		const opening = {frame: 0, left: 0}
		// A list far down is short until its rows are measured, so it is taken there as it grows, unless someone scrolls first.
		function open(frames: number) {
			if (node.scrollTop !== opening.left) return
			node.scrollTo({top})
			opening.left = node.scrollTop
			// Tiles on their way say nothing of how tall it will be.
			const left = Predicate.isNull(node.querySelector('[aria-busy]')) ? Number.decrement(frames) : frames
			if (opening.left < top && frames > 0) opening.frame = requestAnimationFrame(() => open(left))
		}
		// Drawn under what covers its page, such as a chapter opened from a search, it scrolls only once it shows.
		const shown = new ResizeObserver(() => {
			if (!node.checkVisibility()) return
			shown.disconnect()
			open(OPENING_FRAMES)
		})
		shown.observe(node)
		function scrolled() {
			// As far as a list still too short went is not where it was left.
			const isOpening = opening.left < top && node.scrollTop === opening.left
			if (node.checkVisibility() && !isOpening) {
				Option.liftThrowable(() => sessionStorage.setItem(place, `${node.scrollTop}`))()
			}
		}
		node.addEventListener('scroll', scrolled, {passive: true})
		return () => {
			shown.disconnect()
			cancelAnimationFrame(opening.frame)
			node.removeEventListener('scroll', scrolled)
		}
	})
)

function takesFocus(control: HTMLElement) {
	return control.isConnected && control.checkVisibility() && !control.matches(DESTRUCTIVE)
}

// On the shell: the page comes back as it was left once what covered it, such as a chapter, is gone: how far down it was, and the keyboard on what it was on.
export const KeepPlace = Mount.makeStream('SplitKeepPlace', {args: {}}, (node: HTMLElement) =>
	watch<never>(() => {
		const pane = node.querySelector<HTMLElement>(':scope > [data-pane]')
		if (Predicate.isNull(pane)) throw new TypeError('The shell needs its page')
		const page = pane
		const scrolls = new WeakMap<Element, number>()
		const focused = MutableRef.make(Option.none<HTMLElement>())
		const state = {covered: false, frame: 0, size: ''}
		function scrolled(event: Event) {
			if (event.target instanceof HTMLElement && event.target.checkVisibility()) {
				scrolls.set(event.target, event.target.scrollTop)
			}
		}
		function focusIn(event: FocusEvent) {
			if (event.target instanceof HTMLElement) MutableRef.set(focused, Option.some(event.target))
		}
		// Focus the page lost goes to `target` a frame later, unless it has moved on by itself.
		function refocus(target: () => Option.Option<HTMLElement>, focus: (found: HTMLElement) => void) {
			cancelAnimationFrame(state.frame)
			state.frame = requestAnimationFrame(() => {
				if (document.activeElement === document.body) Option.map(target(), focus)
			})
		}
		const resized = new ResizeObserver(() => {
			if (!page.checkVisibility()) {
				state.covered = true
				return
			}
			const size = `${page.clientWidth} ${page.clientHeight}`
			const isAsLeft = size === state.size
			state.size = size
			if (!state.covered) return
			state.covered = false
			const scroller = page.querySelector('[data-scroll]')
			// Reading may have moved the chapter's tile to the top, and focus with it: the page still comes back where it was left.
			if (Predicate.isNotNull(scroller) && (isAsLeft || !scroller.contains(document.activeElement))) {
				scroller.scrollTop = scrolls.get(scroller) ?? scroller.scrollTop
			}
			refocus(
				() => Option.filter(MutableRef.get(focused), takesFocus),
				// At the size it was left, the page stays still.
				found => (isAsLeft ? found.focus({preventScroll: true}) : focusStop(found))
			)
		})
		// A page that fails takes what had focus away: its Retry takes it.
		function focusOut(event: FocusEvent) {
			if (Predicate.isNull(event.relatedTarget)) {
				refocus(() => Option.fromNullishOr(page.querySelector('[data-recovery] button:enabled')), focusStop)
			}
		}
		resized.observe(page)
		page.addEventListener('scroll', scrolled, {capture: true, passive: true})
		page.addEventListener('focusin', focusIn)
		page.addEventListener('focusout', focusOut)
		return () => {
			cancelAnimationFrame(state.frame)
			resized.disconnect()
			page.removeEventListener('scroll', scrolled, {capture: true})
			page.removeEventListener('focusin', focusIn)
			page.removeEventListener('focusout', focusOut)
		}
	})
)
