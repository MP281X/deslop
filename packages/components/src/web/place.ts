import {Array, Queue, Stream, String} from 'effect'

import {Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {watch} from './layout.ts'

import {reportDetailPane} from '#src/shared/panes.ts'

// Rows standing where a read's rows will land, at their height. They invent no header, mark or value, and appear only after 300 ms, so an answer that lands sooner replaces nothing that was drawn.
export function bones<M>(h: Html.H<M>, key: string, rows: number) {
	return h.div
		.key(key)
		.class('split-bone-rows')
		.attr('role', 'status')
		.children(
			h.span.key('label').class('split-hidden').children('Loading'),
			Array.makeBy(rows, index => h.span.key(String.String(index)).class('split-bone').attr('aria-hidden', 'true'))
		)
}

// A column with nothing of its own to show until its first read lands: bones alone, filling it.
export function skeleton<M>(h: Html.H<M>) {
	return h.div
		.key('loading')
		.class('split-bones')
		.children(bones(h, 'rows', 8))
}

// A chart's place while its first read is on the way: its total's line and the plot's height, so the rows under it never move when it lands.
export function chartBones<M>(h: Html.H<M>, height: string) {
	return h.div
		.key('chart')
		.class('split-chart')
		.attr('aria-hidden', 'true')
		.children(
			h.div.key('total').class('split-chart-bone').attr('data-kind', 'total'),
			h.div.key('plot').class('split-chart-bone').style({height})
		)
}

// While the detail column is drawn, beside the list or alone, the runtime hears the detail pane shown, so its reads load before a tap.
export const DetailDrawn = Mount.makeStream('SplitDetailDrawn', {args: {}}, (node: unknown) =>
	watch<boolean>(out => {
		if (!(node instanceof HTMLElement)) throw new TypeError('The detail mount needs an HTML element')
		const observer = new ResizeObserver(() => {
			Queue.offerUnsafe(out, node.checkVisibility())
		})
		observer.observe(node)
		return () => observer.disconnect()
	}).pipe(
		Stream.changes,
		Stream.switchMap(drawn => (drawn ? reportDetailPane : Stream.empty))
	)
)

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
			// Tabbing through the list on the way to the reader can pass its opener.
			if (pane.getAttribute('data-pane') === 'detail') {
				const list = pane.parentElement?.querySelector<HTMLElement>('[data-pane="list"]')
				const opener = list?.querySelector<HTMLElement>('a[aria-current="page"]')
				if (list instanceof HTMLElement && opener instanceof HTMLElement) focused.set(list, opener)
			}
			focused.set(pane, event.target)
			state.pane = pane
		}

		function restore(options: {removed?: HTMLButtonElement} = {}) {
			cancelAnimationFrame(state.frame)
			state.frame = requestAnimationFrame(() => {
				if (
					!(node instanceof HTMLElement) ||
					options.removed?.isConnected === true ||
					state.pane === node ||
					node.ownerDocument.activeElement !== node.ownerDocument.body
				) {
					return
				}
				// A full-screen reader hides both columns. Returning to the same one restores its link, too.
				if (state.pane.checkVisibility()) {
					const prior = focused.get(state.pane)
					const target =
						prior?.isConnected === true
							? prior
							: (state.pane.querySelector<HTMLElement>('a[aria-current="true"]') ??
								state.pane.querySelector<HTMLElement>('.split-head > h1'))
					target?.focus({preventScroll: true})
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
			restore()
		})
		// Removing a focused retry button can leave focus on the document without resizing a pane.
		function focusOut(event: FocusEvent) {
			if (event.target instanceof HTMLButtonElement && event.relatedTarget === null) restore({removed: event.target})
		}
		for (const pane of node.querySelectorAll(':scope > [data-pane]')) resized.observe(pane)
		node.addEventListener('scroll', scrolled, {capture: true, passive: true})
		node.addEventListener('focusin', focusIn)
		node.addEventListener('focusout', focusOut)
		return () => {
			cancelAnimationFrame(state.frame)
			resized.disconnect()
			node.removeEventListener('scroll', scrolled, {capture: true})
			node.removeEventListener('focusin', focusIn)
			node.removeEventListener('focusout', focusOut)
		}
	})
)
