import {Function, Option, pipe} from 'effect'

import '@deslop/components/web/trips.css'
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

// Trips' one screen: the legs beside the one open, and over them what is asked of him.
export function TripsPage(h: WebHost, screen: TripsScreen) {
	const ui = webComponents<never>()
	return Option.match(shellProblem(h, ui, screen), {
		onNone: () => {
			// What is asked of him over the legs: the delete question, the time to an airport, a failure, else the booking sheet.
			function failureSheet(text: string, dismiss: Sheet<never>['dismiss']) {
				return {
					actions: [],
					body: [h.p.children(text)],
					dismiss,
					label: 'Couldn’t complete the action',
					open: true,
					pending: false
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
								label: `Delete ${dialog.name}?`,
								open: true,
								pending: dialog.pending
							}) satisfies Sheet<never>,
						Failure: dialog => failureSheet(dialog.text, screen.dismiss)
					})
			})

			return h.div.children(
				splitPane(h, {
					app: 'trips',
					back: Option.map(screen.selection.id, () => ({
						href: TripsRoute.print(TripsRoute.Home({search: {pane: Option.some('list' as const)}})),
						press: screen.selection.back
					})),
					// The next leg, or the latest past one, stands beside the list before any is chosen.
					beside: Option.isSome(screen.board),
					detail: detail(h, screen),
					detailKey: screen.selection.id,
					list: {
						content: () =>
							Option.match(screen.itinerary, {
								onNone: Function.constUndefined,
								onSome: flights => directory(h, flights, screen)
							}),
						controls: headerActions(h, screen.toolbar),
						read: screen.listRead,
						title: 'Trips'
					},
					notice: notCurrent(screen),
					retry: screen.reload
				}),
				sheet(h, asked),
				...Option.toArray(accountNotice(h, screen.accountSignOut.problem))
			)
		},
		onSome: Function.identity
	})
}
