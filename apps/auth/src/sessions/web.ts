import {Option, pipe} from 'effect'

import type {Press, ToolbarMenuItemOptions} from '@deslop/components/model'
import type {WebHost} from '@deslop/components/web/page'
import type {Sheet} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import {endId} from './screen.ts'
import {browserMarks, deviceSymbol} from './shared.ts'

import type {BoardRow} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

const QUIET = 'var(--design-secondary)'

// A session's logo on the neutral tile: its browser mark with the device symbol at its corner, or the device symbol alone when the browser has no mark; this browser is in the app's colour.
export function SessionTile(h: WebHost, session: BoardRow) {
	const device = deviceSymbol(session.device)
	return LogoTile(h, {
		tint: session.current ? 'var(--design-accent-auth)' : QUIET,
		...pipe(
			session.browser,
			Option.liftPredicate(name => name === 'Chrome' || name === 'Safari'),
			Option.match({onNone: () => ({symbol: device}), onSome: name => ({badge: device, source: browserMarks[name]})})
		)
	})
}

// The one way to end another browser session: the detail's menu asks, the confirmation answers. Ending it is destructive, so it reads red.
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
