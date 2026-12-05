import './header.css'

import {Array, Boolean, Effect, Function, MutableRef, Option} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Icon} from './design.ts'

import type {ToolbarMenuItem, ToolbarOptions} from '#src/shared/model.ts'

export type Figure = {readonly label: string; readonly value: string}

// The control the header draws again for the user until their next key or pointer press: the logo (empty) after the way home, a range's button after it was chosen. A screen drawn again as its reads arrive removed the button that held focus.
const refocus = MutableRef.make(Option.none<string>())

function keepFocus(id: string) {
	MutableRef.set(refocus, Option.some(id))
	function settle() {
		MutableRef.set(refocus, Option.none())
	}
	document.addEventListener('keydown', settle, {capture: true, once: true})
	document.addEventListener('pointerdown', settle, {capture: true, once: true})
}

// Gives that control focus when its header appears, and starts keeping focus when this header's logo is the way home.
const RestoreFocus = Mount.make('RestoreHardHeaderFocus', {}, (header: HTMLElement) =>
	Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				if (header.ownerDocument.activeElement === header.ownerDocument.body) {
					Option.map(MutableRef.get(refocus), id => {
						const control = Boolean.match(id === '', {
							onFalse: () => header.querySelector(`[data-hard-id="${CSS.escape(id)}"]`),
							onTrue: () => header.firstElementChild
						})
						if (control instanceof HTMLElement) control.focus({preventScroll: true})
					})
				}
				// Before the click's own handler, which may draw the home straight away.
				function leave(event: Event) {
					if (
						header.dataset['returnsHome'] !== undefined &&
						event.target instanceof Node &&
						header.firstElementChild?.contains(event.target) === true
					) {
						keepFocus('')
					}
				}
				header.addEventListener('click', leave, true)
				return () => header.removeEventListener('click', leave, true)
			}),
			() => Effect.never,
			cleanup => Effect.sync(cleanup)
		),
		Component.noop
	)
)

// An app's one hard bar across the top: what opens its overview, the figures that matter now, and the control that sets the range. `returnsHome` says the logo takes the user to the app's home, which then gives the logo focus.
export function HardHeader<M>(
	h: Html.H<M>,
	options: {
		readonly figures: readonly Figure[]
		readonly leading: View.Input<M>
		readonly returnsHome?: boolean
		readonly trailing?: View.Input<M>
	}
) {
	return h.header
		.class('design-hard-header')
		.attr(
			'data-returns-home',
			Boolean.match(options.returnsHome === true, {onFalse: Function.constUndefined, onTrue: Function.constant('')})
		)
		.onMount(RestoreFocus({}))
		.children(
			options.leading,
			h.dl
				.class('design-hard-figures')
				.children(
					Array.map(options.figures, figure =>
						h.div.key(figure.label).children(h.dt.children(figure.label), h.dd.children(figure.value))
					)
				),
			options.trailing
		)
}

// The range as one row of square buttons, the chosen one inverted; a button draws its logo (a data URL, in the button's colour) or its symbol in place of its label, which stays what a screen reader says.
export function HardRange<M>(
	h: Html.H<M>,
	label: string,
	items: readonly (ToolbarMenuItem & {readonly source?: string})[],
	choose: ToolbarOptions['choose']
) {
	return h.div
		.class('design-hard-range')
		.attrs({'aria-label': label, role: 'group'})
		.children(
			Array.map(items, item =>
				choose(
					h.button
						.key(item.id)
						.attrs({
							'aria-label': Option.match(Option.fromUndefinedOr(item.source ?? item.symbol), {
								onNone: Function.constUndefined,
								onSome: Function.constant(item.label)
							}),
							'aria-pressed': Option.match(Option.fromUndefinedOr(item.checked), {
								onNone: Function.constUndefined,
								onSome: checked => `${checked}` as const
							}),
							'data-hard-id': item.id,
							type: 'button'
						})
						.children(
							Option.match(Option.fromUndefinedOr(item.source), {
								onNone: () =>
									Option.match(Option.fromUndefinedOr(item.symbol), {
										onNone: () => item.label,
										onSome: symbol => Icon(h, symbol, 16)
									}),
								onSome: source =>
									h.span
										.attr('aria-hidden', 'true')
										.class('design-hard-logo')
										.style({'--logo': `url("${source}")`})
							})
						),
					'click',
					() => {
						keepFocus(item.id)
						return item.id
					}
				)
			)
		)
}

// A screen of panes under the hard header, which stays put while the panes scroll on their own.
export function HardFrame<M>(h: Html.H<M>, header: View.Input<M>, body: View.Input<M>) {
	return h.div.class('design-hard-frame').children(header, h.div.class('design-hard-frame-body').children(body))
}

// The mark in a list's title bar as a plain button that returns to the app's home, as the header's logo opens the list from it; the home's header takes focus for its logo.
export function HomeMark<M>(
	h: Html.H<M>,
	options: {readonly choose: ToolbarOptions['choose']; readonly id: string; readonly label: string},
	mark: View.Input<M>
) {
	return options
		.choose(h.button.class('design-home-mark').attrs({'aria-label': options.label, type: 'button'}), 'click', () => {
			keepFocus('')
			return options.id
		})
		.children(mark)
}
