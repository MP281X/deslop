import {Function, Option, pipe} from 'effect'

import '@deslop/components/web/trips.css'
import {READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions, sheet, splitPane} from '@deslop/components/web/split'
import type {Sheet} from '@deslop/components/web/split'

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {bookingSheet} from '#capture/web.ts'
import {notCurrent} from '#flights/screen.ts'
import {directory} from '#home/web.ts'
import {TripsRoute} from '#itinerary/contract.ts'
import {detail} from '#pass/web.ts'

// No bookings yet: the line, and the sheet that takes a file or text, since a phone has no visible place to paste or drop.
function firstBooking(h: WebHost, screen: TripsScreen) {
	return h.div.class('split-state').children(
		h.p.attr('role', 'status').children('No bookings'),
		screen
			.addBooking(
				h.button
					.class('split-button')
					.attr('type', 'button')
					.disabled(screen.pending || screen.local),
				'click'
			)
			.children('Add booking')
	)
}

// Trips' one screen: the legs beside the one open, and over them what is asked of him.
export function TripsPage(h: WebHost, screen: TripsScreen) {
	const ui = webComponents<never>()
	return Option.match(shellProblem(h, ui, screen), {
		onNone: () => {
			// Waiting for the board, or the board failed with nothing saved to show; nothing booked yet lists the way to add the first.
			const empty = Option.exists(screen.itinerary, flights => flights.count === 0)
			const read = Option.match(screen.failure, {
				onNone: () => ({...READY, loading: screen.loading}),
				onSome: problem => ({loading: false, problem: Option.some(problem), retry: true})
			})
			// What is asked of him over the legs: the delete question, the time to an airport, a failure, else the booking sheet.
			function failureSheet(text: string, dismiss: Sheet<never>['dismiss']) {
				return {
					actions: [],
					body: [h.p.children(text)],
					dismiss,
					dismissible: true,
					label: 'Couldn’t complete the action',
					open: true
				} satisfies Sheet<never>
			}
			const asked = Option.match(screen.dialog, {
				onNone: () =>
					pipe(
						screen.error,
						Option.filter(() => !screen.pasteOpen),
						Option.match({onNone: () => bookingSheet(h, screen), onSome: text => failureSheet(text, screen.reload)})
					),
				onSome: active =>
					Dialog.match(active, {
						Delete: dialog =>
							({
								actions: [
									screen
										.dismiss(h.button.class('split-button').attr('type', 'button').disabled(dialog.pending), 'click')
										.children('Cancel'),
									screen
										.confirm(
											h.button
												.class('split-button')
												.attrs({'data-danger': '', type: 'button'})
												.disabled(dialog.pending),
											'click',
											dialog.id
										)
										.children(dialog.pending ? 'Deleting…' : 'Delete')
								],
								body: [],
								dismiss: screen.dismiss,
								dismissible: !dialog.pending,
								label: `Delete ${dialog.name}?`,
								open: true
							}) satisfies Sheet<never>,
						Failure: dialog => failureSheet(dialog.text, screen.dismiss)
					})
			})

			return h.div.children(
				splitPane(h, {
					back: Option.map(screen.selection.id, () => ({
						href: TripsRoute.print(TripsRoute.Home({search: {pane: Option.some('list' as const)}})),
						press: screen.selection.back
					})),
					detail: detail(h, screen),
					detailKey: screen.selection.id,
					list: {
						content: () =>
							Option.match(screen.itinerary, {
								onNone: Function.constUndefined,
								onSome: flights => (empty ? firstBooking(h, screen) : directory(h, flights, {screen}))
							}),
						controls: headerActions(h, screen.toolbar),
						read,
						title: 'Trips'
					},
					notice: notCurrent(screen),
					retry: screen.reload,
					workspace: 'trips'
				}),
				sheet(h, asked),
				...Option.toArray(accountNotice(h, screen.accountSignOut.problem))
			)
		},
		onSome: Function.identity
	})
}
