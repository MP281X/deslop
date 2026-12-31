import {Array, Function, MutableRef, Number, Option, Predicate, Schema, pipe} from 'effect'

import {Mount} from 'effect/ui'

import {focusStop} from './focus.ts'
import {watch} from './layout.ts'
import {DESTRUCTIVE} from './menu.ts'

// How long a list opened far down waits to be tall enough, about half a second.
const OPENING_FRAMES = 30
// How someone scrolls: in the list, or by a key while nothing else has the focus.
const INPUTS = ['keydown', 'pointerdown', 'touchstart', 'wheel'] as const
const SCROLL_KEYS = ['ArrowDown', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp', 'Tab', ' ', 'j', 'k'] as const

const OPENED = ':scope > [data-row-link][aria-current]'

// Hit the leading gutter just below the edge, without measuring every earlier row on each scroll.
function topRow(list: HTMLElement) {
	if (list.scrollTop <= 0) return Option.none()
	const box = list.getBoundingClientRect()
	return pipe(
		list.ownerDocument.elementsFromPoint(box.left + 4, box.top + 2),
		Array.findFirst(element => element.parentElement === list && element.hasAttribute('data-row-link')),
		Option.map(at => ({at, under: at.getBoundingClientRect().top - box.top}))
	)
}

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
		function touch(event: Event) {
			if (!node.checkVisibility() || !(event.target instanceof Node)) return
			const scrolls = event instanceof KeyboardEvent ? Array.contains(SCROLL_KEYS, event.key) : true
			const isHere = node.contains(event.target) || (event.type === 'keydown' && event.target === document.body)
			if (scrolls && isHere) opening.touched = true
		}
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
		// `left` is where a new width left the list, which is nobody's scroll.
		const seat = {left: 0, opened: node.querySelector(OPENED), row: topRow(node), width: node.clientWidth}
		const resized = new ResizeObserver(() => {
			// A list drawn under another page opens only once it shows.
			if (opening.frame === 0 && opening.on && node.checkVisibility()) open(OPENING_FRAMES)
			// Hidden, it keeps the width it had.
			if (node.clientWidth === 0 || node.clientWidth === seat.width) return
			seat.width = node.clientWidth
			pipe(
				seat.row,
				Option.filter(row => row.at.isConnected),
				Option.map(row =>
					node.scrollBy(0, row.at.getBoundingClientRect().top - node.getBoundingClientRect().top - row.under)
				)
			)
			// Opening a box narrows its wall, which stands it further down.
			const opened = node.querySelector(OPENED)
			if (opened !== seat.opened) opened?.scrollIntoView({block: 'nearest'})
			seat.opened = opened
			seat.left = node.scrollTop
		})
		resized.observe(node)
		// A live re-sort can change the leading row without scrolling.
		const rows = new MutationObserver(() => {
			if (node.clientWidth === seat.width && node.scrollTop > 0) seat.row = topRow(node)
		})
		rows.observe(node, {childList: true})
		function scrolled() {
			if (node.clientWidth === seat.width && Math.abs(node.scrollTop - seat.left) >= 1) {
				seat.left = -1
				seat.row = topRow(node)
			}
			// Someone who scrolls first stays where they went.
			if (opening.touched && node.scrollTop !== opening.left) opening.on = false
			// As far as a list still too short went is not where it was left.
			if (node.checkVisibility() && !opening.on) {
				Option.liftThrowable(() => sessionStorage.setItem(place, `${node.scrollTop}`))()
			}
		}
		node.addEventListener('scroll', scrolled, {passive: true})
		for (const input of INPUTS) document.addEventListener(input, touch, {capture: true, passive: true})
		return () => {
			for (const input of INPUTS) document.removeEventListener(input, touch, {capture: true})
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
