import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, Schema} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import type {View} from 'effect/ui'

import type {ListOptions, PaneLeaf} from '@deslop/components/model'
import {Layout, ListDetail} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {DuoDisplay, Hinge} from '@deslop/components/native/duo'
import {expoUi, hosted, systemRow} from '@deslop/components/native/expo-ui'
import {Row} from '@deslop/components/native/swipe'
import {NativeTheme, nativeColor, nativeStyles} from '@deslop/components/native/theme'
import {colors, hues, palettes, styles} from '@deslop/components/styles'

import type {TripsScreen} from '#app'
import {Workspace, bookingAction, bookingSheet} from '#view'

import {bookingText} from '#capture/view.ts'
import {FlightId, bookingInstructions} from '#flights/contract.ts'
import {importButton} from '#flights/screen.ts'
import {TripsRoute, flightRoute} from '#itinerary/contract.ts'
import {MARK, flightRail, type TripsUi} from '#itinerary/view.ts'

type H = Native.H<never>
type Content = PaneLeaf<Native.NoTextInput<never>>
type Screen = ReturnType<typeof Layout<never, never>> | View.Child<never>

const system = expoUi(expoUiPackage.version)

export function nativeWorkspace(host: Native.H<never>, workspace: TripsScreen, appOrigin: string) {
	return NativeTheme(host, appearance => {
		const themedStyles = nativeStyles(appearance)
		const components = nativeComponents<never>({hue: hues.trips, scheme: appearance})
		const accent = palettes[appearance].accent.trips
		const tracker = workspace.tracker
		function board(h: H, options: ListOptions<Content>) {
			return ListDetail<never, never>(h, flightRail(options), appearance, system, {
				accent,
				duoArtwork: MARK,
				hideInitialPlaceholder: workspace.hideInitialPlaceholder,
				...(options.list.empty !== undefined &&
					options.list.state.state === 'ready' && {
						duoWholeListEmpty: workspace.paste(
							system
								.Unavailable<never>()
								.prop('title', 'No bookings yet')
								.prop('systemImage', 'ticket')
								.prop('modifiers', [{$type: 'contentShape', shape: 'rectangle'}, {$type: 'onTapGesture'}]),
							'globalEvent'
						)
					}),
				...(options.sheet?.open !== true &&
					workspace.board !== undefined &&
					Schema.is(FlightId)(options.selection.id) && {
						handoff: {
							title: workspace.board.title,
							url: appOrigin + TripsRoute.print(flightRoute(options.selection.id))
						}
					}),
				...(tracker.enabled && options.list.state.state !== 'loading' && {refresh: tracker}),
				scrollRows: true
			})
		}
		return DuoDisplay(host, {
			view: pose =>
				host.view.style({flex: 1}).children(
					Hinge<never>(system, pose),
					Workspace<H, Content, Screen>(host, workspace, {
						...components,
						booking: (h, screen) => ({
							...bookingSheet<Content>(
								screen,
								[
									bookingText(h, system, screen),
									components.caption(h, bookingInstructions),
									components.button(h, {
										disabled: screen.pending,
										label: 'Choose an image or PDF',
										press: screen.choose
									}),
									...Array.fromOption(
										Option.map(Option.fromUndefinedOr(screen.error), text => components.notice(h, text))
									)
								],
								[components.button(h, {disabled: screen.pending, label: 'Cancel', press: screen.cancel})]
							),
							height: 0.6,
							toolbar: {
								actions: [
									{
										disabled: screen.submitDisabled,
										id: 'import',
										label: importButton(screen.retryImport, bookingAction(screen.pending)),
										symbol: 'checkmark'
									}
								],
								choose: (el, event) => screen.submit(el, event)
							}
						}),
						compact: pose.display === 'inner' && !pose.halfOpen,
						layout: (h, options) => Layout<never, never>(h, options, appearance, accent),
						listDetail: board,
						mark: (_h, source, size) =>
							system
								.Host<never>()
								.style({height: size, width: size})
								.prop('accessibilityElementsHidden', true)
								.children(
									system.sourceImage<never>(
										source,
										[
											{$type: 'aspectRatio', contentMode: 'fit'},
											{$type: 'foregroundStyle', style: {color: palettes[appearance].secondary, type: 'color'}}
										],
										true
									)
								),
						posture: (_h, pass) => pass,
						row: (h, row) => {
							if (row.status === undefined) return components.row(h, row)
							return systemRow(
								h,
								system,
								system
									.Column<never>()
									.prop('alignment', 'leading')
									.prop('spacing', 0)
									.children(
										Row(h, row, accent, appearance, 'list'),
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
						},
						stage: (h, options, report) => {
							const alert = report ?? tracker.notice
							const message = alert ?? workspace.importNotice
							return h.view.style({flex: 1}).children(
								board(h, options),
								message !== undefined &&
									h.text
										.style({
											...themedStyles.body,
											backgroundColor: themedStyles.control.backgroundColor,
											bottom: 16,
											left: 16,
											...(tracker.notice !== undefined && {maxWidth: '90%'}),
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
						},
						strip: (h, strip) =>
							system
								.Host<never>()
								.prop('matchContentsVertical', true)
								.children(
									system
										.Column<never>()
										.prop('spacing', 8)
										.children(
											system
												.Stack<never>()
												.prop('alignment', 'center')
												.prop('spacing', 6)
												.children(
													system
														.Column<never>()
														.prop('alignment', 'leading')
														.children(Array.map(strip.start, content => hosted(h, system, content))),
													system.Spacer<never>(),
													strip.centre !== undefined && hosted(h, system, strip.centre),
													strip.centre !== undefined && system.Spacer<never>(),
													system
														.Column<never>()
														.prop('alignment', 'trailing')
														.children(Array.map(strip.end, content => hosted(h, system, content)))
												),
											system.Spacer<never>().prop('modifiers', [
												{$type: 'frame', height: 1, maxWidth: 10_000},
												{$type: 'background', style: {color: nativeColor(appearance, colors.rule), type: 'color'}}
											])
										)
								)
					} satisfies TripsUi<H, Content, Screen>)
				)
		})
	})
}
