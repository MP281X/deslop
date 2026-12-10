import {Array, Function, Option, pipe} from 'effect'

import {destructiveConfirmation} from '@deslop/components/components'
import type {SheetOptions} from '@deslop/components/model'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier} from '@deslop/components/native/modifiers'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NATIVE_STYLES, NativeTheme} from '@deslop/components/native/theme'
import {READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {bookingSheet} from '#capture/iphone.ts'
import {home} from '#home/iphone.ts'
import type {PhoneLeaf} from '#itinerary/iphone.ts'
import {detail} from '#pass/iphone.ts'

// Trips' one screen: the legs beside the one open, and over them what is asked of him: the delete question, the time to an airport, a failure, else the booking sheet.
export function nativeWorkspace(host: PhoneHost, screen: TripsScreen) {
	return NativeTheme(host, scheme => {
		const ui = nativeComponents<never>({hue: hues.trips, scheme})
		return Option.match(shellProblem(host, ui, screen, Option.none()), {
			onNone: () => {
				function failureSheet(text: string, dismiss: SheetOptions<PhoneLeaf>['dismiss']) {
					return {
						body: [ui.paragraph(host, text, true)],
						dismiss,
						height: Option.getOrUndefined(ui.regularSheetHeight),
						label: 'Couldn’t complete the action',
						open: true
					} satisfies SheetOptions<PhoneLeaf>
				}
				const sheet = Option.match(screen.dialog, {
					onNone: () =>
						pipe(
							screen.error,
							Option.filter(() => !screen.pasteOpen),
							Option.match({
								onNone: () => bookingSheet(host, ui, system, screen),
								onSome: text => failureSheet(text, screen.reload)
							})
						),
					onSome: active =>
						Dialog.match(active, {
							Delete: dialog =>
								dialog.pending
									? ({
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
										} satisfies SheetOptions<PhoneLeaf>)
									: destructiveConfirmation<PhoneHost, PhoneLeaf>(host, ui, {
											action: 'Delete',
											confirm: screen.confirm,
											dismiss: screen.dismiss,
											label: `Delete ${dialog.name}?`,
											open: true,
											pending: false,
											pendingLabel: 'Deleting…'
										}),
							Failure: dialog => failureSheet(dialog.text, screen.dismiss)
						})
				})
				return host.view.style(NATIVE_STYLES[scheme].frame).children(
					splitPane<never>(host, system, {
						detail: detail(screen, scheme),
						list: {
							content: () =>
								Option.match(screen.itinerary, {
									onNone: () =>
										system
											.Unavailable<never>()
											.prop('title', 'No Flights')
											.prop('systemImage', 'airplane')
											.prop('modifiers', [
												Modifier.cases.frame.make({maxHeight: Option.some(Infinity), maxWidth: Option.some(Infinity)}),
												Modifier.cases.ignoreSafeArea.make({})
											]),
									onSome: flights =>
										Array.isReadonlyArrayEmpty(flights.directory)
											? system
													.Unavailable<never>()
													.prop('title', 'No Bookings')
													.prop('systemImage', 'ticket')
													.prop('modifiers', [
														Modifier.cases.frame.make({
															maxHeight: Option.some(Infinity),
															maxWidth: Option.some(Infinity)
														}),
														Modifier.cases.ignoreSafeArea.make({})
													])
											: home(screen, scheme, flights)
								}),
							// Waiting for the board, or the board failed with nothing saved to show.
							read: screen.loading
								? {...READY, loading: true}
								: Option.match(screen.failure, {
										onNone: Function.constant(READY),
										onSome: problem => ({loading: false, problem: Option.some(problem), retry: true})
									}),
							subtitle: Option.getOrUndefined(
								Option.flatMap(screen.itinerary, flights =>
									Option.liftPredicate(
										`${flights.directory.length} ${flights.directory.length === 1 ? 'leg' : 'legs'}`,
										() => Array.isReadonlyArrayNonEmpty(flights.directory)
									)
								)
							),
							title: 'Trips',
							toolbar: screen.toolbar
						},
						retry: screen.reload
					}),
					overlay(host, system, {sheet})
				)
			},
			onSome: Function.identity
		})
	})
}
