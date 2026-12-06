import './header.css'

import {Array, Boolean, Effect, Function, MutableRef, Number, Option, Result, String, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {HeaderActions, Icon, Menu, menuItems} from './design.ts'
import {NavigateMenu} from './layout.ts'

import type {Absent, ToolbarMenuItem, ToolbarOptions} from '#src/shared/model.ts'

// Who is signed in and how to sign out: these toolbar items are the avatar's menu, not cells of their own.
const ACCOUNT = ['account', 'sign-out']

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

function width(element: Element) {
	return element.getBoundingClientRect().width
}

// Figures that cannot all stand whole beside the header's cells take a row of their own under them; the cells' room is what they leave when every one has shrunk to its least.
const DropFigures = Mount.make('DropHardHeaderFigures', {}, (figures: HTMLElement) =>
	Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				const header = figures.parentElement
				if (header === null) throw new TypeError('The header figures need their header')
				function measure() {
					// A cell that cannot shrink, or shrinks only to its content, keeps the width it has.
					const least = pipe(
						Array.fromIterable(header?.children ?? []),
						Array.filter(child => child !== figures),
						Array.map(cell => {
							const style = getComputedStyle(cell)
							if (style.display === 'none') return 0
							if (style.flexShrink === '0') return width(cell)
							return Option.getOrUndefined(Number.parse(String.replace(style.minWidth, 'px', ''))) ?? width(cell)
						}),
						Number.sumAll
					)
					const room = width(header ?? figures) - least
					const needed = Number.sumAll(Array.map(Array.fromIterable(figures.children), width))
					header?.toggleAttribute('data-figures-drop', needed > room + 0.5)
				}
				const sizes = new ResizeObserver(measure)
				sizes.observe(header)
				// A figure's value can widen it while the header keeps its width.
				const values = new MutationObserver(measure)
				values.observe(figures, {characterData: true, childList: true, subtree: true})
				measure()
				return () => {
					sizes.disconnect()
					values.disconnect()
				}
			}),
			() => Effect.never,
			cleanup => Effect.sync(cleanup)
		),
		Component.noop
	)
)

export type RangeItem = ToolbarMenuItem & {readonly source?: string}

export type HeaderRange = {
	readonly choose: ToolbarOptions['choose']
	readonly items: readonly RangeItem[]
	readonly label: string
}

// The menu a header cell opens: the glyph is its button, and the popover is the menu or whatever the caller draws in it.
function HeaderMenu<M>(h: Html.H<M>, id: string, label: string, glyph: View.Input<M>, menu: View.Input<M>) {
	return h.div
		.class('design-hard-menu')
		.children(
			h.button.attrs({'aria-controls': id, 'aria-label': label, popovertarget: id, type: 'button'}).children(glyph),
			menu
		)
}

// An app's one hard bar across the top, every control a cell: the list's toggle, what opens the overview, the figures that matter now, search and filters, the glyphs that set the range, the toolbar's actions and the account's menu. A narrow bar folds the cells that don't fit into its … cell. `returnsHome` says the logo takes the user to the app's home, which then gives the logo focus.
export function HardHeader<M>(
	h: Html.H<M>,
	options: {
		readonly figures: readonly Figure[]
		readonly filters?: View.Input<M>
		readonly leading: View.Input<M>
		readonly range?: HeaderRange
		readonly returnsHome?: boolean
		readonly search?: View.Input<M>
		readonly toggle?: View.Input<M>
		readonly toolbar?: ToolbarOptions | Absent
	}
) {
	const actions = options.toolbar?.actions ?? []
	const account = Array.flatMap(actions, action =>
		Array.filter(action.menu ?? [{...action, disabled: action.disabled}], item => Array.contains(ACCOUNT, item.id))
	)
	const cells = Array.filterMap(actions, action => {
		if (Array.contains(ACCOUNT, action.id)) return Result.failVoid
		if (action.menu === undefined) return Result.succeed(action)
		const menu = Array.filter(action.menu, item => !Array.contains(ACCOUNT, item.id))
		if (Array.isReadonlyArrayEmpty(menu)) return Result.failVoid
		return Result.succeed({...action, menu})
	})
	// The cells' actions, each as a menu item, for the … cell a narrow header folds them into.
	const overflow = Array.flatMap(cells, action =>
		Array.map(
			action.menu ?? [
				{disabled: action.disabled, href: action.href, id: action.id, label: action.label, symbol: action.symbol}
			],
			item => ({...item, disabled: action.disabled === true || item.disabled === true})
		)
	)
	return h.header
		.class('design-hard-header')
		.attr(
			'data-returns-home',
			Boolean.match(options.returnsHome === true, {onFalse: Function.constUndefined, onTrue: Function.constant('')})
		)
		.onMount(RestoreFocus({}))
		.children(
			options.toggle,
			options.leading,
			h.dl
				.class('design-hard-figures')
				.onMount(DropFigures({}))
				.children(
					Array.map(options.figures, figure =>
						h.div.key(figure.label).children(h.dt.children(figure.label), h.dd.children(figure.value))
					)
				),
			options.search,
			options.filters !== undefined &&
				h.div.class('design-hard-filters').attr('data-fold', '').children(options.filters),
			h.span.attr('aria-hidden', 'true').class('design-hard-gap'),
			// The range as one row of square buttons, the chosen one inverted; a button draws its logo (a data URL, in the button's colour) or its symbol in place of its label, which stays what a screen reader says.
			Option.match(Option.fromUndefinedOr(options.range), {
				onNone: Function.constant(false),
				onSome: range =>
					h.div
						.class('design-hard-range')
						.attrs({'aria-label': range.label, 'data-fold': '', role: 'group'})
						.children(
							Array.map(range.items, item =>
								range.choose(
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
			}),
			options.toolbar !== undefined &&
				!Array.isReadonlyArrayEmpty(cells) &&
				HeaderActions(h, {actions: cells, choose: options.toolbar.choose})?.attr('data-fold', ''),
			(options.range !== undefined || options.filters !== undefined || !Array.isReadonlyArrayEmpty(overflow)) &&
				HeaderMenu(
					h,
					'design-hard-more',
					'More',
					Icon(h, 'ellipsis', 16),
					h.div
						.class('design-menu')
						.attrs({'aria-label': 'More', id: 'design-hard-more', popover: 'auto', role: 'group'})
						.onMount(NavigateMenu({}))
						.children(
							options.filters !== undefined && h.div.class('design-hard-filters').children(options.filters),
							options.range !== undefined && menuItems(h, {choose: options.range.choose, items: options.range.items}),
							options.toolbar !== undefined && menuItems(h, {choose: options.toolbar.choose, items: overflow})
						)
				),
			options.toolbar !== undefined &&
				!Array.isReadonlyArrayEmpty(account) &&
				HeaderMenu(
					h,
					'design-hard-account',
					'Account',
					h.span.attr('aria-hidden', 'true').class('design-hard-avatar'),
					Menu(h, {choose: options.toolbar.choose, id: 'design-hard-account', items: account, label: 'Account'}).attr(
						'popover',
						'auto'
					)
				)
		)
}

// A screen of panes under the hard header, which stays put while the panes scroll on their own.
export function HardFrame<M>(h: Html.H<M>, header: View.Input<M>, body: View.Input<M>) {
	return h.div.class('design-hard-frame').children(header, h.div.class('design-hard-frame-body').children(body))
}
