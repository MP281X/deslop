import {Option} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Button} from './controls.ts'
import {Empty, Notice, Toast} from './feedback.ts'
import {RestoreSheetFocus} from './focus.ts'
import {Page} from './shell.ts'
import {ReadStatus} from './status.ts'

import type {Components, MessageKind} from '#src/shared/components.ts'
import type {PaneLeaf, SymbolName} from '#src/shared/model.ts'

// Each whole-screen message's symbol.
const MESSAGE_SYMBOLS = {
	busy: 'clock',
	failure: 'exclamationmark.triangle',
	missing: 'doc.text',
	refused: 'lock',
	'sign-in': 'person.crop.circle',
	waiting: 'clock'
} satisfies Record<MessageKind, SymbolName>

// The drawing for one app on the web.
export function webComponents<M>(): Components<Html.H<M>, PaneLeaf<View.Input<M>>, View.Content<M>> {
	return {
		button: (h, options) =>
			options
				.press(
					Button(h, {disabled: options.disabled, variant: options.destructive === true ? 'danger' : undefined}),
					'click'
				)
				.children(options.label),
		layout: (h, options) =>
			Page(h, {content: options.content, status: ReadStatus(h, {}), title: document.title}).onMount(
				RestoreSheetFocus({})
			),
		// A message with nothing to press is one the screen waits on, such as a sign-in; failed and empty states sit centred in their column.
		message: (h, options, actions) =>
			Empty(h, {
				actions,
				busy: options.kind === 'busy',
				cause: options.cause,
				symbol: MESSAGE_SYMBOLS[options.kind],
				title: options.title,
				tone: options.kind === 'failure' || options.kind === 'refused' ? 'error' : undefined
			}),
		notice: (h, text) => Notice(h, {text, tone: 'error'})
	}
}

// A sign-out the server did not confirm can leave an admitted account usable; the web keeps the warning over the content as a toast, where the iPhone shows `accountAlert`.
export function accountNotice<M>(h: Html.H<M>, notice: Option.Option<string>) {
	return Option.map(notice, text => Toast(h, {text, tone: 'error'}))
}
