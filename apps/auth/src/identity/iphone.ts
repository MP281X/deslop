import {String, Array, Function, Option, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import {failureAlert} from '@deslop/components/components'
import {countPart, rangeLabel} from '@deslop/components/format'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {frame} from '@deslop/components/native/theme'
import type {Theme} from '@deslop/components/native/theme'
import {problemScreen} from '@deslop/components/shell'

import type {AuthScreen} from '#app'

import {accessProblem} from './screen.ts'

import {detail, home} from '#home/iphone.ts'
import type {Directory} from '#home/iphone.ts'

// Auth's one screen: the viewer's requests over the range, their sessions and the people, beside the one chosen. Someone not in yet sees why, and how to get in.
export function Workspace(h: PhoneHost, screen: AuthScreen, theme: Theme): View.Content<never> {
	const ui = nativeComponents<never>(theme.scheme)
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
					pending: action.disabled,
					press: (el, event) => screen.toolbar.choose(el, event, () => Option.some(action.id))
				}))
			)
		})
	}
	const directory = {people: screen.people, sessions: screen.home.sessions, theme} satisfies Directory
	const counts = pipe(
		[
			`Last ${rangeLabel(screen.home.range)}`,
			countPart(
				Option.match(directory.sessions, {onNone: Function.constant(0), onSome: sessions => sessions.length}),
				'session',
				'sessions'
			),
			countPart(directory.people.length, 'person', 'people')
		],
		Array.filter(part => !String.isEmpty(part)),
		Array.join(' · '),
		Option.liftPredicate(text => !String.isEmpty(text)),
		Option.getOrUndefined
	)
	return h.view.style(frame(theme.scheme)).children(
		splitPane<never>(h, system, {
			detail: detail(screen, directory),
			list: {
				content: layout => home(screen, directory, layout),
				read: screen.home.read,
				// The range and what is listed; a refresh that failed says so instead, since the counts and the people waiting may be out of date.
				subtitle: Option.getOrElse(screen.home.stale, () => counts),
				subtitled: true,
				title: 'Auth',
				toolbar: screen.toolbar
			},
			presentation:
				overlay(h, system, {
					sheet: screen.idleFailed
						? failureAlert({cause: 'Try again.', dismiss: screen.failureDismiss, title: 'Couldn’t End Idle Sessions'})
						: Option.getOrUndefined(
								Option.map(screen.failure, found =>
									failureAlert({cause: found.cause, dismiss: screen.failureDismiss, title: found.title})
								)
							)
				}) ??
				accountAlert<never>(system, {
					acknowledge: screen.accountSignOut.acknowledge,
					problem: Option.orElse(screen.accountSignOut.problem, () => Option.map(screen.problem, Struct.get('text')))
				}),
			retry: screen.retry,
			writes: screen.writes
		})
	)
}
