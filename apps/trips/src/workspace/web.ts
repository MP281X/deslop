import {Array, Function, Number, Option, pipe} from 'effect'

import {ACTION_FAILED, failureAlert} from '@deslop/components/components'
import {countFormat} from '@deslop/components/format'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {Button} from '@deslop/components/web/controls'
import {Dialog as Modal} from '@deslop/components/web/feedback'
import type {DialogOptions} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Screen, Shell, navSections} from '@deslop/components/web/shell'

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {SECTIONS} from '#home/screen.ts'
import {directory} from '#home/web.ts'
import {TripsRoute, home} from '#itinerary/contract.ts'
import {detail} from '#pass/web.ts'

// Trips' one screen: the trips beside the open day, its timeline and ticket together. Bookings arrive by sharing them, so there is no Add.
export function TripsPage(h: WebHost, screen: TripsScreen) {
	const ui = webComponents<never>()
	return Option.match(shellProblem(h, ui, screen), {
		onNone: () => {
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
							screen.confirm(Button(h, {variant: 'danger'}), 'click', dialog.id).children('Delete')
						],
						body: [],
						dismiss: screen.dismiss,
						label: `Delete ${dialog.name}?`,
						open: true,
						pending: false
					})
				})
			)
			const failed = pipe(
				screen.dialog,
				Option.filter(Dialog.isAnyOf(['Failure'])),
				Option.match({
					onNone: () =>
						Option.map(screen.error, cause => failureAlert({cause, dismiss: screen.reload, title: ACTION_FAILED})),
					onSome: dialog =>
						Option.some(failureAlert({cause: dialog.text, dismiss: screen.dismiss, title: dialog.title}))
				})
			)
			return Screen(h).children(
				Shell(h, {
					account: {...screen.accountSignOut, signIn: screen.authenticate},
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
						read: screen.listRead,
						title: screen.pastOpen ? 'Past' : 'Upcoming'
					},
					name: 'Trips',
					notice: screen.notice,
					retry: screen.reload,
					sections: navSections(SECTIONS, {
						current: screen.pastOpen ? 'past' : 'upcoming',
						href: () => TripsRoute.print(home),
						line: tab => ({
							figure: Option.map(screen.itinerary, flights =>
								countFormat.format(
									Number.sumAll(Array.map(tab === 'past' ? flights.past : flights.upcoming, day => day.legs.length))
								)
							),
							summary: Option.none()
						}),
						press: tab => (el, event) => screen.tripsTab(el, event, () => Option.some(tab))
					})
				}),
				Modal(h, asked),
				...Option.toArray(
					Option.match(failed, {
						onNone: () => accountNotice(h, screen.accountSignOut),
						onSome: alert => Option.some(failureToast(h, alert))
					})
				)
			)
		},
		onSome: Function.identity
	})
}
