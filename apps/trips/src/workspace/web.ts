import {Function, Option, String, pipe} from 'effect'

import {ACTION_FAILED, failureAlert} from '@deslop/components/components'
import {NOT_FOUND, listTitle} from '@deslop/components/format'
import {LOADING, READY} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {SearchInput} from '@deslop/components/web/controls'
import {Empty, UndoToast} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {SEARCH_OR_JUMP, Screen, Shell} from '@deslop/components/web/shell'

import type {TripsScreen} from '#app'

import {TRIPS_SYMBOL, TRIPS_WORDS} from '#home/screen.ts'
import {directory, tripPage} from '#home/web.ts'
import {TripsRoute, home} from '#itinerary/contract.ts'
import {openedTicket} from '#tickets/web.ts'

function detailPane(h: WebHost, screen: TripsScreen) {
	return {
		content: () =>
			Option.match(screen.trip, {
				onNone: () =>
					screen.missing
						? Empty(h, {cause: 'This trip is no longer in Trips.', symbol: STATE_SYMBOLS.missing, title: NOT_FOUND})
						: undefined,
				onSome: trip => tripPage(h, trip, screen)
			}),
		read: screen.loading ? LOADING : READY,
		title: Option.match(screen.trip, {onNone: () => NOT_FOUND, onSome: trip => trip.lead.note})
	}
}

// Trips' one screen: every trip, and beside them the one on show with its codes. Bookings arrive by sharing them, so there is no Add.
export function TripsPage(h: WebHost, screen: TripsScreen) {
	const ui = webComponents<never>()
	return Option.getOrElse(shellProblem(h, ui, screen), () => {
		const failed = Option.match(screen.failure, {
			onNone: () =>
				Option.map(screen.error, cause => failureAlert({cause, dismiss: screen.reload, title: ACTION_FAILED})),
			onSome: failure => Option.some(failureAlert({cause: failure.text, dismiss: screen.dismiss, title: failure.title}))
		})
		return Screen(h).children(
			Shell(h, {
				account: {...screen.accountSignOut, signIn: screen.authenticate},
				app: 'trips',
				back: Option.map(screen.selection.id, () => ({
					href: TripsRoute.print(home),
					label: listTitle('Trips', screen.query),
					press: screen.showList,
					symbol: TRIPS_SYMBOL
				})),
				// The trip beside the list, from the first frame while the board loads, so the list never snaps narrower when it lands.
				beside: Option.isSome(screen.trip) || screen.loading || screen.missing,
				detail: detailPane(h, screen),
				detailKey: screen.selection.id,
				list: {
					bones: {},
					content: () =>
						Option.match(screen.itinerary, {
							onNone: Function.constUndefined,
							onSome: flights => directory(h, flights, screen)
						}),
					read: screen.listRead,
					title: listTitle('Trips', screen.query)
				},
				name: 'Trips',
				notice: Option.getOrUndefined(
					Option.orElse(Option.fromUndefinedOr(screen.notice), () =>
						Option.liftPredicate(screen.headLine, String.isNonEmpty)
					)
				),
				retry: screen.reload,
				// The same search the iPhone's bar sends: every train, upcoming and past, by its stations or number.
				search: screen
					.searchInput(SearchInput(h, {label: TRIPS_WORDS.search, placeholder: SEARCH_OR_JUMP}), 'input')
					.attr('name', 'search')
					.value(screen.query)
			}),
			openedTicket(h, screen),
			...Option.toArray(
				pipe(
					// Undo first, since only it runs out; a failure waits its few seconds.
					Option.map(screen.undo, offer => UndoToast(h, offer)),
					Option.orElse(() => Option.map(failed, alert => failureToast(h, alert))),
					Option.orElse(() => accountNotice(h, screen.accountSignOut))
				)
			)
		)
	})
}
