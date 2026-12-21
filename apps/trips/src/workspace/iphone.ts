import {Array, Function, Option, pipe} from 'effect'

import {ACTION_FAILED, failureAlert} from '@deslop/components/components'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {sectionsOf, splitPane} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {sectionOf} from '@deslop/components/sections'
import {shellProblem} from '@deslop/components/shell'
import {APP_TINTS} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {shareStatus} from '#capture/iphone.ts'
import {home} from '#home/iphone.ts'
import {SECTIONS, TRIPS_WORDS, listTitleOf} from '#home/screen.ts'
import {detail} from '#pass/iphone.ts'

// Trips' one screen: the next train and every trip, shared bookings that need a look above them, the day a train opens beside them, and over them a failure when one asks to be read.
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
							// The delete asks from the leg's own row, then waits there until it goes.
							Delete: Function.constUndefined,
							Failure: dialog => failureAlert({cause: dialog.text, dismiss: screen.dismiss, title: dialog.title})
						})
				})
				return host.view.style(frame(theme)).children(
					splitPane<never>(host, system, {
						accent: APP_TINTS.trips[theme.scheme],
						account: screen.accountSignOut,
						detail: detail(screen, theme),
						list: {
							accessory: shareStatus(screen),
							content: layout =>
								pipe(
									screen.itinerary,
									// A shared booking that needs a look keeps the list, even before any trip.
									Option.filter(flights => flights.count > 0 || Array.isReadonlyArrayNonEmpty(screen.shares.answered)),
									Option.match({
										onNone: () =>
											unavailable<never>(system, {
												...TRIPS_WORDS.noTrips,
												symbol: sectionOf(SECTIONS, screen.section).symbol
											}),
										onSome: flights => home(screen, theme, flights, layout)
									})
								),
							notice: screen.notice,
							place: screen.listPlace,
							// Its first read waits in the inset groups its rows land in.
							placeholder: {grouped: true},
							read: screen.listRead,
							subtitle: screen.headLine,
							subtitled: true,
							title: listTitleOf(screen.section, screen.query)
						},
						// Wide enough for the departure board beside the open day.
						listWidth: 360,
						presentation: overlay(host, system, {sheet}) ?? accountAlert<never>(system, screen.accountSignOut),
						retry: screen.reload,
						sections: sectionsOf(SECTIONS, {
							choose: screen.tripsTab,
							line: screen.sectionLine,
							selected: screen.section
						}),
						// The list fills the window only with no train to open, so a day never stands blank beside it.
						single: Option.isNone(screen.board),
						writes: screen.writes
					})
				)
			},
			onSome: Function.identity
		})
	})
}
