import {Array, Boolean, Function, Option, Schema} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {View} from 'effect/ui'

import {destructiveConfirmation} from '@deslop/components/components'
import type {ListOptions, SheetOptions} from '@deslop/components/model'
import {Layout, ListDetail, overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {DuoDisplay, Hinge} from '@deslop/components/native/duo'
import {expoUi, hosted, systemRow} from '@deslop/components/native/expo-ui'
import {Row} from '@deslop/components/native/swipe'
import {NativeTheme, nativeStyles} from '@deslop/components/native/theme'
import {problemScreen, shellProblem} from '@deslop/components/shell'
import {colors, hues, palettes, styles} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {bookingSheet} from '#capture/iphone.ts'
import {FlightId} from '#flights/contract.ts'
import {TripsBoard} from '#home/iphone.ts'
import {FLIGHTS, MARK} from '#home/screen.ts'
import {TripsRoute, flightRoute} from '#itinerary/contract.ts'
import {flightRail, itineraryRows} from '#itinerary/iphone.ts'
import type {PhoneHost, PhoneLeaf, PhoneUi} from '#itinerary/iphone.ts'
import {flightDestination} from '#itinerary/screen.ts'
import {COLUMN} from '#itinerary/shared.ts'
import {boardingPassView} from '#pass/iphone.ts'

const system = expoUi(expoUiPackage.version)

// The page for the screen the Duo gives it: the home, or every flight beside the one open.
export function nativeWorkspace(host: PhoneHost, screen: TripsScreen, appOrigin: string) {
	return NativeTheme(host, scheme => {
		const themed = nativeStyles(scheme)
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
					onNone: () => bookingSheet(host, ui, system, screen),
					onSome: active =>
						Dialog.match(active, {
							Delete: dialog =>
								destructiveConfirmation<PhoneHost, PhoneLeaf>(host, ui, {
									action: 'Delete',
									confirm: screen.confirm,
									dismiss: screen.dismiss,
									label: `Delete ${dialog.name}?`,
									pending: dialog.pending,
									pendingLabel: 'Deleting…'
								}),
							Failure: dialog =>
								({
									body: ui.view(host, {style: {...COLUMN, gap: 8}}, [ui.paragraph(host, dialog.text, true)]),
									dismiss: screen.dismiss,
									height: ui.regularSheetHeight,
									label: 'Couldn’t complete the action',
									open: true,
									toolbar: {actions: [{id: 'close', label: 'Close', symbol: 'xmark'}], choose: screen.toolbar.choose}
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
				const detail = Option.match(Option.fromUndefinedOr(screen.board), {
					onNone: () => {
						if (screen.missing) {
							if (screen.local) {
								return {
									content: ui.message(host, 'Flight not saved on this device', []),
									state: {retry: screen.reload, state: 'stale', text: 'Not current'}
								} satisfies ListOptions<PhoneLeaf>['detail']
							}
							const text = Boolean.match(
								screen.stale || screen.dialog !== undefined || screen.pasteOpen || screen.importNotice !== undefined,
								{onFalse: Function.constant('Page not found'), onTrue: Function.constant('Flight not loaded')}
							)
							return {
								content: ui.message(host, text, []),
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
							content: boardingPassView(host, ui, screen, board, {compact, scheme, system}),
							...(!compact && {heading: {subtitle: board.line, title: board.title}}),
							state: Boolean.match(screen.local, {
								onFalse: () => ({state: 'ready'}),
								onTrue: () => ({retry: screen.reload, state: 'stale', text: 'Last known flight · Not current'})
							}),
							toolbar: {actions: screen.detailToolbar, choose: screen.toolbar.choose}
						}) satisfies ListOptions<PhoneLeaf>['detail']
				})
				const options = flightRail({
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
				} satisfies ListOptions<PhoneLeaf>)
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
										duoWholeListEmpty: screen.paste(
											system
												.Unavailable<never>()
												.prop('title', 'No bookings yet')
												.prop('systemImage', 'ticket')
												.prop('modifiers', [{$type: 'contentShape', shape: 'rectangle'}, {$type: 'onTapGesture'}]),
											'globalEvent'
										)
									}),
								...(options.sheet?.open !== true &&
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
						host.text
							.style({
								...themed.body,
								backgroundColor: themed.control.backgroundColor,
								bottom: 16,
								left: 16,
								...(screen.tracker.notice !== undefined && {maxWidth: '90%'}),
								padding: 10,
								position: 'absolute'
							})
							.prop(
								'accessibilityRole',
								Boolean.match(alert === undefined, {
									onFalse: Function.constant('alert'),
									onTrue: Function.constant('text')
								})
							)
							.children(message)
				)
			}
		})
	})
}
