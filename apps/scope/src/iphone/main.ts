import 'react-native/Libraries/Core/setUpXHR'

import {Native, NativeApp} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Array, Boolean, Effect, Function, Layer, Option, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {Router} from 'effect/ui'
import type {View} from 'effect/ui'
import Clipboard from 'react-native/Libraries/Components/Clipboard/Clipboard'
import Dimensions from 'react-native/Libraries/Utilities/Dimensions'

import {paneChildren} from '@deslop/components/model'
import type {PaneLeaf} from '@deslop/components/model'
import {ListDetail} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {DuoDisplay, Hinge} from '@deslop/components/native/duo'
import {expoUi, hosted} from '@deslop/components/native/expo-ui'
import {NativeImage} from '@deslop/components/native/host'
import {systemText} from '@deslop/components/native/recycled'
import {symbols} from '@deslop/components/native/symbols.gen'
import {NativeTheme, nativeColor, nativeStyle} from '@deslop/components/native/theme'
import {colors, hues} from '@deslop/components/styles'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import {scopeApp} from '#app'
import {CopyTrace, ScopeRoute, layerScope, levelOf} from '#reads'
import {Workspace} from '#view'
import type {ScopeUi} from '#view'

import {SourceBrowser} from '#search/screen.ts'
import {TelemetryError, locatorOf, spanKey} from '#telemetry/contract.ts'
import type {Chart} from '#traces/screen.ts'
import {BAR, BAR_FILL, LANE, SCALE} from '#traces/screen.ts'

const system = expoUi(expoUiPackage.version)

const App = scopeApp(true)(Native.vocabulary, (h, workspace) =>
	NativeTheme(h, scheme =>
		SourceBrowser(h, {
			key: `source:${workspace.source ?? ''}:${workspace.range}`,
			props: {app: workspace.source, range: workspace.range},
			view: filter => {
				const ring = nativeColor(scheme, colors.accent.scope)

				const drawing: ScopeUi<Native.H<never>, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>> = {
					...nativeComponents<never>({hue: hues.scope, scheme}),
					chart: (_host, screen, chart) => {
						const ink = nativeColor(scheme, colors.ink)
						const font = {$type: 'font', design: 'monospaced', size: SCALE}
						const bars = Array.map(chart.bars, bar => {
							const fill = Boolean.match(bar.failed, {
								onFalse: Function.constant(BAR_FILL),
								onTrue: () => nativeColor(scheme, colors.error)
							})
							const name = system
								.Text<never>()
								.prop('text', bar.label)
								.prop('modifiers', [
									font,
									{$type: 'lineLimit', limit: 1},
									{
										$type: 'foregroundStyle',
										style: {
											color: Boolean.match(bar.place === 'inside', {
												onFalse: () => ink,
												onTrue: Function.constant('#ffffff')
											}),
											type: 'color'
										}
									}
								])
							const stroke = {
								$type: 'strokeBorder',
								content: {color: ring, type: 'color'},
								cornerRadius: 4,
								shape: 'roundedRectangle',
								style: {lineWidth: 3}
							}
							const inner = system
								.Overlay<never>()
								.prop('alignment', 'leading')
								.prop('modifiers', [
									{$type: 'frame', alignment: 'leading', height: BAR, width: bar.bar},
									{
										$type: 'background',
										cornerRadius: 4,
										shape: 'roundedRectangle',
										style: {color: fill, type: 'color'}
									},
									...Boolean.match(workspace.inspecting && bar.selected, {
										onFalse: Array.empty,
										onTrue: () => [stroke]
									}),
									{$type: 'offset', x: bar.left - bar.hit.left, y: 0}
								])
								.children(bar.place === 'inside' && name)
							return screen
								.selectSpan(system.Button<never>(), 'buttonPress', locatorOf(bar.span))
								.key(spanKey(bar.span))
								.prop('modifiers', [
									{$type: 'buttonStyle', style: 'plain'},
									{$type: 'accessibilityLabel', label: bar.description},
									{$type: 'offset', x: bar.hit.left, y: bar.lane * LANE}
								])
								.children(
									system
										.Overlay<never>()
										.prop('alignment', 'leading')
										.prop('modifiers', [
											{$type: 'frame', alignment: 'leading', height: BAR, width: bar.hit.width},
											{$type: 'contentShape', shape: 'rectangle'}
										])
										.children(
											inner,
											bar.place !== 'inside' &&
												system
													.Group<never>()
													.prop('modifiers', [
														{
															$type: 'offset',
															x: Boolean.match(bar.place === 'before', {
																onFalse: () => bar.left - bar.hit.left + bar.bar + 4,
																onTrue: () => bar.left - bar.hit.left - bar.labelWidth - 4
															}),
															y: 0
														}
													])
													.children(name)
										)
								)
						})
						return system
							.Column<never>()
							.prop('alignment', 'leading')
							.prop('spacing', 6)
							.prop('modifiers', [{$type: 'padding', vertical: 12}])
							.children(
								system.Stack<never>().children(
									pipe(
										chart.ticks,
										Array.filter((_tick, i) => i % 2 === 0 || chart.width >= 400),
										Array.flatMap((tick, i) => [
											i > 0 && system.Spacer<never>(),
											system.Text<never>().prop('text', tick.label).prop('modifiers', [font])
										])
									)
								),
								screen
									.resize(
										system
											.Overlay<never>()
											.prop('alignment', 'topLeading')
											.prop('modifiers', [
												{$type: 'frame', alignment: 'topLeading', maxWidth: 10_000, minWidth: 0},
												{$type: 'frame', alignment: 'topLeading', height: chart.height},
												{$type: 'onGeometryChange'}
											]),
										'globalEvent'
									)
									.children(bars)
							)
					},
					chevron: () =>
						NativeImage<never>()
							.style({height: 14, width: 14})
							.prop('resizeMode', 'contain')
							.prop('source', [{height: 14, scale: 1, uri: symbols['chevron.down'], width: 14}])
							.prop('tintColor', nativeColor(scheme, colors.secondary)),
					code: {fontFamily: 'ui-monospace'},
					entry: (_h, _id, _title, row) => row,
					hideColdTrace: workspace.hideInitialPlaceholder && !workspace.interactiveTrace,
					link: (host, screen, field, style) =>
						Pressable(host, {
							element: screen.openLink(screen.openLink(host.view, 'accessibilityTap', field.url), 'press', field.url),
							props: {pressedStyle: {opacity: 0.68}}
						})
							.prop('accessible', true)
							.prop('accessibilityRole', 'link')
							.children(
								host.text.style({...nativeStyle(scheme, style), textDecorationLine: 'underline'}).children(field.value)
							),
					listDetail: (host, options) =>
						DuoDisplay(host, {
							key: 'inspector-pose',
							view: pose => {
								const selected = Boolean.match(workspace.inspecting && workspace.detail.state === 'ready', {
									onFalse: Option.none<Chart['bars'][number]>,
									onTrue: () => Array.findFirst(workspace.detail.chart?.bars ?? [], bar => bar.selected)
								})
								const body = paneChildren(options.detail?.content)
								const inspected = [
									system
										.Stack<never>()
										.prop('modifiers', [
											{$type: 'padding', all: 10},
											{
												$type: 'strokeBorder',
												content: {color: ring, type: 'color'},
												cornerRadius: 8,
												shape: 'roundedRectangle',
												style: {lineWidth: 3}
											}
										])
										.children(
											system
												.Column<never>()
												.prop('alignment', 'leading')
												.children(
													systemText<never>(
														system,
														Option.match(selected, {onNone: Function.constant('Span'), onSome: bar => bar.span.name}),
														'headline'
													),
													workspace.detail.state === 'ready' &&
														Option.match(workspace.detail.span, {
															onNone: Function.constUndefined,
															onSome: span =>
																systemText<never>(system, `${span.row.line} · ${span.row.trailing}`, 'subheadline')
														})
												),
											system.Spacer<never>(),
											workspace.selection.back(
												system
													.Button<never>()
													.prop('label', 'Close span')
													.prop('systemImage', 'xmark')
													.prop('modifiers', [{$type: 'labelStyle', style: 'iconOnly'}]),
												'buttonPress'
											)
										),
									...paneChildren(options.detail?.rail?.content)
								]
								const column = Option.isSome(selected) && pose.display === 'inner'
								const presented = Option.filter(selected, () => !column)
								const clearance = Array.fromOption(
									Option.map(presented, () =>
										system
											.Spacer<never>()
											.prop('modifiers', [{$type: 'frame', height: Dimensions.get('window').height * 0.55}])
									)
								)
								const scroll = Option.map(presented, bar => ({key: spanKey(bar.span), y: bar.lane * LANE}))
								return host.view
									.style({flex: 1})
									.children(
										Hinge<never>(system, pose),
										ListDetail(
											host,
											{
												...options,
												detail: Option.getOrUndefined(
													Option.map(Option.fromUndefinedOr(options.detail), panel => ({
														...panel,
														content: Boolean.match(column, {
															onFalse: () => [...body, ...clearance],
															onTrue: () => inspected
														})
													}))
												),
												list: Boolean.match(column, {
													onFalse: () => ({
														...options.list,
														leading: undefined,
														search: {...filter, cancel: filter.clear, label: 'Search', placeholder: filter.label}
													}),
													onTrue: () => ({
														...options.list,
														leading: undefined,
														rows: () => body,
														title: '',
														toolbar: undefined,
														top: undefined
													})
												}),
												sheet: Option.match(presented, {
													onNone: () => options.sheet,
													onSome: () => ({
														body: inspected,
														dismiss: workspace.selection.back,
														height: 0.55,
														label: 'Span',
														open: true
													})
												})
											},
											scheme,
											system,
											{
												accent: ring,
												duo: true,
												duoMenu: 'traces',
												hideInitialPlaceholder: workspace.hideInitialPlaceholder && !workspace.interactiveRange,
												rememberDetailScroll: true,
												reveal: Option.getOrUndefined(scroll),
												scrollRows: true
											}
										)
									)
							}
						}),
					listSection: (host, key, title, rows) =>
						system
							.Section<never>()
							.key(key)
							.prop('title', title)
							.children(
								system
									.Slot<never>()
									.prop('name', 'content')
									.children(Array.map(rows, row => hosted(host, system, row)))
							),
					operationColumns: (_h, count, latency, heading) => {
						const font = Boolean.match(heading === undefined, {
							onFalse: Function.constant('caption'),
							onTrue: Function.constant('subheadline')
						})
						return system
							.Stack<never>()
							.prop('spacing', 8)
							.children(
								heading !== undefined && systemText<never>(system, heading, font),
								heading !== undefined && system.Spacer<never>(),
								systemText<never>(system, count, font),
								system
									.Text<never>()
									.prop('text', latency)
									.prop('modifiers', [
										{$type: 'font', textStyle: font},
										{$type: 'frame', alignment: 'trailing', minWidth: 52}
									])
							)
					}
				}
				// In the compact trace the range travels with the detail; beside the operations it belongs to their list.
				const ranges = Array.filter(workspace.detailToolbar, action => action.id === 'ranges')
				return Workspace(
					h,
					{
						...workspace,
						detailToolbar: Array.map(workspace.detailToolbar, action => {
							if (action.id === 'ranges') return {...action, repeatsList: true}
							return action
						}),
						toolbar: {...workspace.toolbar, actions: [...workspace.toolbar.actions, ...ranges]}
					},
					drawing,
					filter
				)
			}
		})
	)
)

const clipboard = CopyTrace.toLayer(request =>
	Effect.try({
		catch: cause => TelemetryError.make({cause, message: 'Couldn’t copy trace link'}),
		try: () => Clipboard.setString(new URL(request.path, iphoneOrigins('scope').appOrigin).href)
	})
)

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(ScopeRoute)),
		Layer.provideMerge(
			layerScope,
			Layer.merge(
				clipboard,
				layerIPhoneShell({
					keepView: true,
					name: 'scope',
					replace: route => levelOf(route.search) > 0,
					route: ScopeRoute
				})
			)
		)
	)
)
