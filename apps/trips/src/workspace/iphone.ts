import {Function, Option} from 'effect'

import {ACTION_FAILED, failureAlert} from '@deslop/components/components'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {shellProblem} from '@deslop/components/shell'

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {homeView} from '#home/iphone.ts'

// Trips' one screen, and over it a failure when one asks to be read.
export function nativeWorkspace(host: PhoneHost, screen: TripsScreen) {
	return NativeTheme(host, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.match(shellProblem(host, ui, screen), {
			onNone: () => {
				const sheet = Option.match(screen.dialog, {
					onNone: () =>
						Option.getOrUndefined(
							Option.map(screen.error, cause => failureAlert({cause, dismiss: screen.reload, title: ACTION_FAILED}))
						),
					onSome: active =>
						Dialog.match(active, {
							// The trip's own view asks this one, from the leg it is about.
							Delete: Function.constUndefined,
							Failure: dialog => failureAlert({cause: dialog.text, dismiss: screen.dismiss, title: dialog.title})
						})
				})
				return host.view.style(frame(theme)).children(
					system
						.Host<never>()
						.key('pane')
						.style({flex: 1})
						.children(
							homeView(screen, theme),
							overlay(host, system, {sheet}) ?? accountAlert<never>(system, screen.accountSignOut)
						)
				)
			},
			onSome: Function.identity
		})
	})
}
