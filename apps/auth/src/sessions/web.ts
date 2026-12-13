import {Option} from 'effect'

import type {Press, ToolbarMenuItemOptions} from '@deslop/components/model'
import type {WebHost} from '@deslop/components/web/page'
import type {Sheet} from '@deslop/components/web/split'

import {endId} from './screen.ts'
import {deviceSymbol} from './shared.ts'

import type {BoardRow} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

// A session's device as the list draws it: the web has no iPad glyph, so an iPad shows the phone's.
export function deviceGlyph(device: string) {
	const symbol = deviceSymbol(device)
	return symbol === 'ipad' ? ('iphone' as const) : symbol
}

// The detail's way to end another browser session; its row in the list asks the same question. Ending it is destructive, so it reads red.
export function endAction(session: BoardRow) {
	return {
		destructive: true,
		id: endId('page', session.id),
		label: 'End session',
		symbol: 'trash'
	} satisfies ToolbarMenuItemOptions
}

// The question before a browser session ends; it stays drawn while closed, and only its answers close it.
export function EndingSheet(h: WebHost, screen: ListedScreen) {
	const confirm: Press = Option.match(screen.ending, {
		onNone: () => screen.endingCancel,
		onSome: asked => (el, event) => screen.endSession(el, event, asked.id)
	})
	return {
		actions: [
			screen.endingCancel(h.button.class('split-button').attr('type', 'button'), 'click').children('Cancel'),
			confirm(h.button.class('split-button').attrs({'data-danger': '', type: 'button'}), 'click').children(
				'End session'
			)
		],
		body: Option.getOrUndefined(
			Option.map(screen.ending, asked => h.p.class('split-caption').children(asked.description))
		),
		dismiss: screen.endingCancel,
		dismissible: false,
		label: 'End session?',
		open: Option.isSome(screen.ending)
	} satisfies Sheet<never>
}
