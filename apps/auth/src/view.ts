import {Schema} from 'effect'

import type {Components} from '@deslop/components/components'
import type {Absent, PaneLeaf, Press} from '@deslop/components/model'

import type {AuthScreen} from '#app'

import {accessScreen, notFound} from '#identity/view.ts'
import type {AdmissionItem, Avatar} from '#people/screen.ts'
import {authTitle, detailView, directory} from '#people/view.ts'
import type {SessionLabel} from '#sessions/screen.ts'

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
	sessionsHeading?: () => PaneLeaf<C>
	signIn: (host: H, options: {label: string; press: Press}) => PaneLeaf<C>
}

export function Workspace<H, C, S>(host: H, screen: AuthScreen, ui: AuthUi<H, C, S>, compact = false) {
	if (screen.kind === 'not-found') return notFound(host, screen, ui)
	if (screen.kind === 'access') return accessScreen(host, screen, ui)
	if (screen.kind === 'sessions') {
		// A member's whole screen: their own browser sessions.
		return ui.listDetail(host, {
			list: {
				...authTitle(host, ui),
				rows: () => detailView(host, ui, screen.detail, screen.reload, {compact, inset: 22}),
				state: {state: 'ready'},
				toolbar: screen.toolbar
			},
			selection: screen.selection
		})
	}
	return directory(host, screen, ui, compact)
}
