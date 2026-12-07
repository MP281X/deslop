import {Function, Option, pipe} from 'effect'

import type {Html} from 'effect/ui/html'

import type {Press, ToolbarMenuItemOptions} from '@deslop/components/model'
import {row, section} from '@deslop/components/web/split'
import type {Sheet} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import {browserMarks} from './shared.ts'

import type {BoardRow} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

const QUIET = 'var(--design-secondary)'

export type WebHost = Html.H<never>

// A session's logo on the neutral tile: the browser's own where it has one, else the kind of device it runs on; this browser is in the app's colour.
export function SessionTile(h: WebHost, session: BoardRow) {
	return LogoTile(h, {
		tint: session.current ? 'var(--design-accent-auth)' : QUIET,
		...pipe(
			session.browser,
			Option.liftPredicate(name => name === 'Chrome' || name === 'Safari'),
			Option.match({
				onNone: () => ({
					symbol:
						session.device === 'iPhone' || session.device === 'iPad' || session.device === 'Android'
							? 'iphone'
							: 'desktopcomputer'
				}),
				onSome: name => ({source: browserMarks[name]})
			})
		)
	})
}

// A session leads with its browser and the device it runs on.
export function sessionName(session: BoardRow) {
	if (session.device === 'Browser') return session.browser
	return `${session.browser} · ${session.device}`
}

// The one way to end another browser session: the detail's menu asks, the confirmation answers.
export function endAction(session: BoardRow) {
	return {
		destructive: true,
		id: `end:${session.id}`,
		label: 'End session',
		symbol: 'xmark'
	} satisfies ToolbarMenuItemOptions
}

// A session's page under its chart: where it is from and when it last did anything.
export function sessionDetail(h: WebHost, session: BoardRow) {
	return section(h, 'session', '', [
		row(h, {id: 'address', name: 'Address', value: session.address}),
		row(h, {id: 'active', name: 'Last active', value: Option.getOrElse(session.seen, Function.constant('—'))})
	])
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
