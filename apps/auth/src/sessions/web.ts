import {Boolean, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {destructiveConfirmation} from '@deslop/components/components'
import type {Components} from '@deslop/components/components'
import type {PaneLeaf} from '@deslop/components/model'
import {hues} from '@deslop/components/styles'
import {webComponents} from '@deslop/components/web/components'
import {LogoTile} from '@deslop/components/web/tile'

import {sessionDescription} from './screen.ts'
import type {SessionLabel} from './screen.ts'
import {browserMarks} from './shared.ts'

import type {ListedScreen} from '#identity/screen.ts'
import type {AuthRow} from '#people/screen.ts'

const QUIET = 'var(--design-secondary)'

export type WebHost = Html.H<never>
export type WebLeaf = PaneLeaf<View.Input<never>>
export type WebUi = Components<WebHost, WebLeaf, View.Content<never>>

// Auth's web drawing, on the shared rows, sections and messages.
export const ui: WebUi = webComponents<never>({hue: hues.auth})

// A session's logo: the browser's own where it has one, else the kind of device it runs on.
export function SessionTile<M>(h: Html.H<M>, session: {browser: string; device: string}, tint = QUIET) {
	return LogoTile(h, {
		...pipe(
			session.browser,
			Option.liftPredicate(name => name === 'Chrome' || name === 'Safari'),
			Option.match({
				onNone: () => ({
					symbol: Boolean.match(
						session.device === 'iPhone' || session.device === 'iPad' || session.device === 'Android',
						{onFalse: Function.constant('desktopcomputer'), onTrue: Function.constant('iphone')}
					)
				}),
				onSome: name => ({source: browserMarks[name]})
			})
		),
		tint
	})
}

// A session leads with its browser and device; ending it is its menu's, and the one under way shows progress until it is gone.
export function SessionRow(h: WebHost, screen: ListedScreen, row: AuthRow, session: SessionLabel) {
	const current = row.current === true
	return ui.row(h, {
		actions: Boolean.match(current || row.pending === true, {
			onFalse: () => ({
				choose: screen.chooseSession,
				items: [{destructive: true, id: `end:${row.item.id}`, label: 'End session', symbol: 'xmark'}],
				label: sessionDescription(session, current)
			}),
			onTrue: Function.constUndefined
		}),
		active: false,
		cover: SessionTile(h, session),
		item: row.item,
		...(row.pending === true && {trailing: h.progress.attr('aria-label', 'Ending session')})
	})
}

// The question before a browser session ends; it stays mounted while closed, so it fades out.
export function EndingSheet(h: WebHost, screen: ListedScreen) {
	return destructiveConfirmation<WebHost, WebLeaf>(h, ui, {
		action: 'End session',
		confirm: Option.match(Option.fromUndefinedOr(screen.ending), {
			onNone: () => screen.endingCancel,
			onSome: asked => (el, event) => screen.endSession(el, event, asked.id)
		}),
		dismiss: screen.endingCancel,
		label: 'End session?',
		open: screen.ending !== undefined,
		pending: false,
		pendingLabel: 'Ending…',
		...(screen.ending !== undefined && {message: screen.ending.description})
	})
}
