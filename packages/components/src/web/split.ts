import './system.css'

import {Effect, Option, Predicate} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {LEAVE} from './menu.ts'
import {ListPlace} from './place.ts'

import type {Press} from '#src/shared/model.ts'
import type {Tone} from '#src/shared/tokens.ts'

function rowOf(opened: HTMLElement) {
	return `[data-row-link][href="${CSS.escape(opened.dataset['opened'] ?? '')}"]`
}

// Over a phone's whole page the open item takes the focus, and gives it back to its row once it is gone, unless it went elsewhere. ⌘V pastes into it wherever the focus is, unless a menu or a sheet over it takes the key.
const HoldOpened = Mount.make('DeslopHoldOpened', {}, (node: HTMLElement) => {
	// Folded while its row held the focus, it takes that over as the list goes under it.
	function hold() {
		if (getComputedStyle(node).position !== 'absolute' || node.contains(document.activeElement)) return
		if (document.activeElement === document.body || node.parentElement?.contains(document.activeElement) === true) {
			node.focus({preventScroll: true})
		}
	}
	function paste(event: ClipboardEvent) {
		if (Predicate.isNotNull(document.querySelector('dialog:modal, :popover-open'))) return
		if (event.target instanceof Node && node.contains(event.target)) return
		node.dispatchEvent(new ClipboardEvent('paste', {clipboardData: event.clipboardData}))
	}
	return Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				hold()
				document.addEventListener('paste', paste)
				addEventListener('resize', hold)
			}),
			() => Effect.never,
			Effect.fnUntraced(function* () {
				document.removeEventListener('paste', paste)
				removeEventListener('resize', hold)
				yield* Effect.yieldNow
				if (document.activeElement?.matches('body, [data-opened]') !== true) return
				// Its own row in what holds it, else the row of what opened in its place, which Safari never focuses on a click, else its own in the list.
				const opened = document.querySelector<HTMLElement>('[data-open] > [data-opened]') ?? node
				const row =
					opened.querySelector<HTMLElement>(rowOf(node)) ??
					document.querySelector<HTMLElement>(rowOf(opened)) ??
					document.querySelector<HTMLElement>(rowOf(node))
				row?.focus({preventScroll: true})
				row?.scrollIntoView({block: 'nearest'})
			})
		),
		Component.noop
	)
})

// A page as a list of rows (`web/row`, each a `data-row-link`) beside the item open in it. On a phone the list fills the page and the open one lies over it, so Back returns to the same row and scroll.
export function Split<M>(
	h: Html.H<M>,
	options: {
		// What its scroll is kept under, unless its rows say themselves where it opens, and what it is called.
		readonly key: Option.Option<string>
		readonly label: string
		// Closes what was opened, as Escape does; none while the open side only shows the first.
		readonly leave: Option.Option<Press>
		readonly opened: View.Input<M>
		readonly rows: readonly View.Input<M>[]
	}
) {
	const split = h.div
		.key('split')
		.class('ui-split')
		.attrs({
			'data-leaves': Option.isSome(options.leave) ? '' : undefined,
			'data-open': Option.isSome(options.leave) ? '' : undefined
		})
	const list = h.nav.key('list').class('ui-split-list ui-rows').attr('aria-label', options.label)
	return Option.match(options.leave, {onNone: () => split, onSome: leave => leave(split, LEAVE)}).children(
		Option.match(options.key, {onNone: () => list, onSome: key => list.onMount(ListPlace({key}))}).children(
			...options.rows
		),
		options.opened
	)
}

// The open side. One nobody opened yet, the first of the list, takes no focus and no paste.
export function Opened<M>(
	h: Html.H<M>,
	options: {
		readonly chosen: boolean
		// The address of its row.
		readonly href: string
		readonly label: string
		// Opened from another open item, which Back leads to beside the list as well.
		readonly within: boolean
	}
) {
	const section = h.section
		.key(`${options.chosen ? 'opened' : 'shown'}:${options.href}`)
		.class('ui-opened')
		.attrs({
			'aria-label': options.label,
			'data-opened': options.href,
			'data-within': options.within ? '' : undefined,
			tabindex: '-1'
		})
	return options.chosen ? section.onMount(HoldOpened({})) : section
}

// What the open side starts with: the way back where there is one, its mark, its name and how it stands.
export function OpenedHead<M>(
	h: Html.H<M>,
	options: {
		readonly back?: View.Input<M>
		readonly end: View.Input<M>
		readonly endTone?: Tone | undefined
		readonly lead: View.Input<M>
		readonly title: string
	}
) {
	return h.header.children(
		options.back,
		options.lead,
		h.h2.children(options.title),
		h.span.attr('data-tone', options.endTone).children(options.end)
	)
}
