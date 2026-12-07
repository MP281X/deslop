import {Array, Function, Option, pipe} from 'effect'

import {READY} from '@deslop/components/panes'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {webComponents} from '@deslop/components/web/components'
import {headerActions, sheet, splitPane} from '@deslop/components/web/split'
import type {Sheet} from '@deslop/components/web/split'

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {bookingSheet} from '#capture/web.ts'
import {directory} from '#home/web.ts'
import {TripsRoute} from '#itinerary/contract.ts'
import {timeSheet} from '#itinerary/web.ts'
import type {WebHost} from '#itinerary/web.ts'
import {detail} from '#pass/web.ts'

// Trips' one screen: the legs beside the one open, and over them what is asked of him.
export function TripsPage(h: WebHost, screen: TripsScreen) {
	const ui = webComponents<never>({hue: hues.trips})
	return Option.match(shellProblem(h, ui, screen, Option.none()), {
		onNone: () => {
			// A sign-out the server did not confirm is told once, by the notice, not again as a failure.
			const error = Option.filter(screen.error, text => !Option.contains(screen.accountSignOut.problem, text))
			// Waiting for the board, the board failed with nothing saved to show, or nothing booked yet.
			const empty = Option.exists(screen.itinerary, flights => Array.isReadonlyArrayEmpty(flights.directory))
			const read = Option.match(screen.failure, {
				onNone: () => ({
					...READY,
					loading: screen.loading,
					problem: Option.liftPredicate('No bookings yet', () => empty)
				}),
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
					Option.match(screen.airportQuestion, {
						onNone: () =>
							pipe(
								error,
								Option.filter(() => !screen.pasteOpen),
								Option.match({onNone: () => bookingSheet(h, screen), onSome: text => failureSheet(text, screen.reload)})
							),
						onSome: question => timeSheet(h, screen, question)
					}),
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
											'click'
										)
										.children(dialog.pending ? 'Deleting…' : 'Delete')
								],
								body: [],
								dismiss: screen.dismiss,
								dismissible: false,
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
					list: {
						content: () =>
							Option.match(screen.itinerary, {
								onNone: Function.constUndefined,
								onSome: flights => directory(h, screen, flights)
							}),
						controls: headerActions(h, screen.toolbar),
						read,
						title: 'Trips'
					},
					retry: screen.reload
				}),
				sheet(h, asked),
				...Option.toArray(accountNotice(h, ui, screen.accountSignOut.problem))
			)
		},
		onSome: Function.identity
	})
}
