import {Option} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {View} from 'effect/ui'

import {destructiveConfirmation} from '@deslop/components/components'
import type {ListOptions, SheetOptions} from '@deslop/components/model'
import {Layout, ListDetail, overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {DuoDisplay, Hinge} from '@deslop/components/native/duo'
import {expoUi, hosted, systemRow} from '@deslop/components/native/expo-ui'
import {unavailable} from '@deslop/components/native/navigation'
import {pulling} from '@deslop/components/native/refresh'
import {Row} from '@deslop/components/native/swipe'
import {NativeTheme} from '@deslop/components/native/theme'
import {shellProblem} from '@deslop/components/shell'
import {colors, hues, palettes, styles} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {bookingSheet} from '#capture/iphone.ts'
import {TripsBoard} from '#home/iphone.ts'
import {FLIGHTS, MARK} from '#home/screen.ts'
import {itineraryRows, listStateOf, quietOf, timeSheet} from '#itinerary/iphone.ts'
import type {PhoneHost, PhoneLeaf, PhoneUi} from '#itinerary/iphone.ts'
import {boardingPassView} from '#pass/iphone.ts'

const system = expoUi(expoUiPackage.version)

// The page for the screen the Duo gives it: the home, or every flight beside the one open.
export function nativeWorkspace(host: PhoneHost, screen: TripsScreen) {
	return NativeTheme(host, scheme => {
		const accent = palettes[scheme].accent.trips
		const components = nativeComponents<never>({hue: hues.trips, scheme})
		const ui = {
			...components,
			layout: (h: PhoneHost, options: Parameters<typeof components.layout>[1]) =>
				Layout<never, never>(h, {...options, accent}, scheme),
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
							Row(h, row, accent, scheme, Option.some('list'), Option.none()),
							hosted(
								h,
								system,
								components.text(h, {...styles.line, color: colors.warning, fontSize: 12}, row.status.label)
							)
						),
					row,
					{accent, inList: false, preview: row.item.title}
				)
			}
		} satisfies PhoneUi
		return DuoDisplay(host, {
			view: pose => {
				const compact = pose.display === 'inner' && !pose.halfOpen
				return Option.match(shellProblem<PhoneHost, PhoneLeaf, View.Content<never>>(host, ui, screen, Option.none()), {
					onNone: () => {
						const alert = Option.filter(screen.error, () => !screen.pasteOpen)
						const message = Option.getOrUndefined(Option.orElse(alert, () => screen.importNotice))
						const sheet = Option.match(screen.dialog, {
							onNone: () =>
								Option.match(screen.airportQuestion, {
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
												system
													.Progress<never>()
													.key('deleting')
													.children(system.Text<never>().prop('text', 'Deleting…'))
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
											height: Option.getOrUndefined(ui.regularSheetHeight),
											label: 'Couldn’t complete the action',
											open: true
										}) satisfies SheetOptions<PhoneLeaf>
								})
						})
						const quiet = quietOf(host, ui, screen)
						const allFlights = ui.button(host, {label: 'All flights', press: screen.selection.back})
						const detail = Option.match(screen.board, {
							onNone: () => {
								if (screen.missing) {
									if (screen.local) {
										return {
											content: ui.message(host, 'Flight not saved on this device', [allFlights]),
											state: {retry: screen.reload, state: 'stale', text: 'Not current'}
										} satisfies ListOptions<PhoneLeaf>['detail']
									}
									const text =
										screen.stale ||
										Option.isSome(screen.dialog) ||
										screen.pasteOpen ||
										Option.isSome(screen.importNotice)
											? 'Flight not loaded'
											: 'Flight not found'
									return {
										content: ui.message(host, text, [allFlights]),
										state: {state: 'ready'}
									} satisfies ListOptions<PhoneLeaf>['detail']
								}
								if (screen.loading && Option.isSome(screen.selection.id)) {
									return {state: {state: 'loading'}} satisfies ListOptions<PhoneLeaf>['detail']
								}
								return undefined
							},
							onSome: board =>
								({
									content: boardingPassView(host, ui, screen, board),
									state: screen.local
										? {retry: screen.reload, state: 'stale', text: 'Last known flight · Not current'}
										: {state: 'ready'},
									toolbar: {actions: screen.detailToolbar, choose: screen.toolbar.choose}
								}) satisfies ListOptions<PhoneLeaf>['detail']
						})
						const options = {
							defaultId: Option.getOrUndefined(screen.defaultId),
							detail,
							list: {
								...(quiet !== undefined && {empty: quiet}),
								rows: Option.match(Option.fromUndefinedOr(quiet), {
									onNone: () =>
										Option.getOrUndefined(
											Option.map(
												screen.itinerary,
												list => (id: ListOptions<PhoneLeaf>['selection']['id'], wide: boolean) =>
													itineraryRows(host, ui, screen, list, {activeId: id, compact, wide})
											)
										),
									onSome: found => (screen.local ? () => found : undefined)
								}),
								state: listStateOf(screen),
								...(!screen.local &&
									!compact &&
									quiet === undefined && {top: ui.caption(host, 'Paste text or add an image or PDF.')}),
								title: 'Trips',
								toolbar: screen.toolbar
							},
							selection: screen.selection,
							sheet
						} satisfies ListOptions<PhoneLeaf>
						const notice =
							message !== undefined &&
							host.view
								.style({bottom: 12, left: 16, position: 'absolute', right: 16})
								.prop('pointerEvents', 'box-none')
								.prop('accessibilityRole', Option.isNone(alert) ? 'text' : 'alert')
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
						if (screen.homeShown) {
							return host.view
								.style({flex: 1})
								.children(
									Hinge<never>(system, pose),
									host.view
										.style({flex: 1})
										.children(TripsBoard(host, system, scheme, screen, ui), overlay(host, system, {accent, sheet})),
									notice
								)
						}
						return host.view.style({flex: 1}).children(
							Hinge<never>(system, pose),
							ListDetail<never, never>(host, options, scheme, {
								accent,
								duoArtwork: MARK,
								// The icon opens the home again from the list, as it opened this list from it, and the list from a flight.
								duoRail: {
									choose: screen.toolbar.choose,
									icon: {
										id: FLIGHTS,
										label: Option.isNone(screen.selection.id) ? 'Overview' : 'All flights',
										source: MARK
									}
								},
								hideInitialPlaceholder: screen.hideInitialPlaceholder,
								...(options.list.empty !== undefined &&
									options.list.state.state === 'ready' && {
										duoWholeListEmpty: unavailable(
											system,
											'No bookings yet',
											Option.some({label: 'Add booking', press: screen.paste})
										).prop('systemImage', 'ticket')
									}),
								// A pull reads the board again, nothing more.
								...(!screen.local &&
									options.list.state.state !== 'loading' && {refresh: pulling(screen.pull, {busy: screen.pulling})}),
								scrollRows: true,
								source: system
							}),
							notice
						)
					},
					onSome: problem => View.build(host.view.style({flex: 1}), [Hinge<never>(system, pose), problem])
				})
			}
		})
	})
}
