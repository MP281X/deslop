import {Array, Function, Option, pipe} from 'effect'

import {failureAlert} from '@deslop/components/components'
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

import {shareStatus} from '#capture/iphone.ts'
import {home} from '#home/iphone.ts'
import {TRIPS_WORDS} from '#home/screen.ts'
import {detail} from '#pass/iphone.ts'

// Trips' one screen: the legs beside the one open, shared bookings that need a look above them, and over them a failure when one asks to be read.
export function nativeWorkspace(host: PhoneHost, screen: TripsScreen) {
	return NativeTheme(host, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.match(shellProblem(host, ui, screen), {
			onNone: () => {
				const sheet = Option.match(screen.dialog, {
					onNone: () =>
						Option.getOrUndefined(
							Option.map(screen.error, cause =>
								failureAlert({cause, dismiss: screen.reload, title: 'Couldn’t complete the action'})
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
							accessory: shareStatus(screen),
							content: layout =>
								pipe(
									screen.itinerary,
									// A shared booking that needs a look keeps the list, even before any trip.
									Option.filter(flights => flights.count > 0 || Array.isReadonlyArrayNonEmpty(screen.shares.answered)),
									Option.match({
										onNone: () => unavailable<never>(system, {...TRIPS_WORDS.noTrips, symbol: 'suitcase'}),
										onSome: flights => home(screen, theme, flights, layout)
									})
								),
							notice: screen.notice,
							place: screen.listPlace,
							read: screen.listRead,
							title: 'Trips',
							toolbar: screen.toolbar
						},
						presentation: overlay(host, system, {sheet}) ?? accountAlert<never>(system, screen.accountSignOut),
						retry: screen.reload,
						search: {input: screen.searchInput, prompt: 'Route, city or service', query: screen.query},
						tabs: {
							choose: screen.tripsTab,
							items: [
								{id: 'upcoming', label: 'Upcoming', symbol: 'calendar'},
								{id: 'past', label: 'Past', symbol: 'clock.arrow.circlepath'}
							],
							selected: screen.pastOpen ? 'past' : 'upcoming'
						},
						writes: screen.writes
					})
				)
			},
			onSome: Function.identity
		})
	})
}
