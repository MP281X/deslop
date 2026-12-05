import {Array, Boolean, Function, Option, Schema} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {View} from 'effect/ui'

import {destructiveConfirmation} from '@deslop/components/components'
import type {ListOptions, SheetOptions} from '@deslop/components/model'
import {Layout, ListDetail, overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {DuoDisplay, Hinge} from '@deslop/components/native/duo'
import {expoUi, hosted, systemRow} from '@deslop/components/native/expo-ui'
import {unavailable} from '@deslop/components/native/navigation'
import {Row} from '@deslop/components/native/swipe'
import {NativeTheme} from '@deslop/components/native/theme'
import {problemScreen, shellProblem} from '@deslop/components/shell'
import {colors, hues, palettes, styles} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {bookingSheet} from '#capture/iphone.ts'
import {FlightId} from '#flights/contract.ts'
import {TripsBoard} from '#home/iphone.ts'
import {FLIGHTS, MARK} from '#home/screen.ts'
import {TripsRoute, flightRoute} from '#itinerary/contract.ts'
import {itineraryRows, timeSheet} from '#itinerary/iphone.ts'
import type {PhoneHost, PhoneLeaf, PhoneUi} from '#itinerary/iphone.ts'
import {flightDestination} from '#itinerary/screen.ts'
import {boardingPassView} from '#pass/iphone.ts'

const system = expoUi(expoUiPackage.version)

// The page for the screen the Duo gives it: the home, or every flight beside the one open.
export function nativeWorkspace(host: PhoneHost, screen: TripsScreen, appOrigin: string) {
	return NativeTheme(host, scheme => {
		const accent = palettes[scheme].accent.trips
		const components = nativeComponents<never>({hue: hues.trips, scheme})
		const ui = {
			...components,
			layout: (h: PhoneHost, options: Parameters<typeof components.layout>[1]) =>
				Layout<never, never>(h, options, scheme, accent),
			row: (h: PhoneHost, row: Parameters<typeof components.row>[1]) => {
				if (row.status === undefined) return components.row(h, row)
				return systemRow(
					h,
					system,
					system
						.Column<never>()
						.prop('alignment', 'leading')
						.prop('spacing', 0)
						.children(
							Row(h, row, accent, scheme, 'list'),
							hosted(
								h,
								system,
								components.text(h, {...styles.line, color: colors.warning, fontSize: 12}, row.status.label)
							)
						),
					row,
					false,
					'trailing',
					accent,
					row.item.title
				)
			}
		} satisfies PhoneUi
		return DuoDisplay(host, {
			view: pose => {
				const compact = pose.display === 'inner' && !pose.halfOpen
				const problem = shellProblem<PhoneHost, PhoneLeaf, View.Content<never>>(host, ui, screen)
				if (problem !== undefined) {
					return View.build(host.view.style({flex: 1}), [Hinge<never>(system, pose), problem])
				}
				if (screen.failure !== undefined) {
					return View.build(host.view.style({flex: 1}), [
						Hinge<never>(system, pose),
						problemScreen<PhoneHost, PhoneLeaf, View.Content<never>>(host, ui, {
							retry: screen.reload,
							text: screen.failure
						})
					])
				}

				const alert =
					Boolean.match(screen.pasteOpen, {onFalse: () => screen.error, onTrue: Function.constUndefined}) ??
					screen.tracker.notice
				const message = alert ?? screen.importNotice
				const sheet = Option.match(Option.fromUndefinedOr(screen.dialog), {
					onNone: () =>
						Option.match(Option.fromUndefinedOr(screen.airportQuestion), {
							onNone: () => bookingSheet(host, ui, system, screen),
							onSome: question => timeSheet(host, ui, system, screen, question)
						}),
					onSome: active =>
						Dialog.match(active, {
							Delete: dialog => {
								if (!dialog.pending) {
									return destructiveConfirmation<PhoneHost, PhoneLeaf>(host, ui, {
										action: 'Delete',
										confirm: screen.confirm,
										dismiss: screen.dismiss,
										label: `Delete ${dialog.name}?`,
										open: true,
										pending: false,
										pendingLabel: 'Deleting…'
									})
								}
								return {
									body: [
										system.Progress<never>().key('deleting').children(system.Text<never>().prop('text', 'Deleting…'))
									],
									dismiss: screen.dismiss,
									height: 0.2,
									label: dialog.name,
									open: true,
									pending: true
								} satisfies SheetOptions<PhoneLeaf>
							},
							Failure: dialog =>
								({
									body: [
										ui.paragraph(host, dialog.text, true),
										ui.button(host, {label: 'Close', press: screen.dismiss})
									],
									dismiss: screen.dismiss,
									height: ui.regularSheetHeight,
									label: 'Couldn’t complete the action',
									open: true
								}) satisfies SheetOptions<PhoneLeaf>
						})
				})
				const quiet = Boolean.match(
					screen.itinerary !== undefined &&
						!screen.itinerary.coming &&
						Array.isReadonlyArrayEmpty(screen.itinerary.past),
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
				const detail = Option.match(Option.fromUndefinedOr(screen.board), {
					onNone: () => {
						if (screen.missing) {
							if (screen.local) {
								return {
									content: ui.message(host, 'Flight not saved on this device', [allFlights]),
									state: {retry: screen.reload, state: 'stale', text: 'Not current'}
								} satisfies ListOptions<PhoneLeaf>['detail']
							}
							const text = Boolean.match(
								screen.stale || screen.dialog !== undefined || screen.pasteOpen || screen.importNotice !== undefined,
								{onFalse: Function.constant('Flight not found'), onTrue: Function.constant('Flight not loaded')}
							)
							return {
								content: ui.message(host, text, [allFlights]),
								state: {state: 'ready'}
							} satisfies ListOptions<PhoneLeaf>['detail']
						}
						if (screen.loading && screen.selection.id !== undefined) {
							return {state: {state: 'loading'}} satisfies ListOptions<PhoneLeaf>['detail']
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
							toolbar: {actions: screen.detailToolbar, choose: screen.toolbar.choose}
						}) satisfies ListOptions<PhoneLeaf>['detail']
				})
				const options = {
					defaultId: screen.defaultId,
					detail,
					list: {
						...(quiet !== undefined && {empty: quiet}),
						commands: Array.flatMap(screen.itinerary?.directory ?? [], group =>
							Array.flatMap(group.rows, row =>
								Option.toArray(Option.fromUndefinedOr(flightDestination(screen.selection, row)))
							)
						),
						rows: Option.match(Option.fromUndefinedOr(quiet), {
							onNone: () =>
								Option.getOrUndefined(
									Option.map(
										Option.fromUndefinedOr(screen.itinerary),
										list => (id: ListOptions<PhoneLeaf>['selection']['id'], wide: boolean) =>
											itineraryRows(host, ui, screen, list, {activeId: id, compact, wide})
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
						...(!screen.local &&
							!compact &&
							quiet === undefined && {top: ui.caption(host, 'Paste text or add an image or PDF.')}),
						title: 'Trips',
						toolbar: screen.toolbar
					},
					selection: screen.selection,
					sheet
				} satisfies ListOptions<PhoneLeaf>
				return host.view.style({flex: 1}).children(
					Hinge<never>(system, pose),
					Boolean.match(screen.homeShown, {
						onFalse: () =>
							ListDetail<never, never>(host, options, scheme, system, {
								accent,
								duoArtwork: MARK,
								// The icon opens the home again from the list, as it opened this list from it, and the list from a flight.
								duoRail: {
									choose: screen.toolbar.choose,
									icon: {
										id: FLIGHTS,
										label: Boolean.match(screen.selection.id !== undefined, {
											onFalse: Function.constant('Overview'),
											onTrue: Function.constant('All flights')
										}),
										source: MARK
									}
								},
								hideInitialPlaceholder: screen.hideInitialPlaceholder,
								...(options.list.empty !== undefined &&
									options.list.state.state === 'ready' && {
										duoWholeListEmpty: unavailable(system, 'No bookings yet', 'Add booking', screen.paste).prop(
											'systemImage',
											'ticket'
										)
									}),
								...(!options.sheet.open &&
									screen.board !== undefined &&
									Schema.is(FlightId)(options.selection.id) && {
										handoff: {
											title: screen.board.title,
											url: appOrigin + TripsRoute.print(flightRoute(options.selection.id))
										}
									}),
								...(screen.tracker.enabled && options.list.state.state !== 'loading' && {refresh: screen.tracker}),
								scrollRows: true
							}),
						onTrue: () =>
							host.view
								.style({flex: 1})
								.children(TripsBoard(host, system, scheme, screen, ui), overlay(host, system, sheet, accent))
					}),
					message !== undefined &&
						host.view
							.style({bottom: 12, left: 16, position: 'absolute', right: 16})
							.prop('pointerEvents', 'box-none')
							.prop(
								'accessibilityRole',
								Boolean.match(alert === undefined, {
									onFalse: Function.constant('alert'),
									onTrue: Function.constant('text')
								})
							)
							.children(
								system
									.Host<never>()
									.style({alignSelf: 'center'})
									.prop('matchContentsHorizontal', true)
									.prop('matchContentsVertical', true)
									.children(
										system
											.Text<never>()
											.prop('text', message)
											.prop('modifiers', [
												{$type: 'padding', all: 12},
												{$type: 'glassEffect', glass: {variant: 'regular'}, shape: 'capsule'}
											])
									)
							)
				)
			}
		})
	})
}
