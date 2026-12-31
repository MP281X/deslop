import {Array, Function, MutableRef, Number, Option, Predicate, Schema, pipe} from 'effect'

import {Mount} from 'effect/ui'

import {focusStop} from './focus.ts'
import {fullyShown, keepReading, onTake, sizeOf, watch} from './layout.ts'
import {DESTRUCTIVE} from './menu.ts'

// How long a list opened far down waits to be tall enough, about half a second.
const OPENING_FRAMES = 30
// How someone scrolls: in the list, or by a key while nothing else has the focus.
const SCROLL_KEYS = ['ArrowDown', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp', 'Tab', ' ', 'j', 'k'] as const

// These scroll and can leave the focus where it was.
const PAGE_KEYS = ['End', 'Home', 'PageDown', 'PageUp', ' '] as const

const OPENED = ':scope > [data-row-link][aria-current]'

// On a list's scroller drawn for one key, such as a section: it opens where that key was last left in this tab, also after another page or a reload, remembers each scroll, and keeps its top row where it stood while the list takes a new width.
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
		const reading = keepReading(node, () => {
			const box = node.getBoundingClientRect()
			// A restored list under an item cannot be hit until it shows.
			if (node.checkVisibility({visibilityProperty: true})) {
				return node.ownerDocument.elementFromPoint(box.left + 4, box.top + 2)?.closest('[data-row-link]') ?? node
			}
			for (const row of node.children) {
				if (row.hasAttribute('data-row-link') && row.getBoundingClientRect().bottom > box.top) return row
			}
			return node
		})
		const seat = {
			follow: !node.checkVisibility({visibilityProperty: true}),
			opened: top === 0 ? undefined : node.querySelector(OPENED)
		}
		function showRow() {
			// A direct address or newly opened box brings its row into sight.
			const opened = node.querySelector(OPENED)
			if (!node.checkVisibility({visibilityProperty: true})) return
			if (opened !== seat.opened) seat.follow = !(Predicate.isUndefined(seat.opened) && opening.touched)
			if (seat.follow) opened?.scrollIntoView({block: 'nearest'})
			seat.opened = opened
		}
		const resized = new ResizeObserver(() => {
			if (!node.checkVisibility()) return
			if (opening.frame === 0 && opening.on) open(OPENING_FRAMES)
			showRow()
		})
		resized.observe(node)
		// A live re-sort changes the leading row without scrolling. A covered list keeps its last visible row.
		const rows = new MutationObserver(changes => {
			if (!Array.some(changes, change => change.target === node || change.type === 'attributes')) return
			if (!node.checkVisibility({visibilityProperty: true})) return
			// When opening narrows the wall, reveal the row after the resize restores its anchor.
			if (reading.remember() && node.querySelector(OPENED) !== seat.opened) showRow()
		})
		rows.observe(node, {attributeFilter: ['aria-current'], childList: true, subtree: true})
		function scrolled() {
			// Someone who scrolls first stays where they went.
			if (opening.touched && node.scrollTop !== opening.left) opening.on = false
			// As far as a list still too short went is not where it was left.
			if (node.checkVisibility() && !opening.on && reading.settled()) {
				// Rotation follows a selection still fully in sight, not one scrolled past even partway.
				if (Predicate.isNotNullish(seat.opened) && node.checkVisibility({visibilityProperty: true})) {
					seat.follow = fullyShown(node, seat.opened)
				}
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
		return () => {
			release()
			reading.stop()
			rows.disconnect()
			resized.disconnect()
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
		const state = {covered: false, focuses: 0, frame: 0, key: '', size: ''}
		function scrolled(event: Event) {
			if (event.target instanceof HTMLElement && event.target.checkVisibility()) {
				scrolls.set(event.target, event.target.scrollTop)
			}
		}
		function focusIn(event: FocusEvent) {
			if (event.target instanceof HTMLElement) MutableRef.set(focused, Option.some(event.target))
			if (state.covered) state.focuses = Number.increment(state.focuses)
		}
		// Focus the page lost goes to `target` a frame later, unless it has moved on by itself.
		function refocus(target: () => Option.Option<HTMLElement>, focus: (found: HTMLElement) => void) {
			cancelAnimationFrame(state.frame)
			state.frame = requestAnimationFrame(() => {
				if (document.activeElement === document.body) Option.map(target(), focus)
			})
		}
		function restore() {
			const scroller = page.querySelector('[data-scroll]')
			if (Predicate.isNotNull(scroller)) scroller.scrollTop = scrolls.get(scroller) ?? scroller.scrollTop
		}
		// Before the next frame, in which Safari reports its top and a key pressed during Back goes on from there.
		const uncovered = new MutationObserver(() => {
			if (page.checkVisibility()) restore()
		})
		const resized = new ResizeObserver(() => {
			if (!page.checkVisibility()) {
				state.covered = true
				state.focuses = 0
				return
			}
			const size = sizeOf(page)
			const isAsLeft = size === state.size
			state.size = size
			if (!state.covered) return
			state.covered = false
			// Reading may have moved the chapter's tile to the top, and Back its focus with it: the page still comes back where it was left, unless a key went on from there.
			if (isAsLeft && state.focuses <= 1 && !Array.contains(PAGE_KEYS, state.key)) restore()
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
		const release = onTake(event => {
			state.key = event instanceof KeyboardEvent ? event.key : ''
		}, document)
		uncovered.observe(node, {attributeFilter: ['hidden']})
		resized.observe(page)
		page.addEventListener('scroll', scrolled, {capture: true, passive: true})
		page.addEventListener('focusin', focusIn)
		page.addEventListener('focusout', focusOut)
		return () => {
			cancelAnimationFrame(state.frame)
			release()
			uncovered.disconnect()
			resized.disconnect()
			page.removeEventListener('scroll', scrolled, {capture: true})
			page.removeEventListener('focusin', focusIn)
			page.removeEventListener('focusout', focusOut)
		}
	})
)
