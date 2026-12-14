import {String, Function, Option, pipe} from 'effect'

import {failureAlert} from '@deslop/components/components'
import {countPart} from '@deslop/components/format'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {splitPane} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {shellProblem} from '@deslop/components/shell'

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {bookingSheet, shareStatus} from '#capture/iphone.ts'
import {notCurrent} from '#flights/screen.ts'
import {home} from '#home/iphone.ts'
import {detail} from '#pass/iphone.ts'

// Trips' one screen: the legs beside the one open, the share queue's status under them, and over them a failure when one asks to be read.
export function nativeWorkspace(host: PhoneHost, screen: TripsScreen) {
	return NativeTheme(host, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.match(shellProblem(host, ui, screen), {
			onNone: () => {
				const sheet = Option.match(screen.dialog, {
					// Add's sheet keeps its own failure under its text.
					onNone: () =>
						screen.pasteOpen
							? bookingSheet(host, screen, theme.scheme)
							: Option.getOrUndefined(
									Option.map(screen.error, cause =>
										failureAlert({cause, dismiss: screen.reload, title: 'Couldn’t Complete the Action'})
									)
								),
					onSome: active =>
						Dialog.match(active, {
							// The delete asks from the leg's own row, then waits there until it goes.
							Delete: Function.constUndefined,
							Failure: dialog => failureAlert({cause: dialog.text, dismiss: screen.dismiss, title: dialog.title})
						})
				})
				return host.view.style(frame(theme.scheme)).children(
					splitPane<never>(host, system, {
						detail: detail(screen, theme),
						list: {
							accessory: shareStatus(screen, theme.scheme),
							content: layout =>
								pipe(
									screen.itinerary,
									Option.filter(flights => flights.count > 0),
									Option.match({
										onNone: () =>
											unavailable<never>(system, {
												cause: 'Share a booking email, PDF or Wallet pass to Trips.',
												symbol: 'suitcase',
												title: 'No Trips'
											}),
										onSome: flights => home(screen, theme, flights, layout)
									})
								),
							read: screen.listRead,
							// The legs still to come; a saved board, or one kept through an outage, says it is not current instead.
							subtitle:
								notCurrent(screen) ??
								Option.getOrUndefined(
									Option.flatMap(screen.itinerary, flights =>
										Option.liftPredicate(countPart(flights.coming, 'leg', 'legs'), part => !String.isEmpty(part))
									)
								),
							subtitled: true,
							title: 'Trips',
							toolbar: screen.toolbar
						},
						presentation: overlay(host, system, {sheet}) ?? accountAlert<never>(system, screen.accountSignOut),
						retry: screen.reload,
						writes: screen.writes
					})
				)
			},
			onSome: Function.identity
		})
	})
}
