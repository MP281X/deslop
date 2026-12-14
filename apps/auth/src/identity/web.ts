import {Array, Option, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import type {PaneLeaf} from '@deslop/components/model'
import {problemScreen} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions, rangeControl, sheet, splitPane} from '@deslop/components/web/split'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {AuthScreen} from '#app'

import {accessProblem} from './screen.ts'

import {detail, home, listHref} from '#home/web.ts'
import {DenySheet} from '#people/web.ts'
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

	const waiting = Array.countBy(screen.people, Struct.get('waiting'))
	const pages =
		screen.kind === 'directory'
			? [
					{
						count: Option.none<number>(),
						current: !screen.home.peoplePage,
						href: listHref(screen, false),
						label: 'Sessions',
						press: Option.none()
					},
					{
						count: Option.liftPredicate(waiting, count => count > 0),
						current: screen.home.peoplePage,
						href: listHref(screen, true),
						label: 'People',
						press: Option.none()
					}
				]
			: []
	return h.div.children(
		splitPane(h, {
			app: 'auth',
			back: Option.map(screen.directory.selected, () => ({href: listHref(screen), press: screen.directory.back})),
			beside: Option.isSome(screen.shown),
			detail: detail(h, screen),
			detailKey: screen.directory.selected,
			list: {
				content: () => home(h, screen),
				controls: [
					...pipe(
						pages,
						Array.filter(page => !page.current),
						Array.map(page => h.a.class('split-button auth-page').attr('href', page.href).children(page.label))
					),
					!screen.home.peoplePage &&
						rangeControl(h, {choose: screen.toolbar.choose, ranges: TimeFrame.literals, selected: screen.home.range}),
					headerActions(h, screen.toolbar)
				],
				read: screen.home.peoplePage ? screen.home.paneReads.Person : screen.home.paneReads.Session,
				title: 'Auth'
			},
			notice: Option.getOrUndefined(screen.home.stale),
			pages,
			retry: screen.retry
		}),
		sheet(
			h,
			Option.getOrElse(screen.kind === 'directory' ? DenySheet(h, screen) : Option.none(), () => EndingSheet(h, screen))
		).attr('data-confirmation', ''),
		...Option.toArray(
			accountNotice(
				h,
				Option.orElse(screen.accountSignOut.problem, () => Option.map(screen.problem, Struct.get('text')))
			)
		)
	)
}
