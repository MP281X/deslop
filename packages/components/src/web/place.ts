import {Array, String} from 'effect'

import {Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {watch} from './layout.ts'

// Skeleton rows the height of a column's rows, under a section header, so content landing in their place moves neither the header nor the first rows.
const BONES = [
	{key: 'head', kind: 'head'},
	...Array.makeBy(7, index => ({key: String.String(index), kind: 'row'}))
] as const

// A column's first read: skeleton rows a screen reader hears as Loading.
export function skeleton<M>(h: Html.H<M>) {
	return h.div
		.key('loading')
		.class('split-bones')
		.attr('role', 'status')
		.children(
			h.span.key('label').class('split-hidden').children('Loading'),
			Array.map(BONES, bone =>
				h.span.key(bone.key).class('split-bone').attrs({'aria-hidden': 'true', 'data-kind': bone.kind})
			)
		)
}

// Both keyed columns stay mounted. Restore only the pane that CSS just revealed.
export const KeepPlace = Mount.makeStream('SplitKeepPlace', {args: {}}, (node: unknown) =>
	watch<never>(() => {
		if (!(node instanceof HTMLElement)) throw new TypeError('The split needs an HTML element')
		const scrolls = new WeakMap<Element, number>()
		const hidden = new WeakSet<Element>()
		const focused = new WeakMap<Element, HTMLElement>()
		const state = {frame: 0, pane: node}
		function scrolled(event: Event) {
			if (
				event.target instanceof HTMLElement &&
				event.target.matches('.split-content') &&
				event.target.checkVisibility()
			) {
				scrolls.set(event.target, event.target.scrollTop)
			}
		}
		function focusIn(event: FocusEvent) {
			if (!(event.target instanceof HTMLElement)) return
			const pane = event.target.closest<HTMLElement>('[data-pane]')
			if (pane === null) return
			focused.set(pane, event.target)
			state.pane = pane
		}

		const resized = new ResizeObserver(entries => {
			for (const entry of entries) {
				if (!entry.target.checkVisibility()) {
					hidden.add(entry.target)
				} else if (hidden.delete(entry.target)) {
					const scroller = entry.target.querySelector('.split-content')
					if (scroller !== null) scroller.scrollTop = scrolls.get(scroller) ?? scroller.scrollTop
				}
			}
			cancelAnimationFrame(state.frame)
			state.frame = requestAnimationFrame(() => {
				if (state.pane === node || node.ownerDocument.activeElement !== node.ownerDocument.body) return
				// A full-screen reader hides both columns. Returning to the same one restores its link, too.
				if (state.pane.checkVisibility()) {
					focused.get(state.pane)?.focus({preventScroll: true})
					return
				}
				for (const pane of node.querySelectorAll<HTMLElement>(':scope > [data-pane]')) {
					if (pane.checkVisibility()) {
						const prior = focused.get(pane)
						const target =
							pane.getAttribute('data-pane') === 'list' && prior?.isConnected === true
								? prior
								: pane.querySelector<HTMLElement>(
										'.split-state button, a[aria-current="true"], .split-head > h1, .split-back'
									)
						target?.focus({preventScroll: true})
						return
					}
				}
			})
		})
		for (const pane of node.querySelectorAll(':scope > [data-pane]')) resized.observe(pane)
		node.addEventListener('scroll', scrolled, {capture: true, passive: true})
		node.addEventListener('focusin', focusIn)
		return () => {
			cancelAnimationFrame(state.frame)
			resized.disconnect()
			node.removeEventListener('scroll', scrolled, {capture: true})
			node.removeEventListener('focusin', focusIn)
		}
	})
)
