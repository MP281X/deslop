import {Array, Boolean, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {destructiveConfirmation} from '@deslop/components/components'
import type {ListOptions, Selection, SheetOptions} from '@deslop/components/model'
import {problemScreen, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {ListDetail} from '@deslop/components/web'
import {webComponents} from '@deslop/components/web/components'
import {HardFrame} from '@deslop/components/web/header'
import {toolbarCommands} from '@deslop/components/web/palette'

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {bookingSheet} from '#capture/web.ts'
import {MARK} from '#home/screen.ts'
import {TripsHeader, TripsHome} from '#home/web.ts'
import {flightDestination} from '#itinerary/screen.ts'
import {COLUMN} from '#itinerary/shared.ts'
import {itineraryRows} from '#itinerary/web.ts'
import type {WebHost, WebLeaf} from '#itinerary/web.ts'
import {boardingPassView, timeSheet} from '#pass/web.ts'

const ui = webComponents<never>({hue: hues.trips})

// The page: the home, or every flight beside the one open, under the same hard header.
export function TripsPage(host: WebHost, screen: TripsScreen) {
	const header = TripsHeader(host, screen, false)
	const problem = shellProblem<WebHost, WebLeaf, View.Content<never>>(host, ui, screen, header)
	if (problem !== undefined) return problem
	if (screen.failure !== undefined) {
		return problemScreen<WebHost, WebLeaf, View.Content<never>>(host, ui, {
			header,
			retry: screen.reload,
			text: screen.failure
		})
	}
	const report = Boolean.match(screen.pasteOpen, {onFalse: () => screen.error, onTrue: Function.constUndefined})
	const message = report ?? screen.importNotice
	const sheet = Option.match(Option.fromUndefinedOr(screen.dialog), {
		onNone: () =>
			Option.match(Option.fromUndefinedOr(screen.airportQuestion), {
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
	const quiet = Boolean.match(
		screen.itinerary !== undefined && !screen.itinerary.coming && Array.isReadonlyArrayEmpty(screen.itinerary.past),
		{
			onFalse: Function.constUndefined,
			onTrue: () =>
				Boolean.match(screen.local, {
					onFalse: () =>
						ui.empty(host, {
							line: 'Paste text or add an image or PDF.',
							mark: MARK,
							press: screen.paste,
							title: 'Add booking'
						}),
					onTrue: () => ui.message(host, 'No flights in the saved board', [])
				})
		}
	)
	const allFlights = ui.button(host, {label: 'All flights', press: screen.selection.back})
	const detail: ListOptions<WebLeaf>['detail'] = Option.match(Option.fromUndefinedOr(screen.board), {
		onNone: () => {
			if (screen.missing) {
				if (screen.local) {
					return {
						content: ui.message(host, 'Flight not saved on this device', [allFlights]),
						state: {retry: screen.reload, state: 'stale', text: 'Not current'}
					} satisfies ListOptions<WebLeaf>['detail']
				}
				const text = Boolean.match(
					screen.stale || screen.dialog !== undefined || screen.pasteOpen || screen.importNotice !== undefined,
					{onFalse: Function.constant('Flight not found'), onTrue: Function.constant('Flight not loaded')}
				)
				return {
					content: ui.message(host, text, [allFlights]),
					state: {state: 'ready'}
				} satisfies ListOptions<WebLeaf>['detail']
			}
			if (screen.loading && screen.selection.id !== undefined) {
				return {state: {state: 'loading'}} satisfies ListOptions<WebLeaf>['detail']
			}
			return undefined
		},
		onSome: board =>
			({
				content: boardingPassView(host, ui, screen, board),
				state: Boolean.match(screen.local, {
					onFalse: () => ({state: 'ready'}),
					onTrue: () => ({retry: screen.reload, state: 'stale', text: 'Last known flight · Not current'})
				}),
				// The flight's actions are in the header; an empty toolbar keeps the detail from drawing Back beside the list.
				toolbar: {actions: [], choose: screen.toolbar.choose}
			}) satisfies ListOptions<WebLeaf>['detail']
	})
	// The airport's links are links in the header, so they open in a new tab and can be copied; the rest are commands.
	const detailActions = Array.filter(
		screen.detailToolbar,
		action => !Array.some(screen.airportLinks, link => link.id === action.id)
	)
	const connection = pipe(
		Option.all({
			connection: Option.fromUndefinedOr(screen.board?.connection),
			from: Option.fromUndefinedOr(screen.defaultId)
		}),
		Option.filter(() => screen.halfStep === undefined),
		Option.flatMap(value => Option.fromUndefinedOr(flightDestination(screen.selection, value.connection, value.from)))
	)
	return host.div.class('design-bookings').children(
		Boolean.match(screen.homeShown, {
			onFalse: () =>
				HardFrame(
					host,
					TripsHeader(
						host,
						{
							...screen,
							toolbar: {actions: [...detailActions, ...screen.toolbar.actions], choose: screen.toolbar.choose}
						},
						false,
						screen.home?.next
					),
					ListDetail<never, never>(host, {
						defaultId: screen.defaultId,
						detail: Option.getOrUndefined(
							Option.map(Option.fromUndefinedOr(detail), panel => ({...panel, commands: Option.toArray(connection)}))
						),
						headingInBar: true,
						list: {
							...(quiet !== undefined && {empty: quiet}),
							commands: [
								...toolbarCommands(screen.toolbar, 'screen'),
								...Array.flatMap(screen.itinerary?.directory ?? [], group =>
									Array.flatMap(group.rows, row =>
										Option.toArray(Option.fromUndefinedOr(flightDestination(screen.selection, row)))
									)
								)
							],
							leading: ui.image(host, {pixel: true, size: 22, source: MARK}),
							rows: Option.match(Option.fromUndefinedOr(quiet), {
								onNone: () =>
									Option.getOrUndefined(
										Option.map(
											Option.fromUndefinedOr(screen.itinerary),
											list => (id: Selection['id'], wide: boolean) => itineraryRows(host, ui, screen, list, wide, id)
										)
									),
								onSome: found =>
									Boolean.match(screen.local, {onFalse: Function.constUndefined, onTrue: () => () => found})
							}),
							state: Boolean.match(screen.loading, {
								onFalse: () =>
									Boolean.match(screen.stale || screen.local, {
										onFalse: () => ({state: 'ready'}),
										onTrue: () => ({
											retry: screen.reload,
											state: 'stale',
											text: Boolean.match(screen.local, {
												onFalse: Function.constant('Couldn’t refresh flights'),
												onTrue: Function.constant('Last known board · Not current')
											})
										})
									}),
								onTrue: () => ({state: 'loading'})
							}),
							title: 'Trips'
						},
						selection: screen.selection,
						sheet,
						workspaceBar: true
					})
				),
			onTrue: () =>
				ui.layout(host, {
					commands: toolbarCommands(screen.toolbar, 'screen'),
					content: TripsHome(host, ui, screen),
					header: TripsHeader(host, screen, true, screen.home?.next),
					sheet
				})
		}),
		message !== undefined &&
			host.p
				.class('design-boarding-pass-report')
				.attr(
					'role',
					Boolean.match(report === undefined, {
						onFalse: Function.constant('alert'),
						onTrue: Function.constant('status')
					})
				)
				.children(message)
	)
}
