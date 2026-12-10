import type {Native} from '@effect/ui-native'

import {Array, Option} from 'effect'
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

// What a screen's view draws with, implemented once per host: `H` is the host's element builders and `C` its content.
export type Components<H, C, S> = {
	button: (host: H, options: ButtonOptions) => PaneLeaf<C>
	caption: (host: H, text: string) => PaneLeaf<C>
	layout: (host: H, options: {content: C}) => S
	logs: (host: H, text: string) => PaneLeaf<C>
	message: (host: H, text: string, actions: readonly C[]) => PaneLeaf<C>
	notice: (host: H, text: string) => PaneLeaf<C>
	paragraph: (host: H, text: string, alert: boolean) => PaneLeaf<C>
	// The iPhone's regular sheet detent; the web sizes the sheet to its content.
	regularSheetHeight: Option.Option<number>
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

// An element with the key its options name, if any.
export function keyed<E extends {key: (key: string) => E}>(element: E, key: Option.Option<string>) {
	return Option.match(key, {onNone: () => element, onSome: found => element.key(found)})
}
