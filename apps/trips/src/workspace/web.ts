import {Function, Option} from 'effect'

import '@deslop/components/web/trips.css'
import {appMarks} from '@deslop/components/marks'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions, sheet, splitPane} from '@deslop/components/web/split'
import type {Sheet} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {directory} from '#home/web.ts'
import {TripsRoute, home} from '#itinerary/contract.ts'
import {detail} from '#pass/web.ts'

// Trips' one screen: the sidebar trips beside the open trip timeline, and delete/failure sheets when needed. No plus/editor.
export function TripsPage(h: WebHost, screen: TripsScreen) {
	const ui = webComponents<never>()
	return Option.match(shellProblem(h, ui, screen), {
		onNone: () => {
			function failureSheet(text: string, dismiss: Sheet<never>['dismiss']) {
				return {
					actions: [dismiss(h.button.class('split-button').attr('type', 'button'), 'click').children('Close')],
					body: [h.p.children(text)],
					dismiss,
					label: 'Couldn’t complete the action',
					open: true,
					pending: false
				} satisfies Sheet<never>
			}
			const asked: Option.Option<Sheet<never>> = Option.match(screen.dialog, {
				onNone: () => Option.map(screen.error, text => failureSheet(text, screen.reload)),
				onSome: active =>
					Option.some(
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
					)
			})

			return h.div.children(
				splitPane(h, {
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
						controls: headerActions(h, screen.toolbar),
						lead: LogoTile(h, {pixel: true, source: appMarks.trips}),
						read: screen.listRead,
						title: 'Trips'
					},
					notice: screen.notice,
					retry: screen.reload
				}),
				...Option.toArray(Option.map(asked, modal => sheet(h, modal))),
				...Option.toArray(accountNotice(h, screen.accountSignOut.problem))
			)
		},
		onSome: Function.identity
	})
}
