import './system.css'

import {Array, Effect, Function, Option, Predicate, String} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Button} from './controls.ts'
import {RestoreSheetFocus} from './focus.ts'
import {Icon} from './icon.ts'
import {UNDO_KEYS} from './menu.ts'

import type {Press, SymbolName} from '#src/shared/model.ts'
import type {Tone} from '#src/shared/tokens.ts'
import type {UndoOptions} from '#src/shared/undo.ts'

// An empty, failed or waiting place: its symbol, what it is, why, and what to do about it, centred where the content would be.
export function Empty<M>(
	h: Html.H<M>,
	options: {
		readonly actions?: readonly View.Input<M>[]
		// A wait shows a spinner in place of the symbol.
		readonly busy?: boolean | undefined
		readonly cause?: string | undefined
		readonly symbol?: SymbolName | undefined
		readonly title: string
		readonly tone?: Tone | undefined
	}
) {
	return h.div
		.class('ui-empty')
		.attr('data-tone', options.tone)
		.children(
			options.busy === true
				? h.span.class('ui-spinner').attr('aria-hidden', 'true')
				: Option.getOrUndefined(
						Option.map(Option.fromUndefinedOr(options.symbol), symbol =>
							h.span.class('ui-mark').attr('aria-hidden', 'true').children(Icon(h, symbol))
						)
					),
			h.p.attr('role', 'status').children(options.title),
			Predicate.isNotUndefined(options.cause) && h.p.children(options.cause),
			Array.isReadonlyArrayNonEmpty(options.actions ?? []) &&
				h.div.class('ui-empty-actions').children(...(options.actions ?? []))
		)
}

// A wait with nothing to say but what it waits for, such as a page still loading; it shows only after 300 ms.
export function Spinner<M>(h: Html.H<M>, label: string) {
	return h.span.class('ui-spinner').attrs({'aria-label': label, role: 'status'})
}

// A quiet line about what is under it, such as Showing a saved copy, with its one action.
export function Notice<M>(
	h: Html.H<M>,
	options: {readonly action?: View.Input<M>; readonly text: string; readonly tone?: Tone | undefined}
) {
	return h.div
		.class('ui-notice')
		.attr('data-tone', options.tone)
		.children(
			Icon(h, Predicate.isUndefined(options.tone) ? 'info.circle' : 'exclamationmark.triangle', 14),
			h.p.attr('role', 'status').children(options.text),
			options.action
		)
}

// What just happened, at the foot of the page, with its one action, such as Undo.
export function Toast<M>(
	h: Html.H<M>,
	options: {readonly action?: View.Input<M>; readonly text: string; readonly tone?: Tone | undefined}
) {
	return h.div
		.class('ui-toast')
		.attr('data-tone', options.tone)
		.children(
			Predicate.isNotUndefined(options.tone) && Icon(h, 'exclamationmark.triangle', 14),
			// A failure interrupts, as the iPhone's alert does; anything else waits its turn.
			h.p.attr('role', options.tone === 'error' ? 'alert' : 'status').children(options.text),
			options.action
		)
}

// ⌘Z, or Ctrl+Z, presses the button it stands on, unless a field is being typed in, whose own undo it is. The listener cancels the key as it is pressed: the browser's own undo would also take back the last edit of a field left before.
const UndoKey = Mount.make('DeslopUndoKey', {}, (button: HTMLElement) => {
	function press(event: KeyboardEvent) {
		if (
			String.toLowerCase(event.key) !== 'z' ||
			!(event.metaKey || event.ctrlKey) ||
			event.shiftKey ||
			event.altKey ||
			(event.target instanceof Element && event.target.matches('input, textarea, select, [contenteditable]'))
		) {
			return
		}
		event.preventDefault()
		button.click()
	}
	return Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => document.addEventListener('keydown', press)),
			() => Effect.never,
			() => Effect.sync(() => document.removeEventListener('keydown', press))
		),
		Component.noop
	)
})

// What a delete leaves behind for eight seconds: what went, and the one press, or ⌘Z, that brings it back. A page draws one, for its latest delete, and a failure takes its place.
export function UndoToast<M>(h: Html.H<M>, offer: UndoOptions) {
	return Toast(h, {
		action: offer
			.undo(Button(h, {variant: 'ghost'}), 'click')
			.attr('aria-keyshortcuts', UNDO_KEYS)
			.onMount(UndoKey({}))
			.children('Undo'),
		text: offer.text
	}).key(`undo:${offer.text}`)
}

// What is asked over the page: a titled modal with its answers at the foot.
export type DialogOptions<M> = {
	readonly actions: View.Input<M>
	// What the question carries beyond its words, such as the picture of what it deletes.
	readonly body?: View.Input<M>
	readonly dismiss: Press
	readonly label: string
	readonly open: boolean
	// A write in flight, during which Escape and a click outside leave the dialog open.
	readonly pending: boolean
	// What the answer does, in a sentence under the body, such as This permanently deletes the original.
	readonly text?: string | undefined
}

// The one dialog, a modal over the page.
export function Dialog<M>(h: Html.H<M>, options: DialogOptions<M>) {
	const dialog = h.dialog
		.modal(options.open)
		.attr('closedby', options.pending ? 'none' : 'any')
		.on('cancel', Function.constUndefined, {preventDefault: 'always'})
	return (
		(options.pending ? dialog : options.dismiss(dialog, 'cancel'))
			// Its answer returns focus to what opened it, or to the row in its place when the answer took the opener away.
			.onMount(RestoreSheetFocus({}))
			.class('ui-dialog')
			.attr('aria-label', options.label)
			.children(
				h.h2.children(options.label),
				options.body,
				Predicate.isNotUndefined(options.text) && h.p.children(options.text),
				h.div.class('ui-dialog-actions').children(options.actions)
			)
	)
}
