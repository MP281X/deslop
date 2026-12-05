import {Array, Boolean, Function, Option, String, pipe} from 'effect'

import type {Html} from 'effect/ui/html'

import {RosterIcon, RosterRow, RosterSheet, RosterText} from '@deslop/components/web/roster'
import {LogoTile} from '@deslop/components/web/tile'

import {sessionDescription} from './screen.ts'
import type {SessionLabel} from './screen.ts'
import {browserMarks} from './shared.ts'

import type {ListedScreen} from '#identity/screen.ts'
import type {AuthRow} from '#people/screen.ts'

const QUIET = 'var(--design-secondary)'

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

export function SessionRow<M>(h: Html.H<M>, screen: ListedScreen, row: AuthRow, session: SessionLabel) {
	const current = row.current === true
	const description = sessionDescription(session, current)
	return RosterRow(h, {
		actions: Boolean.match(current, {
			onFalse: () =>
				screen.endingAsk(
					RosterIcon(h, {key: 'end', label: `End session: ${description}`, symbol: 'xmark'}),
					'click',
					row.item.id,
					description
				),
			onTrue: Function.constUndefined
		}),
		aside: pipe([current && 'This browser', session.activity], Array.filter(String.isString), Array.join(' · ')),
		key: row.item.id,
		line: pipe(
			[session.browser, session.device !== 'Browser' && session.device],
			Array.filter(String.isString),
			Array.join(' · ')
		),
		tile: SessionTile(h, session),
		title: session.address
	})
}

// The question before a browser session ends.
export function EndingSheet<M>(h: Html.H<M>, screen: ListedScreen) {
	if (screen.ending === undefined) return undefined
	return RosterSheet(h, {
		actions: [
			screen.endingCancel(RosterText(h, {key: 'cancel', label: 'Cancel'}), 'click'),
			screen.endSession(
				screen.endingCancel(RosterText(h, {destructive: true, key: 'end', label: 'End session'}), 'click'),
				'click',
				screen.ending.id
			)
		],
		body: screen.ending.description,
		dismiss: screen.endingCancel,
		label: 'End session?'
	})
}
