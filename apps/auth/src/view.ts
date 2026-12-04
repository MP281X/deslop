import {Schema} from 'effect'

import type {View} from 'effect/ui'

import type {Components} from '@deslop/components/components'
import type {Absent, PaneLeaf, Press, SheetOptions} from '@deslop/components/model'
import {workspace} from '@deslop/components/shell'

import {App, type AuthScreen} from '#app'

import {withSignOut} from '#identity/screen.ts'
import {accessScreen, notFound} from '#identity/view.ts'
import type {AdmissionItem, Avatar} from '#people/screen.ts'
import {authTitle, detailView, directoryOptions} from '#people/view.ts'
import type {Ending, SessionLabel} from '#sessions/screen.ts'

export type LineRole = typeof LineRole.Type
const LineRole = Schema.Literals(['alert', 'status'])

export type Kind<K extends AuthScreen['kind']> = Extract<AuthScreen, {kind: K}>

// The pieces the hosts draw differently: a person's round picture, the lines of a status screen and the sign-in button.
export type AuthUi<H, C, S> = Components<H, C, S> & {
	device: (
		host: H,
		id: string,
		session: SessionLabel,
		current: boolean,
		draw: () => PaneLeaf<C>,
		compact: boolean
	) => PaneLeaf<C>
	requestAction: (host: H, action: AdmissionItem, press: Press) => PaneLeaf<C>
	avatar: (host: H, avatar: Avatar, size: number, waiting?: boolean) => PaneLeaf<C>
	hideColdPerson?: boolean
	line: (host: H, text: string, role: LineRole) => PaneLeaf<C>
	// The web's list header shows the app's pixel-art mark; the iPhone has none.
	mark: string | Absent
	sessionsHeading?: (host: H) => PaneLeaf<C>
	signIn: (host: H, options: {label: string; press: Press}) => PaneLeaf<C>
}

// The sheet that asks before a browser session ends, above the list that keeps its place.
function endSessionSheet<H, C, S>(host: H, ui: AuthUi<H, C, S>, ending: Ending, cancel: Press, end: Press) {
	return {
		actions: [
			ui.button(host, {label: 'Cancel', press: cancel}),
			ui.button(host, {destructive: true, label: 'End session', press: end})
		],
		body: ui.paragraph(host, ending.description),
		dismiss: cancel,
		label: 'End session?',
		open: true
	} satisfies SheetOptions<C>
}

export function Workspace<H, C, S>(host: H, screen: AuthScreen, ui: AuthUi<H, C, S>, compact = false) {
	if (screen.kind === 'not-found') return notFound(host, screen, ui)
	if (screen.kind === 'access') return accessScreen(host, screen, ui)
	const ending = screen.ending
	if (screen.kind === 'sessions') {
		// A member's whole screen: their own browser sessions.
		return ui.listDetail(host, {
			list: {
				...authTitle(host, ui),
				rows: () => detailView(host, ui, screen.detail, screen.reload, {compact, inset: 22}),
				state: {state: 'ready'},
				toolbar: screen.toolbar
			},
			selection: screen.selection,
			...(ending !== undefined && {
				sheet: endSessionSheet(host, ui, ending, screen.endingCancel, (el, event) =>
					screen.endSession(screen.endingCancel(el, event), event, ending.id)
				)
			})
		})
	}
	const options = directoryOptions(host, screen, ui, compact)
	if (ending === undefined) return workspace(host, ui, screen, options)
	const sheet = endSessionSheet(host, ui, ending, screen.endingCancel, (el, event) =>
		screen.endSession(screen.endingCancel(el, event), event, ending.id)
	)
	return workspace(host, ui, screen, {...options, sheet: options.sheet ?? sheet})
}

export function AuthApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	view: (h: View.WithTags<never, unknown, V>, screen: AuthScreen) => View.Content<never, R>,
	options: {readonly retryUnconfirmedSignOut?: boolean} = {}
) {
	return App(elements, (h, screen) => view(h, withSignOut(screen, options.retryUnconfirmedSignOut === true)))
}
