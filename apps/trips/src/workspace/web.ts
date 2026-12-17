import {Function, Option} from 'effect'

import type {Press} from '@deslop/components/model'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {Button, Toolbar} from '@deslop/components/web/controls'
import {Dialog as Modal} from '@deslop/components/web/feedback'
import type {DialogOptions} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Screen, Shell} from '@deslop/components/web/shell'

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {directory, tripFilters} from '#home/web.ts'
import {TripsRoute, home} from '#itinerary/contract.ts'
import {detail} from '#pass/web.ts'

// Trips' one screen: the trips beside the open day, its timeline and ticket together. Bookings arrive by sharing them, so there is no Add.
export function TripsPage(h: WebHost, screen: TripsScreen) {
	const ui = webComponents<never>()
	return Option.match(shellProblem(h, ui, screen), {
		onNone: () => {
			function failure(text: string, dismiss: Press, label = 'Couldn’t complete the action') {
				return {
					actions: dismiss(Button(h), 'click').children('Close'),
					dismiss,
					label,
					open: true,
					pending: false,
					text
				} satisfies DialogOptions<never>
			}
			const asked = Option.match(screen.dialog, {
				onNone: () =>
					Option.match(screen.error, {
						onNone: () => ({
							actions: [],
							body: [],
							dismiss: screen.dismiss,
							label: 'Trips',
							open: false,
							pending: false
						}),
						onSome: text => failure(text, screen.reload)
					}),
				onSome: active =>
					Dialog.match(active, {
						Delete: dialog => ({
							actions: [
								screen.dismiss(Button(h, {disabled: dialog.pending}), 'click').children('Cancel'),
								screen
									.confirm(Button(h, {disabled: dialog.pending, variant: 'danger'}), 'click', dialog.id)
									.children(dialog.pending ? 'Deleting…' : 'Delete')
							],
							body: [],
							dismiss: screen.dismiss,
							label: `Delete ${dialog.name}?`,
							open: true,
							pending: dialog.pending
						}),
						Failure: dialog => failure(dialog.text, screen.dismiss, dialog.title)
					})
			})
			return Screen(h).children(
				Shell(h, {
					app: 'trips',
					back: Option.map(screen.selection.id, () => ({
						href: TripsRoute.print(home),
						label: 'Trips',
						press: screen.showList,
						symbol: 'list.bullet'
					})),
					beside: Option.isSome(screen.board),
					detail: detail(h, screen),
					detailKey: screen.selection.id,
					list: {
						content: () =>
							Option.match(screen.itinerary, {
								onNone: Function.constUndefined,
								onSome: flights => directory(h, flights, screen)
							}),
						controls: Toolbar(h, screen.toolbar),
						filters: Option.getOrUndefined(Option.map(screen.itinerary, flights => tripFilters(h, flights, screen))),
						read: screen.listRead,
						title: 'Trips'
					},
					name: 'Trips',
					notice: screen.notice,
					retry: screen.reload
				}),
				Modal(h, asked),
				...Option.toArray(accountNotice(h, screen.accountSignOut.problem))
			)
		},
		onSome: Function.identity
	})
}
