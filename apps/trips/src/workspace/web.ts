import {Option} from 'effect'

import type {View} from 'effect/ui'

import {destructiveConfirmation} from '@deslop/components/components'
import type {ListOptions, Selection, SheetOptions} from '@deslop/components/model'
import {problemScreen, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {webComponents} from '@deslop/components/web/components'
import {HardFrame} from '@deslop/components/web/header'
import {ListDetail} from '@deslop/components/web/list-detail'

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {bookingSheet} from '#capture/web.ts'
import {MARK} from '#home/screen.ts'
import {TripsHeader, TripsHome} from '#home/web.ts'
import {COLUMN} from '#itinerary/shared.ts'
import {itineraryRows, listStateOf, quietOf} from '#itinerary/web.ts'
import type {WebHost, WebLeaf} from '#itinerary/web.ts'
import {boardingPassView, timeSheet} from '#pass/web.ts'

const ui = webComponents<never>({hue: hues.trips})

// The page: the home, or every flight beside the one open, under the same hard header.
export function TripsPage(host: WebHost, screen: TripsScreen) {
	const header = TripsHeader(host, screen, {home: false}, Option.none())
	return Option.getOrElse(
		shellProblem<WebHost, WebLeaf, View.Content<never>>(host, ui, screen, Option.some(header)),
		() => {
			const failure = Option.getOrUndefined(screen.failure)
			if (failure !== undefined) {
				return problemScreen<WebHost, WebLeaf, View.Content<never>>(host, ui, {
					header,
					retry: screen.reload,
					text: failure
				})
			}
			const report = Option.filter(screen.error, () => !screen.pasteOpen)
			const message = Option.getOrUndefined(Option.orElse(report, () => screen.importNotice))
			const sheet = Option.match(screen.dialog, {
				onNone: () =>
					Option.match(screen.airportQuestion, {
						onNone: () => bookingSheet(host, ui, screen),
						onSome: question => timeSheet(host, ui, screen, question)
					}),
				onSome: active =>
					Dialog.match(active, {
						Delete: dialog =>
							destructiveConfirmation<WebHost, WebLeaf>(host, ui, {
								action: 'Delete',
								confirm: screen.confirm,
								dismiss: screen.dismiss,
								label: `Delete ${dialog.name}?`,
								open: true,
								pending: dialog.pending,
								pendingLabel: 'Deleting…'
							}),
						Failure: dialog =>
							({
								body: ui.view(host, {style: {...COLUMN, gap: 8}}, [ui.paragraph(host, dialog.text, true)]),
								dismiss: screen.dismiss,
								label: 'Couldn’t complete the action',
								open: true,
								toolbar: {actions: [{id: 'close', label: 'Close', symbol: 'xmark'}], choose: screen.toolbar.choose}
							}) satisfies SheetOptions<WebLeaf>
					})
			})
			const quiet = quietOf(host, ui, screen)
			const allFlights = ui.button(host, {label: 'All flights', press: screen.selection.back})
			const detail: ListOptions<WebLeaf>['detail'] = Option.match(screen.board, {
				onNone: () => {
					if (screen.missing) {
						if (screen.local) {
							return {
								content: ui.message(host, 'Flight not saved on this device', [allFlights]),
								state: {retry: screen.reload, state: 'stale', text: 'Not current'}
							} satisfies ListOptions<WebLeaf>['detail']
						}
						const text =
							screen.stale || Option.isSome(screen.dialog) || screen.pasteOpen || Option.isSome(screen.importNotice)
								? 'Flight not loaded'
								: 'Flight not found'
						return {
							content: ui.message(host, text, [allFlights]),
							state: {state: 'ready'}
						} satisfies ListOptions<WebLeaf>['detail']
					}
					if (screen.loading && Option.isSome(screen.selection.id)) {
						return {state: {state: 'loading'}} satisfies ListOptions<WebLeaf>['detail']
					}
					return undefined
				},
				onSome: board =>
					({
						content: boardingPassView(host, ui, screen, board),
						state: screen.local
							? {retry: screen.reload, state: 'stale', text: 'Last known flight · Not current'}
							: {state: 'ready'},
						// The flight's actions are in the header; an empty toolbar keeps the detail from drawing Back beside the list.
						toolbar: {actions: [], choose: screen.toolbar.choose}
					}) satisfies ListOptions<WebLeaf>['detail']
			})
			const notice =
				message !== undefined &&
				host.p
					.class('design-boarding-pass-report')
					.attr('role', Option.isNone(report) ? 'status' : 'alert')
					.children(message)
			if (screen.homeShown) {
				return host.div.class('design-bookings').children(
					ui.layout(host, {
						content: TripsHome(host, ui, screen),
						header: TripsHeader(
							host,
							screen,
							{home: true},
							Option.flatMap(screen.home, home => Option.fromUndefinedOr(home.next))
						),
						sheet
					}),
					notice
				)
			}
			return host.div.class('design-bookings').children(
				HardFrame(
					host,
					TripsHeader(
						host,
						{
							...screen,
							toolbar: {actions: [...screen.detailToolbar, ...screen.toolbar.actions], choose: screen.toolbar.choose}
						},
						{home: false},
						Option.map(screen.facts, facts => ({...facts, step: facts.boarding}))
					),
					ListDetail<never, never>(host, {
						defaultId: Option.getOrUndefined(screen.defaultId),
						detail,
						headingInBar: true,
						list: {
							...(quiet !== undefined && {empty: quiet}),
							leading: ui.image(host, {pixel: true, size: 22, source: MARK}),
							rows: Option.match(Option.fromUndefinedOr(quiet), {
								onNone: () =>
									Option.getOrUndefined(
										Option.map(
											screen.itinerary,
											list => (id: Selection['id'], wide: boolean) => itineraryRows(host, ui, screen, list, {wide}, id)
										)
									),
								onSome: found => (screen.local ? () => found : undefined)
							}),
							state: listStateOf(screen),
							title: 'Trips'
						},
						selection: screen.selection,
						sheet,
						workspaceBar: true
					})
				),
				notice
			)
		}
	)
}
