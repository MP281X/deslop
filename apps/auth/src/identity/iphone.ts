import {Array, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {failureAlert} from '@deslop/components/components'
import {countPart} from '@deslop/components/format'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import type {Leaf} from '@deslop/components/native/pane'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NATIVE_STYLES} from '@deslop/components/native/theme'
import {problemScreen} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'

import type {AuthScreen} from '#app'

import {accessProblem} from './screen.ts'

import {detail, home} from '#home/iphone.ts'
import type {Directory} from '#home/iphone.ts'

// Auth's one screen: the viewer's requests over the range, their sessions and the people, beside the one chosen. Someone not in yet sees why, and how to get in.
export function Workspace(h: PhoneHost, screen: AuthScreen, scheme: Scheme): View.Content<never> {
	const ui = nativeComponents<never>({hue: hues.auth, scheme})
	if (screen.kind === 'not-found') {
		return problemScreen(h, ui, {
			back: screen.back,
			cause: 'Nothing is at this link.',
			kind: 'missing',
			title: 'Not Found'
		})
	}
	if (screen.kind === 'access') {
		const signOut = Array.findFirst(screen.toolbar.actions, action => action.id === 'sign-out')
		return problemScreen(h, ui, {
			...accessProblem(screen),
			signOut: Option.getOrUndefined(
				Option.map(signOut, action => ({
					pending: action.disabled === true,
					press: (el, event) => screen.toolbar.choose(el, event, () => Option.some(action.id))
				}))
			)
		})
	}
	const directory = {board: screen.home.board, people: screen.people, scheme} satisfies Directory
	const counts = pipe(
		[
			countPart(
				Option.match(directory.board, {onNone: Function.constant(0), onSome: board => board.rows.length}),
				'session',
				'sessions'
			),
			countPart(directory.people.length, 'person', 'people')
		],
		Array.filter(part => part !== ''),
		Array.join(' · '),
		Option.liftPredicate(text => text !== ''),
		Option.getOrUndefined
	)
	return h.view.style(NATIVE_STYLES[scheme].frame).children(
		splitPane<never>(h, system, {
			detail: detail(h, screen, directory),
			list: {
				content: layout => home(h, screen, directory, layout),
				read: screen.home.read,
				// A refresh that failed says so, since the figures and the people waiting may be out of date.
				subtitle: screen.home.saved ? SAVED_VIEW : Option.getOrElse(screen.home.stale, () => counts),
				subtitled: true,
				title: 'Auth',
				toolbar: screen.toolbar
			},
			presentation:
				overlay(h, system, {
					sheet: Option.getOrUndefined(
						Option.map(screen.failure, found =>
							failureAlert<Leaf<never>>({cause: found.cause, dismiss: screen.failureDismiss, title: found.title})
						)
					)
				}) ??
				accountAlert<never>(system, {
					acknowledge: screen.accountSignOut.acknowledge,
					problem: Option.orElse(screen.accountSignOut.problem, () =>
						Option.map(screen.problem, problem => problem.text)
					)
				}),
			retry: screen.retry,
			writes: screen.writes
		})
	)
}
