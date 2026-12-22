import {Function, Option, pipe} from 'effect'

import {ACTION_FAILED, failureAlert} from '@deslop/components/components'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {shellProblem} from '@deslop/components/shell'

import type {TripsScreen} from '#app'

import {homeView} from '#home/iphone.ts'

// Trips' one screen, and over it a failure when one asks to be read.
export function nativeWorkspace(host: PhoneHost, screen: TripsScreen) {
	return NativeTheme(host, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.match(shellProblem(host, ui, screen), {
			onNone: () => {
				const failed = pipe(
					screen.failure,
					// Undo first, since only it runs out; an alert would cover it.
					Option.filter(() => Option.isNone(screen.undo)),
					Option.match({
						onNone: () =>
							Option.map(screen.error, cause => failureAlert({cause, dismiss: screen.reload, title: ACTION_FAILED})),
						onSome: failure =>
							Option.some(failureAlert({cause: failure.text, dismiss: screen.dismiss, title: failure.title}))
					})
				)
				return host.view.style(frame(theme)).children(
					system
						.Host<never>()
						.key('pane')
						.style({flex: 1})
						.children(
							homeView(screen, theme),
							overlay(host, system, {sheet: Option.getOrUndefined(failed)}) ??
								accountAlert<never>(system, screen.accountSignOut)
						)
				)
			},
			onSome: Function.identity
		})
	})
}
