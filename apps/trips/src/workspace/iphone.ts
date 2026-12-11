import {Function, Option, pipe} from 'effect'

import {failureAlert} from '@deslop/components/components'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {splitPane} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {NATIVE_STYLES, NativeTheme} from '@deslop/components/native/theme'
import {READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {bookingSheet} from '#capture/iphone.ts'
import {home} from '#home/iphone.ts'
import type {PhoneLeaf} from '#itinerary/iphone.ts'
import {detail} from '#pass/iphone.ts'

// Trips' one screen: the legs beside the one open, and over them what is asked of him: the delete question, the time to an airport, a failure, else the booking sheet.
export function nativeWorkspace(host: PhoneHost, screen: TripsScreen) {
	return NativeTheme(host, scheme => {
		const ui = nativeComponents<never>({hue: hues.trips, scheme})
		return Option.match(shellProblem(host, ui, screen), {
			onNone: () => {
				const sheet = Option.match(screen.dialog, {
					onNone: () =>
						pipe(
							screen.error,
							Option.filter(() => !screen.pasteOpen),
							Option.match({
								onNone: () => bookingSheet(host, ui, system, screen),
								onSome: cause =>
									failureAlert<PhoneLeaf>({cause, dismiss: screen.reload, title: 'Couldn’t Complete the Action'})
							})
						),
					onSome: active =>
						Dialog.match(active, {
							// The delete asks from the leg's own row, then waits there until it goes.
							Delete: Function.constUndefined,
							Failure: dialog =>
								failureAlert<PhoneLeaf>({cause: dialog.text, dismiss: screen.dismiss, title: dialog.title})
						})
				})
				return host.view.style(NATIVE_STYLES[scheme].frame).children(
					splitPane<never>(host, system, {
						detail: detail(screen, scheme),
						list: {
							content: layout =>
								pipe(
									screen.itinerary,
									Option.filter(flights => flights.count > 0),
									Option.match({
										onNone: () =>
											unavailable<never>(system, {
												cause: 'Share a booking email, PDF or Wallet pass to Trips, or copy its text and open Trips.',
												symbol: 'suitcase',
												title: 'No Trips'
											}),
										onSome: flights => home(screen, scheme, flights, layout)
									})
								),
							// Waiting for the board, or the board failed with nothing saved to show.
							read: screen.loading
								? {...READY, loading: true}
								: Option.match(screen.failure, {
										onNone: Function.constant(READY),
										onSome: problem => ({loading: false, problem: Option.some(problem), retry: true})
									}),
							subtitle: Option.getOrUndefined(
								Option.flatMap(screen.itinerary, flights =>
									Option.liftPredicate(
										`${flights.count} ${flights.count === 1 ? 'leg' : 'legs'}`,
										() => flights.count > 0
									)
								)
							),
							subtitled: true,
							title: 'Trips',
							toolbar: screen.toolbar
						},
						retry: screen.reload
					}),
					overlay(host, system, {sheet}),
					accountAlert<never>(system, screen.accountSignOut)
				)
			},
			onSome: Function.identity
		})
	})
}
