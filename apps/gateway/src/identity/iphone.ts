import {Function, Option, Struct} from 'effect'

import type {View} from 'effect/ui'

import {failureAlert} from '@deslop/components/components'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {frame} from '@deslop/components/native/theme'
import type {Theme} from '@deslop/components/native/theme'
import {READY} from '@deslop/components/panes'
import {problemScreen} from '@deslop/components/shell'

import type {GatewayScreen} from '#app'

import {MISSING_PAGE, accessProblem} from './screen.ts'

import {replaceSheet} from '#ai-proxy/iphone.ts'
import {page, sectionTabs} from '#home/iphone.ts'

export function Workspace(h: PhoneHost, screen: GatewayScreen, theme: Theme): View.Content<never> {
	const ui = nativeComponents<never>(theme.scheme)
	if (screen.kind === 'not-found') {
		return problemScreen(h, ui, {back: screen.back, ...MISSING_PAGE, kind: 'missing'})
	}
	if (screen.kind === 'access') {
		return problemScreen(h, ui, {
			...accessProblem(screen),
			signOut: screen.canSignOut
				? {pending: screen.accountSignOut.pending, press: screen.accountSignOut.press}
				: undefined
		})
	}
	return h.view.style(frame(theme.scheme)).children(
		// One page at a time under the tab bar, folded or open: its rows act in place, so nothing opens beside them.
		splitPane<never>(h, system, {
			detail: {content: Function.constUndefined, read: READY, title: ''},
			list: page(screen, theme),
			presentation:
				overlay(h, system, {
					sheet: Option.match(screen.keys.replacing, {
						onNone: () =>
							Option.getOrUndefined(
								Option.map(screen.failure, found =>
									failureAlert({cause: found.cause, dismiss: screen.failureDismiss, title: found.title})
								)
							),
						onSome: provider => replaceSheet(h, screen, theme, provider)
					})
				}) ??
				accountAlert<never>(system, {
					acknowledge: screen.accountSignOut.acknowledge,
					problem: Option.orElse(screen.accountSignOut.problem, () => Option.map(screen.problem, Struct.get('text')))
				}),
			retry: screen.retry,
			single: true,
			tabs: sectionTabs(screen),
			writes: screen.writes
		})
	)
}
