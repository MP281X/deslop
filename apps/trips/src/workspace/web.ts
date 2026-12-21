import {Function, Option, pipe} from 'effect'

import {ACTION_FAILED, confirmTitle, failureAlert, DELETE} from '@deslop/components/components'
import {sectionOf} from '@deslop/components/sections'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {Button, SearchInput} from '@deslop/components/web/controls'
import {Dialog as Modal} from '@deslop/components/web/feedback'
import type {DialogOptions} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {SEARCH_OR_JUMP, Screen, Shell, navSections} from '@deslop/components/web/shell'
import {Mark} from '@deslop/components/web/status'

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {SECTIONS, TRIPS_WORDS, listTitleOf} from '#home/screen.ts'
import {directory} from '#home/web.ts'
import {TripsRoute, home} from '#itinerary/contract.ts'
import {deleteImpact} from '#pass/screen.ts'
import {detail} from '#pass/web.ts'

// Trips' one screen: the next train and every trip, and beside them the day a train opens, its timeline and tickets together. Bookings arrive by sharing them, so there is no Add.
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
					label: listTitleOf(screen.section, screen.query),
					press: screen.showList,
					symbol: sectionOf(SECTIONS, screen.section).symbol
				})),
				// The day beside the board, from the first frame while the board loads, so the list never snaps narrower when it lands.
				beside: Option.isSome(screen.board) || screen.loading,
				detail: detail(h, screen),
				detailKey: screen.selection.id,
				list: {
					// Headless rows under their day, led on Upcoming by the next train's card, so the rows land where the bones stood.
					bones: screen.section === 'upcoming' ? {slots: ['hero']} : {},
					content: () =>
						Option.match(screen.itinerary, {
							onNone: Function.constUndefined,
							onSome: flights => directory(h, flights, screen)
						}),
					lead: Mark(h, {symbol: sectionOf(SECTIONS, screen.section).symbol}),
					read: screen.listRead,
					subtitle: screen.headLine,
					subtitled: true,
					title: listTitleOf(screen.section, screen.query)
				},
				name: 'Trips',
				notice: screen.notice,
				retry: screen.reload,
				// The same search the iPhone's bar sends: every train, upcoming and past, by its stations or number.
				search: screen
					.searchInput(SearchInput(h, {label: TRIPS_WORDS.search, placeholder: SEARCH_OR_JUMP}), 'input')
					.attr('name', 'search')
					.value(screen.query),
				sections: navSections(SECTIONS, {
					current: screen.section,
					href: () => TripsRoute.print(home),
					line: screen.sectionLine,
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
	})
}
