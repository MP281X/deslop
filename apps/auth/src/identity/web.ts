import {Array, Option, String, Struct} from 'effect'

import type {View} from 'effect/ui'

import type {PaneLeaf} from '@deslop/components/model'
import {problemScreen} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions, sheet, splitPane} from '@deslop/components/web/split'

import type {AuthScreen} from '#app'
import {AuthRoute} from '#reads'

import {accessProblem} from './screen.ts'

import {detail, home} from '#home/web.ts'
import type {Directory} from '#home/web.ts'
import {AskSheet} from '#people/web.ts'
import {EndingSheet} from '#sessions/web.ts'

type WebLeaf = PaneLeaf<View.Input<never>>

// The shared drawing the screen's problem and the account's notice are made of.
const ui = webComponents<never>()

// Auth's one screen: the viewer's requests over the range, their sessions and the people, beside the one chosen. Someone not in yet sees why, and how to get in.
export function Workspace(h: WebHost, screen: AuthScreen): View.Content<never> {
	if (screen.kind === 'not-found') {
		return problemScreen<WebHost, WebLeaf, View.Content<never>>(h, ui, {
			back: screen.back,
			cause: 'Nothing is at this link.',
			kind: 'missing',
			title: 'Not Found'
		})
	}
	if (screen.kind === 'access') {
		const signOut = Array.findFirst(screen.toolbar.actions, action => action.id === 'sign-out')
		return problemScreen<WebHost, WebLeaf, View.Content<never>>(h, ui, {
			...accessProblem(screen),
			signOut: Option.getOrUndefined(
				Option.map(signOut, action => ({
					pending: action.disabled,
					press: (el, event) => screen.toolbar.choose(el, event, () => Option.some(action.id))
				}))
			)
		})
	}
	const directory = {board: screen.home.board, people: screen.people} satisfies Directory
	return h.div.children(
		splitPane(h, {
			app: 'auth',
			back: Option.map(screen.directory.selected, id => ({
				href: AuthRoute.Home.href({search: {}}),
				...(String.startsWith(id, 'person:')
					? {label: 'People', symbol: 'list.bullet' as const}
					: {label: 'Sessions', symbol: 'rectangle.on.rectangle' as const}),
				press: screen.directory.back
			})),
			beside: true,
			detail: detail(h, screen, directory),
			detailKey: screen.directory.selected,
			list: {
				content: () => home(h, screen, directory),
				controls: [headerActions(h, screen.toolbar)],
				read: screen.home.read,
				title: 'Auth'
			},
			notice: Option.getOrUndefined(screen.home.stale),
			retry: screen.retry
		}),
		sheet(
			h,
			Option.getOrElse(screen.kind === 'directory' ? AskSheet(h, screen) : Option.none(), () => EndingSheet(h, screen))
		),
		...Option.toArray(
			accountNotice(
				h,
				Option.orElse(screen.accountSignOut.problem, () => Option.map(screen.problem, Struct.get('text')))
			)
		)
	)
}
