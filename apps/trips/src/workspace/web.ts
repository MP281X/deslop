import {Function, Option, String, pipe} from 'effect'

import {ACTION_FAILED, confirmTitle, failureAlert, DELETE} from '@deslop/components/components'
import {NOT_FOUND, listTitle} from '@deslop/components/format'
import {LOADING, READY} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {Button, SearchInput} from '@deslop/components/web/controls'
import {Empty, Dialog as Modal} from '@deslop/components/web/feedback'
import type {DialogOptions} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {SEARCH_OR_JUMP, Screen, Shell} from '@deslop/components/web/shell'

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {TRIPS_SYMBOL, TRIPS_WORDS} from '#home/screen.ts'
import {directory, tripPage} from '#home/web.ts'
import {TripsRoute, home} from '#itinerary/contract.ts'
import {deleteImpact} from '#pass/screen.ts'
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
		// The delete asks over the page; what failed shows as the iPhone's alert does, the failed write's toast.
		const asked = pipe(
			screen.dialog,
			Option.filter(Dialog.isAnyOf(['Delete'])),
			Option.match({
				onNone: () =>
					({
						actions: [],
						body: [],
						dismiss: screen.dismiss,
						label: 'Trips',
						open: false,
						pending: false
					}) satisfies DialogOptions<never>,
				onSome: dialog => ({
					// The leg leaves as Delete is pressed, so the dialog closes at once and never waits.
					actions: [
						screen.dismiss(Button(h), 'click').children('Cancel'),
						screen.confirm(Button(h, {variant: 'danger'}), 'click', dialog.id).children(DELETE.label)
					],
					body: [],
					dismiss: screen.dismiss,
					label: confirmTitle(DELETE.label, dialog.name),
					open: true,
					pending: false,
					text: deleteImpact(dialog.name)
				})
			})
		)
		const failed = pipe(
			screen.dialog,
			Option.filter(Dialog.isAnyOf(['Failure'])),
			Option.match({
				onNone: () =>
					Option.map(screen.error, cause => failureAlert({cause, dismiss: screen.reload, title: ACTION_FAILED})),
				onSome: dialog => Option.some(failureAlert({cause: dialog.text, dismiss: screen.dismiss, title: dialog.title}))
			})
		)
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
				bar: true,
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
					.value(screen.query),
				sections: []
			}),
			Modal(h, asked),
			openedTicket(h, screen),
			...Option.toArray(
				Option.match(failed, {
					onNone: () => accountNotice(h, screen.accountSignOut),
					onSome: alert => Option.some(failureToast(h, alert))
				})
			)
		)
	})
}
