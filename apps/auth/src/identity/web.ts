import {Array, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import type {PaneLeaf} from '@deslop/components/model'
import {accountNotice, problemScreen} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {webComponents} from '@deslop/components/web/components'
import {headerActions, rangeControl, sheet, splitPane} from '@deslop/components/web/split'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {AuthScreen} from '#app'

import {accessProblem} from './screen.ts'

import {detail, home, listHref, readOf} from '#home/web.ts'
import type {Directory} from '#home/web.ts'
import {DenySheet} from '#people/web.ts'
import {EndingSheet} from '#sessions/web.ts'
import type {WebHost} from '#sessions/web.ts'

type WebLeaf = PaneLeaf<View.Input<never>>

// The shared drawing the screen's problem and the account's notice are made of.
const ui = webComponents<never>({hue: hues.auth})

// Auth's one screen: the viewer's requests over the range, their sessions and the people, beside the one chosen. Someone not in yet sees why, and how to get in.
export function Workspace(h: WebHost, screen: AuthScreen): View.Content<never> {
	if (screen.kind === 'not-found') {
		return problemScreen<WebHost, WebLeaf, View.Content<never>>(h, ui, {back: screen.back, text: 'Page not found'})
	}
	if (screen.kind === 'access') {
		const signOut = Array.findFirst(screen.toolbar.actions, action => action.id === 'sign-out')
		return problemScreen<WebHost, WebLeaf, View.Content<never>>(h, ui, {
			...accessProblem(screen),
			signOut: Option.getOrUndefined(
				Option.map(signOut, action => ({
					pending: action.disabled === true,
					press: (el, event) => screen.toolbar.choose(el, event, () => Option.some(action.id))
				}))
			)
		})
	}
	const directory = {
		board: screen.home.board,
		people:
			screen.kind === 'directory'
				? pipe(
						screen.groups,
						Array.flatMap(group => group.entries),
						Array.flatMap(entry =>
							entry.kind === 'row' && Option.getOrUndefined(screen.id) !== entry.row.item.id ? [entry.row] : []
						)
					)
				: []
	} satisfies Directory
	return h.div.children(
		splitPane(h, {
			back: Option.map(screen.directory.selected, () => ({href: listHref(screen), press: screen.directory.back})),
			detail: detail(h, screen, directory),
			list: {
				content: () => home(h, screen, directory),
				controls: [
					rangeControl(h, {choose: screen.toolbar.choose, ranges: TimeFrame.literals, selected: screen.home.range}),
					headerActions(h, screen.toolbar)
				],
				read: readOf(screen),
				title: 'Auth'
			},
			retry: screen.retry
		}),
		sheet(
			h,
			Option.getOrElse(screen.kind === 'directory' ? DenySheet(h, screen) : Option.none(), () => EndingSheet(h, screen))
		),
		...Option.toArray(
			accountNotice(
				h,
				ui,
				Option.orElse(screen.accountSignOut.problem, () => Option.map(screen.problem, problem => problem.text))
			)
		)
	)
}
