import {Native, NativeApp} from '@effect/ui-native'

import {Array, Boolean, Effect, Function, Layer, Option, Predicate, Queue, Schema, Stream, String} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {Router} from 'effect/ui'
import type {View} from 'effect/ui'
import {
	addNotificationResponseReceivedListener,
	addPushTokenListener,
	clearLastNotificationResponse,
	getDevicePushTokenAsync,
	getLastNotificationResponse,
	requestPermissionsAsync
} from 'expo-notifications'
import type {NotificationResponse} from 'expo-notifications'

import type {SparklineOptions} from '@deslop/components/components'
import {paneChildren} from '@deslop/components/model'
import type {PaneLeaf} from '@deslop/components/model'
import {ListDetail} from '@deslop/components/native'
import {Sparkline} from '@deslop/components/native/chart'
import {nativeComponents} from '@deslop/components/native/components'
import {expoUi, hosted, systemRow} from '@deslop/components/native/expo-ui'
import {ListFilter} from '@deslop/components/native/list-filter'
import {systemText} from '@deslop/components/native/recycled'
import {Row} from '@deslop/components/native/swipe'
import {NativeTheme, nativeColor, nativeStyles} from '@deslop/components/native/theme'
import type {Scheme} from '@deslop/components/styles'
import {colors, hues, palettes} from '@deslop/components/styles'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {DeployApp} from '#app'
import {DeployRoute, isDetail, layerDeploy} from '#reads'
import {Workspace} from '#view'
import type {DeployUi} from '#view'

import {ItemId} from '#inventory/contract.ts'
import {filteredInventory, listRows} from '#inventory/view.ts'
import {DeployError} from '#machine/contract.ts'
import {MACHINE} from '#machine/screen.ts'
import {NotificationPhone} from '#push/screen.ts'

type Token = typeof Token.Type
const Token = Schema.Struct({data: Schema.String, type: Schema.Literal('ios')})
type Payload = typeof Payload.Type
const Payload = Schema.Struct({item: ItemId})

function listen(register: () => {remove: () => void}) {
	return Effect.acquireRelease(Effect.sync(register), subscription => Effect.sync(() => subscription.remove()))
}

const notificationPhone = Layer.succeed(NotificationPhone, {
	taps: Stream.callback<ItemId>(
		Effect.fnUntraced(function* (queue) {
			function tap(response: NotificationResponse) {
				const target = Option.getOrUndefined(
					Schema.decodeUnknownOption(Payload)(response.notification.request.content.data)
				)
				if (target === undefined) return
				clearLastNotificationResponse()
				Queue.offerUnsafe(queue, target.item)
			}
			yield* listen(() => addNotificationResponseReceivedListener(tap))
			const last = getLastNotificationResponse()
			if (last !== null) tap(last)
		})
	),
	tokens: Stream.callback<{value: string}>(
		Effect.fnUntraced(function* (queue) {
			const permission = Option.getOrUndefined(
				yield* Effect.option(
					Effect.tryPromise({
						catch: cause => DeployError.make({cause, message: 'Notification permission could not be read'}),
						try: () => requestPermissionsAsync()
					})
				)
			)
			if (permission?.granted !== true) return
			function record(reply: unknown) {
				const device = Option.getOrUndefined(Schema.decodeUnknownOption(Token)(reply))
				if (device !== undefined) Queue.offerUnsafe(queue, {value: device.data})
			}
			yield* listen(() => addPushTokenListener(record))
			yield* Effect.tap(
				Effect.option(
					Effect.tryPromise({
						catch: cause => DeployError.make({cause, message: 'Notification token could not be read'}),
						try: () => getDevicePushTokenAsync()
					})
				),
				result => Effect.sync(() => Option.map(result, record))
			)
		})
	)
})

const system = expoUi(expoUiPackage.version)

function trend(h: Native.H<never>, options: SparklineOptions, scheme: Scheme, width: number, height: number) {
	return hosted(
		h,
		system,
		Sparkline(h, {...options, hue: 'deploy'}, scheme).style({height, overflow: 'hidden', width}),
		width
	)
}

const App = DeployApp(Native.vocabulary, (h, screen) =>
	NativeTheme(h, scheme => {
		const components = nativeComponents<never>({hue: hues.deploy, scheme, system})
		const drawing: DeployUi<Native.H<never>, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>> = {
			...components,
			detailStatus: true,
			listDetail: (host, options) => {
				const detail = Option.getOrUndefined(
					Option.map(Option.fromUndefinedOr(options.detail), panel => {
						if (panel.heading === undefined || panel.state.state === 'failed' || panel.state.state === 'loading') {
							return panel
						}
						return {
							...panel,
							content: [
								system
									.Stack<never>()
									.prop('spacing', 12)
									.children(
										panel.heading.leading !== undefined && hosted(host, system, panel.heading.leading, 44),
										system
											.Column<never>()
											.prop('alignment', 'leading')
											.children(
												systemText<never>(system, panel.heading.title, 'title2'),
												panel.heading.subtitle !== undefined &&
													systemText<never>(system, panel.heading.subtitle, 'subheadline')
											),
										system.Spacer<never>(),
										panel.heading.badge !== undefined && hosted(host, system, panel.heading.badge)
									),
								...paneChildren(panel.content)
							],
							heading: undefined
						}
					})
				)
				return ListFilter(host, {
					key: 'inventory-filter',
					view: filter =>
						ListDetail(
							host,
							{
								...options,
								detail,
								list: {
									...options.list,
									leading: undefined,
									rows: (active, _wide, roomy) =>
										listRows<Native.H<never>, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>>(
											host,
											filteredInventory(screen, filter.matches),
											active,
											roomy,
											{
												...drawing,
												metric: (nativeHost, value) => {
													const [memory, cpu] = String.split(value.value, '\n')
													if (cpu === undefined) return components.metric(nativeHost, value)
													return system.Stack<never>().children(
														value.wide === true &&
															value.trend !== undefined &&
															trend(nativeHost, value.trend, scheme, 54, 28),
														system
															.Column<never>()
															.prop('alignment', 'trailing')
															.children(
																systemText<never>(system, memory, 'subheadline'),
																system
																	.Text<never>()
																	.prop('text', cpu)
																	.prop('modifiers', [
																		{$type: 'font', textStyle: 'caption', weight: 'semibold'},
																		{$type: 'padding', horizontal: 6, vertical: 2},
																		{
																			$type: 'background',
																			shape: 'capsule',
																			style: {color: `${palettes[scheme].accent.deploy}22`, type: 'color'}
																		}
																	])
															)
													)
												},
												notice: (_nativeHost, text) =>
													system.Unavailable<never>().prop('title', text).prop('systemImage', 'tray'),
												row: (nativeHost, row) =>
													systemRow(
														nativeHost,
														system,
														Boolean.match(row.item.id === MACHINE && screen.machine !== undefined, {
															onFalse: () => Row(nativeHost, row, palettes[scheme].accent.deploy, scheme, 'list'),
															onTrue: () =>
																system.Stack<never>().children(
																	system
																		.Column<never>()
																		.prop('alignment', 'leading')
																		.children(
																			systemText<never>(system, row.item.title, 'subheadline'),
																			system
																				.Stack<never>()
																				.prop('alignment', 'firstTextBaseline')
																				.prop('spacing', 4)
																				.children(
																					systemText<never>(system, row.item.trailing ?? '—', 'largeTitle'),
																					systemText<never>(system, 'CPU', 'caption')
																				),
																			systemText<never>(system, row.item.line, 'caption')
																		),
																	system.Spacer<never>(),
																	screen.machine !== undefined &&
																		trend(
																			nativeHost,
																			{
																				duration: screen.duration,
																				hue: 'deploy',
																				now: screen.now,
																				readings: screen.machine.readings
																			},
																			scheme,
																			Boolean.match(roomy, {
																				onFalse: Function.constant(72),
																				onTrue: Function.constant(138)
																			}),
																			48
																		)
																)
														}),
														row,
														true
													).key(row.item.id),
												section: (_host, title, content) =>
													system.Section<never>().prop('title', title).children(content),
												view: (_host, view, children) =>
													system
														.Slot<never>()
														.key(view.key ?? 'section')
														.prop('name', 'content')
														.children(...children)
											}
										),
									top: undefined
								},
								search: {...filter, label: 'Search'}
							},
							scheme,
							system,
							{
								accent: palettes[scheme].accent.deploy,
								duo: true,
								hideInitialPlaceholder: screen.hideInitialPlaceholder,
								rememberDetailScroll: true
							}
						)
				})
			},
			rangeControl: () =>
				screen
					.choose(
						system
							.Picker<never>()
							.prop('label', 'Range')
							.prop('selection', screen.range)
							.prop('modifiers', [{$type: 'pickerStyle', style: 'segmented'}]),
						'selectionChange',
						event => {
							if (Predicate.hasProperty(event, 'selection') && Schema.is(TimeFrame)(event.selection)) {
								return event.selection
							}
							return undefined
						},
						true
					)
					.children(
						system
							.Slot<never>()
							.prop('name', 'content')
							.children(
								Array.map(TimeFrame.literals, range =>
									systemText<never>(system, range, 'body').prop('modifiers', [{$type: 'tag', tag: range}])
								)
							)
					),
			row: (host, row) => {
				if (row.actions === undefined) return components.row(host, row)
				return systemRow(host, system, Row(host, row, palettes[scheme].accent.deploy, scheme, 'menu'), row, false).key(
					row.item.id
				)
			},
			site: (host, site, open) => {
				const styles = nativeStyles(scheme)
				return host.view
					.key(site.id)
					.style(styles.titleLine)
					.children(
						site.status !== undefined &&
							host.view.style({...styles.dot, backgroundColor: nativeColor(scheme, colors[site.status])}),
						Option.match(Option.fromUndefinedOr(site.url), {
							onNone: () => host.text.style(styles.body).children(site.label),
							onSome: url => components.button(host, {label: site.label, press: open(url)})
						}),
						site.line !== undefined && host.text.style({...styles.line, flexShrink: 1}).children(site.line)
					)
			},
			skeleton: host => (!screen.hideInitialPlaceholder || screen.interactiveHistory) && components.skeleton(host)
		}
		return Workspace(h, {...screen, selection: {...screen.selection, select: screen.selectNative}}, drawing)
	})
)

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(DeployRoute)),
		Layer.provideMerge(
			layerDeploy,
			Layer.merge(
				notificationPhone,
				layerIPhoneShell({keepView: true, name: 'deploy', replace: isDetail, route: DeployRoute})
			)
		)
	)
)
