import {Array, Function, MutableRef, Number, Option, Predicate, Schema, pipe} from 'effect'

import {Mount} from 'effect/ui'

import {focusStop} from './focus.ts'
import {firstIn, keepReading, onTake, watch} from './layout.ts'
import {DESTRUCTIVE} from './menu.ts'

// How long a list opened far down waits to be tall enough, about half a second.
const OPENING_FRAMES = 30
// How someone scrolls: in the list, or by a key while nothing else has the focus.
const SCROLL_KEYS = ['ArrowDown', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp', ' ', 'j', 'k'] as const

// On a list's scroller drawn for one key, such as a section: it opens where that key was last left in this tab, also after another page or a reload, and remembers each scroll. Its rows, unlike a wall's tiles, keep their own place here.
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
		const opening = {frame: 0, left: 0, on: top > 0, touched: false}
		// A list far down is short until its rows are measured, and Safari goes back to the top as they take the place of what waited for them, so it is taken there until they stand.
		function open(frames: number) {
			if (!opening.on) return
			node.scrollTo({top})
			opening.left = node.scrollTop
			// Tiles on their way say nothing of how tall it will be.
			const waits = Predicate.isNotNull(node.querySelector('[aria-busy]'))
			opening.on = waits || (opening.left < top && frames > 0)
			opening.frame = requestAnimationFrame(() => open(waits ? frames : Number.decrement(frames)))
		}
		// Drawn under what covers its page, such as a chapter opened from a search, it scrolls only once it shows.
		const shown = new ResizeObserver(() => {
			if (!node.checkVisibility()) return
			shown.disconnect()
			open(OPENING_FRAMES)
		})
		shown.observe(node)
		function scrolled() {
			// Someone who scrolls first stays where they went.
			if (opening.touched && node.scrollTop !== opening.left) opening.on = false
			// As far as a list still too short went is not where it was left.
			if (node.checkVisibility() && !opening.on) {
				Option.liftThrowable(() => sessionStorage.setItem(place, `${node.scrollTop}`))()
			}
		}
		node.addEventListener('scroll', scrolled, {passive: true})
		const release = onTake(event => {
			if (!node.checkVisibility() || !(event.target instanceof Node)) return
			const scrolls = event instanceof KeyboardEvent ? Array.contains(SCROLL_KEYS, event.key) : true
			const isHere = node.contains(event.target) || (event.type === 'keydown' && event.target === document.body)
			if (scrolls && isHere) opening.touched = true
		}, document)
		const reading = node.matches('nav')
			? Option.some(keepReading(node, last => firstIn(node, node, last)))
			: Option.none()
		// Rows that change order move under a page that stays still. One opened beside the list, also by its address, comes into sight.
		const rows = new MutationObserver(changes => {
			if (!node.checkVisibility({visibilityProperty: true})) return
			if (Array.some(changes, change => change.target === node)) Option.map(reading, line => line.remember())
			if (Array.some(changes, change => change.type === 'attributes')) Option.map(reading, line => line.show())
		})
		rows.observe(node, {attributeFilter: ['aria-current'], childList: true, subtree: true})
		return () => {
			release()
			rows.disconnect()
			Option.map(reading, line => line.stop())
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
			// Safari scrolls a page that shows again to its top.
			if (!state.covered && event.target instanceof HTMLElement && event.target.checkVisibility()) {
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
