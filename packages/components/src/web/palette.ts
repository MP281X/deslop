import {Array, Effect, Function, Option, Queue, Schema, Stream, String, pipe} from 'effect'

import {Component, Mount, UiSchema} from 'effect/ui'
import {Html, HtmlKeyboard} from 'effect/ui/html'

import {focusedIndex, rememberPaletteOpener, restorePaletteOpener, watch} from './layout.ts'

import type {Absent, PaletteAction, ToolbarAction, ToolbarMenuItem, ToolbarOptions} from '#src/shared/model.ts'

const EDITOR = 'input, textarea, select, [role="textbox"], [role="combobox"], [role="spinbutton"]'
const OVERLAY =
	'dialog[open], [role="dialog"][aria-modal="true"]:not([inert]), [role="alertdialog"][aria-modal="true"]:not([inert]), .design-menu:popover-open, [role="menu"]:popover-open, :popover-open [role="menu"]'
const RESULTS = 'design-palette-results'

type RangeIds = typeof RangeIds.Type
const RangeIds = Schema.Array(Schema.String)
const sameRanges = Schema.toEquivalence(RangeIds)

export type WebAction = PaletteAction & {range?: string | Absent}

export function toolbarRange(action: ToolbarAction) {
	if (action.symbol === 'clock' && (action.id === 'range' || action.id === 'ranges')) return action.menu
	return undefined
}

export function rangeControlId(scope: string, action: ToolbarAction) {
	return `design-range-${scope}-${action.id}`
}

const Message = UiSchema.TaggedEnum({
	Closed: {},
	Filtered: {query: Schema.String},
	Highlighted: {id: Schema.String},
	Opened: {ranges: RangeIds},
	RangesChanged: {ranges: RangeIds}
})

type ShortcutControls = typeof ShortcutControls.Type
const ShortcutControls = Schema.Struct({ids: RangeIds, open: Schema.Boolean, ordinary: Schema.Boolean})

// The declared range points at its own drawn group; CSS is the source of visibility.
const rangeControls = {
	visible(doc: Document, id: string) {
		return (doc.getElementById(id)?.getClientRects().length ?? 0) > 0
	},
	watch(frame: HTMLDivElement, controls: ShortcutControls) {
		return watch<typeof Message.Type>(out => {
			const doc = frame.ownerDocument
			function ranges() {
				return Array.filter(controls.ids, id => rangeControls.visible(doc, id))
			}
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
				if (doc.querySelector(OVERLAY) !== null) return
				const visible = ranges()
				if (!controls.ordinary && Array.isReadonlyArrayEmpty(visible)) return
				event.preventDefault()
				rememberPaletteOpener(frame, doc.activeElement)
				Queue.offerUnsafe(out, Message.Opened({ranges: visible}))
			}
			const observer = new ResizeObserver(() => {
				Queue.offerUnsafe(out, Message.RangesChanged({ranges: ranges()}))
			})
			if (controls.open) {
				for (const id of controls.ids) {
					const control = doc.getElementById(id)
					if (control !== null) observer.observe(control)
				}
				Queue.offerUnsafe(out, Message.RangesChanged({ranges: ranges()}))
			}
			doc.addEventListener('keydown', open)
			return () => {
				doc.removeEventListener('keydown', open)
				observer.disconnect()
			}
		})
	}
}

const OpenOnShortcut = Mount.makeStream(
	'OpenActionPalette',
	{args: ShortcutControls.fields},
	(frame: HTMLDivElement, _initial, changes) =>
		Stream.switchMap(changes, controls => rangeControls.watch(frame, controls))
)

export function toolbarCommands(toolbar: ToolbarOptions | Absent, scope: string, dock = scope) {
	if (toolbar === undefined) return []
	const items = Array.flatMap(toolbar.actions, action => {
		if (action.disabled === true) return []
		const range = Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(toolbarRange(action)), () => rangeControlId(dock, action))
		)
		return Array.map(action.menu ?? [action], (item: ToolbarMenuItem) => ({item, range}))
	})
	return Array.flatMap(items, entry => {
		if (entry.item.disabled === true || entry.item.destructive === true || entry.item.palette !== true) return []
		if (Array.countBy(items, candidate => candidate.item.id === entry.item.id) !== 1) return []
		return [
			{
				id: `${scope}:${entry.item.id}`,
				label: entry.item.label,
				press: (el, event) =>
					toolbar.choose(el, event, () => {
						if (entry.range !== undefined && !rangeControls.visible(document, entry.range)) return undefined
						return entry.item.id
					}),
				range: entry.range
			} satisfies WebAction
		]
	})
}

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

// The shortcut's opener takes focus back once the dialog is gone, unless the action pressed moved it somewhere else.
const RestoreOpener = Mount.make('RestorePaletteOpener', {}, (dialog: HTMLElement) =>
	Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => dialog.closest<HTMLElement>('[data-design-action-palette]')),
			() => Effect.never,
			frame =>
				Effect.sync(() => {
					if (frame !== null) restorePaletteOpener(frame)
				})
		),
		Component.noop
	)
)

const Palette = Html.component({
	message: Message,
	model: Schema.Struct({
		active: Schema.optionalKey(Schema.String),
		open: Schema.Boolean,
		query: Schema.String,
		ranges: RangeIds
	}),
	name: 'DesignActionPalette',
	restore: false
}).make({
	init: () => ({open: false, query: '', ranges: []}),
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
		const shortcuts = p.part('div', (el, ids: RangeIds, ordinary: boolean) =>
			el.onMount(OpenOnShortcut({ids, open: model.open, ordinary}))
		)
		// Escape and a press outside the dialog ask it to close; the model then removes it.
		const dialog = p.part('dialog', el => el.on('cancel', Message.Closed(), {preventDefault: 'always'}))
		return {...model, close, dialog, field, shortcuts}
	},
	update: {
		Closed: $ => $.set({open: false, query: '', ranges: []}).viewTransition(['design-dialog']),
		Filtered: ($, input) => ({open: $.model.open, query: input.query, ranges: $.model.ranges}),
		Highlighted: ($, item) => $.evolve({active: item.id}),
		Opened: ($, action) => $.evolve({open: true, ranges: action.ranges}).viewTransition(['design-dialog']),
		RangesChanged: ($, action) => {
			if (!$.model.open || sameRanges($.model.ranges, action.ranges)) return $.model
			return $.evolve({ranges: action.ranges})
		}
	}
})

function optionId(index: number) {
	return `design-palette-option-${index}`
}

export function ActionPalette<M>(h: Html.H<M>, commands: readonly WebAction[]) {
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
	const ranges = pipe(
		enabled,
		Array.map(action => Option.fromUndefinedOr(action.range)),
		Array.getSomes,
		Array.dedupe
	)
	const ordinary = Array.some(enabled, action => action.range === undefined)

	return Palette(h, {
		key: 'action-palette',
		view: palette => {
			const frame = palette.shortcuts(
				h.div.attr('data-design-action-palette', '').style({display: 'contents'}),
				ranges,
				ordinary
			)
			if (!palette.open) return frame

			const query = String.toLowerCase(String.trim(palette.query))
			const matches = Array.filter(
				enabled,
				action =>
					(action.range === undefined || Array.contains(palette.ranges, action.range)) &&
					String.includes(String.toLowerCase(action.label), query)
			)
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
			const input = palette
				.field(h.input, adjacent('ArrowUp'), adjacent('ArrowDown'))
				.attrs({
					'aria-activedescendant': selected,
					'aria-autocomplete': 'list',
					'aria-controls': RESULTS,
					'aria-expanded': 'true',
					'aria-label': 'Search actions',
					autocomplete: 'off',
					autofocus: '',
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
				palette
					.dialog(h.dialog.modal(true))
					.class('design-palette')
					.attrs({'aria-label': 'Actions', closedby: 'any'})
					.onMount(RestoreOpener({}))
					.children(
						h.header.children(
							h.h2.children('Actions'),
							palette.close(h.button.class('design-control')).children('Close')
						),
						input,
						h.div
							.attrs({'aria-label': 'Actions', id: RESULTS, role: 'listbox'})
							.onMount(RevealOption({id: selected}))
							.children(results),
						Array.isReadonlyArrayEmpty(matches) && h.p.attr('role', 'status').children('No matching actions')
					)
			)
		}
	})
}
