import './system.css'

import {Array, Option, Schema} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'
import {Button as KitButton} from 'effect/ui/kit'

import {NavigateMenu} from './focus.ts'
import {Icon} from './icon.ts'

import type {SymbolName, ToolbarOptions} from '#src/shared/model.ts'

const MORE = 'ui-more-menu'

// A button's weight: the primary action in the app's accent, or a destructive one in the failure colour; any other keeps the quiet fill.
export type ButtonVariant = typeof ButtonVariant.Type
export const ButtonVariant = Schema.Literals(['primary', 'danger'])

// `waits` is for a moment in which there is nothing to press: the button keeps the focus it has, and no press may be wired to it.
export type PressableOptions = {readonly disabled?: boolean | undefined; readonly waits?: boolean | undefined}

function propsOf(options: PressableOptions) {
	const waits = options.waits === true
	return {disabled: options.disabled === true || waits, focusableWhenDisabled: waits}
}

export type ButtonOptions = PressableOptions & {readonly variant?: ButtonVariant | undefined}

// The one button: 32 px, its label after an optional symbol.
export function Button<M>(h: Html.H<M>, options: ButtonOptions = {}) {
	return KitButton(h, {props: propsOf(options)})
		.class('ui-button')
		.attr('data-variant', options.variant)
}

// A link that looks like a button, such as Download; `external` opens it in a new tab.
export function LinkButton<M>(h: Html.H<M>, options: {readonly external?: boolean; readonly href: string}) {
	return h.a
		.class('ui-button')
		.attrs({href: options.href, ...(options.external === true && {rel: 'noreferrer', target: '_blank'})})
}

// A button that is only its symbol; its label names it for VoiceOver and on hover.
export function IconButton<M>(
	h: Html.H<M>,
	options: PressableOptions & {
		readonly danger?: boolean | undefined
		readonly label: string
		// Lit while the page shows what it turned on.
		readonly lit?: boolean | undefined
		readonly symbol: SymbolName
	}
) {
	return KitButton(h, {props: propsOf(options)})
		.class('ui-icon-button')
		.attrs({
			'aria-label': options.label,
			'data-danger': options.danger === true ? '' : undefined,
			'data-lit': options.lit === true ? '' : undefined,
			title: options.label
		})
		.children(Icon(h, options.symbol))
}

// A small label that changes as it is pressed.
export function LabelButton<M>(h: Html.H<M>, options: PressableOptions) {
	return KitButton(h, {props: propsOf(options)}).class('ui-label')
}

// The search over a list: the field the screen wires, under its glass, with the ✕ that clears it once it holds a query, which a finger reaches too.
export function Search<M>(h: Html.H<M>, input: View.Input<M>) {
	return h.label
		.class('ui-search')
		.attr('role', 'search')
		.children(
			Icon(h, 'magnifyingglass', 14),
			input,
			IconButton(h, {label: 'Clear search', symbol: 'xmark'}).attrs({'data-search-clear': '', tabindex: '-1'})
		)
}

// The search field a screen wires inside `Search`, named by `label`, which is its placeholder.
export function SearchInput<M>(h: Html.H<M>, label: string) {
	return h.input.attrs({
		'aria-label': label,
		autocapitalize: 'none',
		autocomplete: 'off',
		enterkeyhint: 'search',
		placeholder: label,
		spellcheck: 'false',
		type: 'search'
	})
}

// What a menu offers: its symbol and words, and where it leads out of the app, if anywhere. One that destroys comes last, after a separator.
export type MenuItemOptions = {
	readonly destructive: boolean
	readonly href: Option.Option<string>
	readonly id: string
	readonly label: string
	readonly symbol: SymbolName
}

// What a button that names `id` as its `popovertarget` opens.
export function Menu<M>(h: Html.H<M>, options: {readonly id: string; readonly label: string}) {
	return h.div
		.class('ui-menu')
		.attrs({
			'aria-label': options.label,
			'data-menu': '',
			id: options.id,
			popover: 'auto',
			role: 'group',
			tabindex: '-1'
		})
		.onMount(NavigateMenu({}))
}

// A More button and the menu it opens; `note` is said over its items, and `choose` hears the one pressed.
export function MoreMenu<M>(
	h: Html.H<M>,
	options: {
		readonly choose: ToolbarOptions['choose']
		readonly items: readonly MenuItemOptions[]
		readonly note: Option.Option<string>
	}
) {
	return h.div.class('ui-more').children(
		IconButton(h, {label: 'More', symbol: 'ellipsis'}).attrs({'aria-controls': MORE, popovertarget: MORE}),
		Menu(h, {id: MORE, label: 'More'}).children(
			Option.getOrUndefined(Option.map(options.note, note => h.p.class('ui-menu-note').children(note))),
			Array.flatMap(options.items, (item, index) => {
				const content = [Icon(h, item.symbol), h.span.children(item.label)]
				return [
					item.destructive &&
						index > 0 &&
						h.div.key(`${item.id}-separator`).class('ui-menu-separator').attr('role', 'separator'),
					Option.match(item.href, {
						onNone: () =>
							options.choose(
								KitButton(h, {props: {}})
									.key(item.id)
									.class('ui-menu-item')
									.attrs({'data-danger': item.destructive ? '' : undefined, 'data-menu-item': ''})
									.children(content),
								'click',
								() => Option.some(item.id)
							),
						onSome: href =>
							h.a
								.key(item.id)
								.class('ui-menu-item')
								.attrs({'data-menu-item': '', href, rel: 'noreferrer', target: '_blank'})
								.children(content)
					})
				]
			})
		)
	)
}

export function Badge<M>(h: Html.H<M>) {
	return h.li.class('ui-badge')
}

// A placeholder whose app decides how many bars match the content.
export function Skeleton<M>(h: Html.H<M>) {
	return h.div.attrs({'aria-label': 'Loading', 'data-skeleton': '', role: 'status'})
}

export function StepButton<M>(h: Html.H<M>, options: {readonly forward: boolean; readonly label: string}) {
	return IconButton(h, {label: options.label, symbol: options.forward ? 'chevron.right' : 'chevron.left'}).attr(
		'data-surface',
		'canvas'
	)
}
