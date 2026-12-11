import type {Native} from '@effect/ui-native'

import {Array, Option, Schema} from 'effect'
import type {Record} from 'effect'

import type {ButtonOptions, PaneLeaf, Press, SheetOptions, ToolbarMenuItemOptions} from '#src/shared/model.ts'

export type LayoutStyle = Record.ReadonlyRecord<string, string | number>
export type ViewStyle = LayoutStyle & Native.ViewStyle

export type ViewOptions = {
	// Hidden from assistive technology on the web.
	decorative?: boolean | undefined
	key?: string | undefined
	style?: ViewStyle | undefined
}

// What a whole-screen message is about, which picks its symbol: a sign-in to make, a wait on someone else, a refusal, a link that leads nowhere, a failure, or work under way.
export type MessageKind = typeof MessageKind.Type
const MessageKind = Schema.Literals(['busy', 'failure', 'missing', 'refused', 'sign-in', 'waiting'])

// A whole-screen message: a short title, and the one-line cause under it.
export type MessageOptions = {cause?: string | undefined; kind: MessageKind; title: string}

// What a screen's view draws with, implemented once per host: `H` is the host's element builders and `C` its content.
export type Components<H, C, S> = {
	button: (host: H, options: ButtonOptions) => PaneLeaf<C>
	caption: (host: H, text: string) => PaneLeaf<C>
	layout: (host: H, options: {content: C}) => S
	logs: (host: H, text: string) => PaneLeaf<C>
	message: (host: H, options: MessageOptions, actions: readonly C[]) => PaneLeaf<C>
	notice: (host: H, text: string) => PaneLeaf<C>
	paragraph: (host: H, text: string, alert: boolean) => PaneLeaf<C>
	view: (host: H, options: ViewOptions, children: readonly C[]) => PaneLeaf<C>
}

export function deleteItem(id: string, options: {disabled: boolean}) {
	return {destructive: true, disabled: options.disabled, id, label: 'Delete'} satisfies ToolbarMenuItemOptions
}

// The web keeps the confirmation open but inert during the write, and drawn while closed so it can fade out; iPhone presents the same choice as a system alert.
export function destructiveConfirmation<H, C>(
	host: H,
	ui: Pick<Components<H, C, never>, 'button'> & Pick<Components<H, C, never>, 'paragraph'>,
	options: {
		action: string
		confirm: Press
		dismiss: Press
		label: string
		message?: string
		open: boolean
		pending: boolean
		pendingLabel: string
	}
): SheetOptions<C> {
	return {
		actions: [
			ui.button(host, {disabled: options.pending, label: 'Cancel', press: options.dismiss}),
			ui.button(host, {
				destructive: true,
				disabled: options.pending,
				label: options.pending ? options.pendingLabel : options.action,
				press: options.confirm
			})
		],
		body: Array.fromOption(Option.map(Option.fromUndefinedOr(options.message), text => ui.paragraph(host, text, true))),
		confirmation: {action: options.action, confirm: options.confirm, message: options.message},
		dismiss: options.dismiss,
		label: options.label,
		open: options.open,
		pending: options.pending
	}
}

// A failed action as the iPhone's system alert: `title` names what failed, such as “Couldn’t Delete FR 206”, the cause sits under it, OK closes it and Retry, when given, asks again.
export function failureAlert<C>(options: {
	cause: string
	dismiss: Press
	retry?: Press | undefined
	title: string
}): SheetOptions<C> {
	return {
		body: [],
		dismiss: options.dismiss,
		failure: {cause: options.cause, retry: options.retry},
		label: options.title,
		open: true
	}
}

// An element with the key its options name, if any.
export function keyed<E extends {key: (key: string) => E}>(element: E, key: Option.Option<string>) {
	return Option.match(key, {onNone: () => element, onSome: found => element.key(found)})
}
