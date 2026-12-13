import {Function, Option, pipe} from 'effect'

import {failureAlert} from '@deslop/components/components'
import {countPart} from '@deslop/components/format'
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

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {bookingSheet, shareStatus} from '#capture/iphone.ts'
import {notCurrent} from '#flights/screen.ts'
import {home} from '#home/iphone.ts'
import type {PhoneLeaf} from '#itinerary/iphone.ts'
import {detail} from '#pass/iphone.ts'

// Trips' one screen: the legs beside the one open, the share queue's status under them, and over them a failure when one asks to be read.
export function nativeWorkspace(host: PhoneHost, screen: TripsScreen) {
	return NativeTheme(host, scheme => {
		const ui = nativeComponents<never>(scheme)
		return Option.match(shellProblem(host, ui, screen), {
			onNone: () => {
				const sheet = Option.match(screen.dialog, {
					// Add's sheet keeps its own failure under its text.
					onNone: () =>
						screen.pasteOpen
							? bookingSheet(host, screen, scheme)
							: Option.getOrUndefined(
									Option.map(screen.error, cause =>
										failureAlert<PhoneLeaf>({cause, dismiss: screen.reload, title: 'Couldn’t Complete the Action'})
									)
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
							bottom: shareStatus(screen, scheme),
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
							// The legs still to come; a saved board, or one kept through an outage, says it is not current instead.
							subtitle:
								notCurrent(screen) ??
								Option.getOrUndefined(
									Option.flatMap(screen.itinerary, flights =>
										Option.liftPredicate(countPart(flights.coming, 'leg', 'legs'), part => part !== '')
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
