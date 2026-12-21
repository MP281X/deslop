import {Option, Schema} from 'effect'

import {Control} from '#src/shared/model.ts'
import type {ButtonOptions, FailureAlertOptions, PaneLeaf, Press, SymbolName} from '#src/shared/model.ts'
import {STATE_SYMBOLS} from '#src/shared/sections.ts'

// What a whole-screen message is about, which picks its symbol: a sign-in to make, a wait on someone else, a refusal, a link that leads nowhere, a failure, or work under way.
export type MessageKind = typeof MessageKind.Type
export const MessageKind = Schema.Literals(['busy', 'failure', 'missing', 'refused', 'sign-in', 'waiting'])

// Each whole-screen message's symbol, the same on the web and the iPhone; work under way draws its spinner instead.
export const MESSAGE_SYMBOLS = {
	failure: STATE_SYMBOLS.failed,
	missing: STATE_SYMBOLS.missing,
	refused: 'lock',
	'sign-in': 'person.crop.circle',
	waiting: 'hourglass'
} as const satisfies Record<Exclude<MessageKind, 'busy'>, SymbolName>

// A whole-screen message: a short title, and the one-line cause under it.
export type MessageOptions = {cause?: string | undefined; kind: MessageKind; title: string}

// What a screen's view draws with, implemented once per host: `H` is the host's element builders and `C` its content.
export type Components<H, C, S> = {
	button: (host: H, options: ButtonOptions) => PaneLeaf<C>
	layout: (host: H, options: {content: C}) => S
	message: (host: H, options: MessageOptions, actions: readonly C[]) => PaneLeaf<C>
	notice: (host: H, text: string) => PaneLeaf<C>
}

// Delete, for what is owned and goes for good, worded and drawn alike in every app's rows, toolbars, swipes and questions.
export const DELETE = {label: 'Delete', symbol: 'trash'} as const satisfies {
	readonly label: string
	readonly symbol: SymbolName
}

export function deleteItem(id: string, options: {disabled: boolean}) {
	return Control.cases.Command.make({
		destructive: true,
		disabled: options.disabled,
		id,
		label: DELETE.label,
		symbol: Option.some(DELETE.symbol)
	})
}

// The standard system controls whose symbol alone says what they do, as iOS draws them: Close, Back, a disclosure's chevron, the sort's chevrons, Share, the keyboard's Dismiss, Confirm's checkmark and Delete's trash. A toolbar draws an action with one of these as its symbol alone, where the system places it; `@deslop/lint`'s `action-symbol` allows a symbol alone only from the same list.
export const SYSTEM_CONTROL_SYMBOLS: readonly string[] = [
	'checkmark',
	'chevron.backward',
	'chevron.down',
	'chevron.right',
	'chevron.up',
	'keyboard.chevron.compact.down',
	'square.and.arrow.up',
	'trash',
	'xmark'
]

// The question before a destructive action, worded alike on every surface: the action's own word, then what it acts on, such as “Delete FR 206?” or “Remove @ada?”. The dialog's button repeats the word.
export function confirmTitle(action: string, subject: string) {
	return `${action} ${subject}?`
}

// The turns of a list read a page at a time, worded and drawn alike on the web and the iPhone.
export const PAGE_TURNS = {
	next: {label: 'Next page', symbol: 'chevron.right'},
	previous: {label: 'Previous page', symbol: 'chevron.left'}
} as const satisfies Record<string, {readonly label: string; readonly symbol: SymbolName}>

// The mark beside a sorted column or choice: which way it runs, on the web's headers and both platforms' sort menus.
export const SORT_SYMBOLS = {ascending: 'chevron.up', descending: 'chevron.down'} as const satisfies Record<
	string,
	SymbolName
>

// What a failed write is titled when it has no name of its own, on every surface.
export const ACTION_FAILED = 'Couldn’t complete the action'

// What a sign-out the server did not confirm is titled, on every surface.
export const SIGN_OUT_FAILED = 'Couldn’t finish signing out'

// A failed action as the iPhone's system alert, and on the web as `failureToast`: `title` names what failed, such as “Couldn’t delete FR 206”, the cause sits under it, OK closes it and Retry, when given, asks again.
export function failureAlert(options: {cause: string; dismiss: Press; retry?: Press | undefined; title: string}) {
	return {
		dismiss: options.dismiss,
		failure: {cause: options.cause, retry: options.retry},
		label: options.title
	} satisfies FailureAlertOptions
}
