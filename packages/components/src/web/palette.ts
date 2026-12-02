import {Array, Effect, Function, Option, Queue, Schema, Stream, String, pipe} from 'effect'

import {Component, Mount, UiSchema} from 'effect/ui'
import {Html, HtmlKeyboard} from 'effect/ui/html'
import {Dialog, DialogEvents} from 'effect/ui/kit'

import {focusedIndex, rememberPaletteOpener, watch} from './layout.ts'

import type {Absent, PaletteAction, ToolbarMenuItem, ToolbarOptions} from '#src/shared/model.ts'

const EDITOR = 'input, textarea, select, [role="textbox"], [role="combobox"], [role="spinbutton"]'
const OVERLAY =
	'dialog[open], [role="dialog"][aria-modal="true"]:not([inert]), [role="alertdialog"][aria-modal="true"]:not([inert]), .design-menu:popover-open, [role="menu"]:popover-open, :popover-open [role="menu"]'
const RESULTS = 'design-palette-results'

export function toolbarCommands(toolbar: ToolbarOptions | Absent, scope: string) {
	if (toolbar === undefined) return []
	const items = Array.flatMap(toolbar.actions, action => {
		if (action.disabled === true) return []
		return action.menu ?? [action]
	})
	return Array.flatMap(items, (item: ToolbarMenuItem) => {
		if (item.disabled === true || item.destructive === true || item.palette !== true) return []
		if (Array.countBy(items, candidate => candidate.id === item.id) !== 1) return []
		return [
			{
				id: `${scope}:${item.id}`,
				label: item.label,
				press: (el, event) => toolbar.choose(el, event, () => item.id)
			} satisfies PaletteAction
		]
	})
}

const Message = UiSchema.TaggedEnum({
	Closed: {},
	Filtered: {query: Schema.String},
	Highlighted: {id: Schema.String},
	Opened: {}
})

const OpenOnShortcut = Mount.makeStream('OpenActionPalette', {args: {}}, (frame: HTMLDivElement) =>
	watch<ReturnType<typeof Message.Opened>>(out => {
		function open(event: KeyboardEvent) {
			if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.shiftKey) return
			if (event.key !== 'k' || event.metaKey === event.ctrlKey) return
			if (
				Array.some(
					event.composedPath(),
					target => target instanceof HTMLElement && (target.isContentEditable || target.matches(EDITOR))
				)
			) {
				return
			}
			if (document.querySelector(OVERLAY) !== null) return
			event.preventDefault()
			rememberPaletteOpener(frame, document.activeElement)
			Queue.offerUnsafe(out, Message.Opened())
		}
		document.addEventListener('keydown', open)
		return () => document.removeEventListener('keydown', open)
	})
)

const ActivateOption = Mount.makeStream('ActivatePaletteOption', {args: {}}, (node: HTMLInputElement) =>
	watch<never>(() => {
		function enter(event: KeyboardEvent) {
			if (
				event.key !== 'Enter' ||
				event.isComposing ||
				event.defaultPrevented ||
				event.altKey ||
				event.ctrlKey ||
				event.metaKey ||
				event.shiftKey
			) {
				return
			}
			event.preventDefault()
			if (event.repeat) return
			const id = node.getAttribute('aria-activedescendant')
			if (id === null) return
			// Deliver keyboard activation through the same current binding as a pointer activation.
			const option = node.ownerDocument.getElementById(id)
			if (option instanceof HTMLButtonElement && node.closest('.design-palette')?.contains(option) === true) {
				option.click()
			}
		}
		node.addEventListener('keydown', enter)
		return () => node.removeEventListener('keydown', enter)
	})
)

const RevealOption = Mount.make(
	'RevealPaletteOption',
	{args: {id: Schema.optional(Schema.String)}},
	(list: HTMLElement, _initial, changes) =>
		pipe(
			changes,
			Stream.runForEach(selection =>
				Effect.sync(() => {
					if (selection.id === undefined) return
					const option = list.ownerDocument.getElementById(selection.id)
					if (option !== null && list.contains(option)) option.scrollIntoView({block: 'nearest'})
				})
			),
			Effect.as(Component.noop)
		)
)

const Palette = Html.component({
	message: Message,
	model: Schema.Struct({active: Schema.optionalKey(Schema.String), open: Schema.Boolean, query: Schema.String}),
	name: 'DesignActionPalette',
	restore: false
}).make({
	init: () => ({open: false, query: ''}),
	parts: (p, model) => {
		const close = p.part('button', el => el.on('click', Message.Closed()))
		const field = p.part('input', (el, previous: string | Absent, next: string | Absent) =>
			el
				.on('input', input => Message.Filtered({query: input.value}))
				.on(
					'keydown',
					HtmlKeyboard.shortcuts([
						...Option.toArray(
							Option.map(Option.fromUndefinedOr(previous), id => ({
								key: 'ArrowUp',
								message: Message.Highlighted({id}),
								whileTyping: true
							}))
						),
						...Option.toArray(
							Option.map(Option.fromUndefinedOr(next), id => ({
								key: 'ArrowDown',
								message: Message.Highlighted({id}),
								whileTyping: true
							}))
						)
					]),
					{preventDefault: true}
				)
		)
		const shortcuts = p.part('div', el => el.onMount(OpenOnShortcut({})))
		return p.child(Dialog, {
			onEmit: event => {
				if (DialogEvents.isAnyOf(['RequestedClose'])(event)) return Message.Closed()
				return undefined
			},
			parts: dialog => ({...model, close, dialog, field, shortcuts}),
			props: {open: model.open, openMethod: 'keyboard'}
		})
	},
	update: {
		Closed: () => ({open: false, query: ''}),
		Filtered: ($, input) => ({open: $.model.open, query: input.query}),
		Highlighted: ($, item) => $.evolve({active: item.id}),
		Opened: $ => $.evolve({open: true})
	}
})

function optionId(index: number) {
	return `design-palette-option-${index}`
}

export function ActionPalette<M>(h: Html.H<M>, commands: readonly PaletteAction[]) {
	// A disabled copy still makes an ID ambiguous.
	const byId = Array.groupBy(commands, action => action.id)
	const enabled = Array.filter(
		commands,
		action =>
			action.disabled !== true &&
			action.destructive !== true &&
			action.form === undefined &&
			byId[action.id]?.length === 1
	)
	if (Array.isReadonlyArrayEmpty(enabled)) return undefined

	return Palette(h, {
		key: 'action-palette',
		view: palette => {
			const frame = palette.shortcuts(h.div.attr('data-design-action-palette', '').style({display: 'contents'}))
			const portal = palette.dialog.portal(h.div)
			if (portal === undefined) return frame

			const query = String.toLowerCase(String.trim(palette.query))
			const matches = Array.filter(enabled, action => String.includes(String.toLowerCase(action.label), query))
			const active = palette.active ?? Option.getOrUndefined(Array.head(matches))?.id
			const index = pipe(
				matches,
				Array.findFirstIndex(item => item.id === active),
				Option.getOrElse(Function.constant(-1))
			)
			const selected = Option.getOrUndefined(Option.liftPredicate(optionId(index), () => index >= 0))
			function adjacent(key: string) {
				const at = focusedIndex(key, true, index, matches.length - 1)
				if (at === undefined) return undefined
				return matches[at]?.id
			}
			const input = palette.dialog
				.initialFocus(palette.field(h.input, adjacent('ArrowUp'), adjacent('ArrowDown')))
				.attrs({
					'aria-activedescendant': selected,
					'aria-autocomplete': 'list',
					'aria-controls': RESULTS,
					'aria-expanded': 'true',
					'aria-label': 'Search actions',
					autocomplete: 'off',
					placeholder: 'Search actions',
					role: 'combobox',
					spellcheck: 'false',
					type: 'text'
				})
				.value(palette.query)
				.onMount(ActivateOption({}))
			const results = Array.map(matches, (action, i) =>
				action.press(
					palette
						.close(h.button)
						.key(action.id)
						.attrs({'aria-selected': `${i === index}`, id: optionId(i), role: 'option', tabindex: '-1', type: 'button'})
						.children(action.label),
					'click'
				)
			)
			return frame.children(
				portal.children(
					palette.dialog.backdrop(h.div.class('design-palette-backdrop')),
					palette.dialog.viewport(h.div.class('design-palette-viewport')).children(
						palette.dialog.popup(h.div.class('design-palette')).children(
							h.header.children(
								palette.dialog.title(h.h2).children('Actions'),
								palette.dialog.close(h.button.class('design-control')).children('Close')
							),
							input,
							h.div
								.attrs({'aria-label': 'Actions', id: RESULTS, role: 'listbox'})
								.onMount(RevealOption({id: selected}))
								.children(results),
							Array.isReadonlyArrayEmpty(matches) && h.p.attr('role', 'status').children('No matching actions')
						)
					)
				)
			)
		}
	})
}
