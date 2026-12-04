import 'react-native/Libraries/Core/setUpXHR'

import {Native, NativeApp} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Array, Boolean, Effect, Function, Layer, Option} from 'effect'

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
import {expoUi, hosted, neutralTint} from '@deslop/components/native/expo-ui'
import {NativeImage} from '@deslop/components/native/host'
import {systemText} from '@deslop/components/native/recycled'
import {symbols} from '@deslop/components/native/symbols.gen'
import {NativeTheme, nativeColor, nativeStyle} from '@deslop/components/native/theme'
import {colors, hues} from '@deslop/components/styles'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {scopeApp} from '#app'
import {CopyTrace, ScopeRoute, layerScope, levelOf} from '#reads'
import {Workspace} from '#view'
import type {ScopeUi} from '#view'

import {MARKS, sourceFilters, sourceMark} from '#operations/view.ts'
import {SourceBrowser} from '#search/screen.ts'
import {TelemetryError, spanKey} from '#telemetry/contract.ts'
import type {TraceSpan} from '#telemetry/contract.ts'
import {timelineOf} from '#traces/screen.ts'
import {timelineOffset, timelineView} from '#traces/view.ts'

const system = expoUi(expoUiPackage.version)

const App = scopeApp(true)(Native.vocabulary, (h, workspace) =>
	NativeTheme(h, scheme =>
		DuoDisplay(h, {
			key: 'inspector-pose',
			view: pose =>
				SourceBrowser(h, {
					key: `source:${workspace.directorySource ?? ''}:${workspace.range}`,
					props: {app: workspace.directorySource, range: workspace.range},
					view: filter => {
						const ring = nativeColor(scheme, colors.outline)
						const chart = Boolean.match(workspace.detail.state === 'ready', {
							onFalse: Function.constUndefined,
							onTrue: () => workspace.detail.chart
						})
						const flat = pose.display === 'inner' && !pose.halfOpen
						const timeline = Option.match(Option.fromUndefinedOr(chart), {
							onNone: Array.empty,
							onSome: value => timelineOf(value.spans, value.duration, flat)
						})
						const selected = Boolean.match(workspace.inspecting, {
							onFalse: Option.none<TraceSpan>,
							onTrue: () => Array.findFirst(chart?.spans ?? [], span => spanKey(span) === chart?.active)
						})

						const drawing: ScopeUi<Native.H<never>, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>> = {
							...nativeComponents<never>({hue: hues.scope, scheme}),
							button: (_host, options) =>
								options
									.press(system.Button<never>(), 'buttonPress')
									.key(options.key ?? options.label)
									.prop('label', options.label)
									.prop(
										'buttonRole',
										Boolean.match(options.destructive === true, {
											onFalse: Function.constUndefined,
											onTrue: Function.constant('destructive')
										})
									)
									.prop('modifiers', [
										{$type: 'buttonStyle', style: 'glass'},
										{$type: 'disabled', disabled: options.disabled === true},
										{$type: 'accessibilityLabel', label: options.description ?? options.label},
										neutralTint
									]),
							chart: (_host, screen, layout) => timelineView(system, screen, scheme, timeline, layout, flat),
							chevron: () =>
								NativeImage<never>()
									.style({height: 14, width: 14})
									.prop('resizeMode', 'contain')
									.prop('source', [{height: 14, scale: 1, uri: symbols['chevron.down'], width: 14}])
									.prop('tintColor', nativeColor(scheme, colors.secondary)),
							code: {fontFamily: 'ui-monospace'},
							entry: (_h, _id, _title, row) => row,
							flat,
							hideColdTrace: workspace.hideInitialPlaceholder && !workspace.interactiveTrace,
							link: (host, screen, field, style) =>
								Pressable(host, {
									element: screen.openLink(
										screen.openLink(host.view, 'accessibilityTap', field.url),
										'press',
										field.url
									),
									props: {pressedStyle: {opacity: 0.68}}
								})
									.prop('accessible', true)
									.prop('accessibilityRole', 'link')
									.children(
										host.text
											.style({...nativeStyle(scheme, style), textDecorationLine: 'underline'})
											.children(field.value)
									),
							listDetail: (host, options) => {
								const waterfall = paneChildren(options.detail?.content)
								const body = Boolean.match(workspace.detail.state === 'ready', {
									onFalse: () => [
										system
											.Column<never>()
											.prop('modifiers', [{$type: 'containerRelativeFrame', axes: 'vertical'}])
											.children(Array.map(waterfall, part => hosted(host, system, part)))
									],
									onTrue: () => waterfall
								})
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
														Option.match(selected, {onNone: Function.constant('Span'), onSome: span => span.name}),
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
													.prop('modifiers', [{$type: 'labelStyle', style: 'iconOnly'}, neutralTint]),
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
								const scroll = Option.map(presented, bar => ({key: spanKey(bar), y: timelineOffset(timeline, bar)}))
								return host.view.style({flex: 1}).children(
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
											duo: true,
											duoArtwork: MARKS.scope,
											duoListContent: {
												rows: Boolean.match(column, {onFalse: () => options.list.rows, onTrue: () => () => body})
											},
											...(!column && {
												duoListFooter: system
													.Scroll<never>()
													.prop('axes', 'horizontal')
													.prop('modifiers', [{$type: 'scrollIndicators', visibility: 'hidden'}])
													.children(
														system
															.Stack<never>()
															.prop('spacing', 6)
															.prop('modifiers', [{$type: 'padding', horizontal: 8, vertical: 4}, neutralTint])
															.children(
																Array.map(sourceFilters(workspace), app => {
																	const mark = sourceMark(app.name)
																	return workspace
																		.pickApp(system.Button<never>(), 'buttonPress', app.id)
																		.key(app.id)
																		.prop('modifiers', [
																			{
																				$type: 'buttonStyle',
																				style: Boolean.match(app.active, {
																					onFalse: Function.constant('glass'),
																					onTrue: Function.constant('glassProminent')
																				})
																			},
																			{$type: 'accessibilityLabel', label: app.name},
																			...Boolean.match(app.active, {
																				onFalse: Array.empty,
																				onTrue: () => [{$type: 'accessibilityAddTraits', traits: ['isSelected']}]
																			}),
																			neutralTint
																		])
																		.children(
																			Boolean.match(mark === undefined, {
																				onFalse: () =>
																					system.sourceImage<never>(mark ?? '', [
																						{$type: 'aspectRatio', contentMode: 'fit'},
																						{$type: 'frame', height: 19, width: 19}
																					]),
																				onTrue: () => systemText<never>(system, app.name, 'caption')
																			})
																		)
																}),
																filter.changeMode(
																	system
																		.Button<never>()
																		.prop(
																			'label',
																			Boolean.match(filter.logs, {
																				onFalse: Function.constant('Logs'),
																				onTrue: Function.constant('Operations')
																			})
																		)
																		.prop('modifiers', [{$type: 'buttonStyle', style: 'glass'}, neutralTint]),
																	'buttonPress',
																	!filter.logs
																)
															)
													)
											}),
											duoMenu: 'traces',
											hideInitialPlaceholder: workspace.hideInitialPlaceholder && !workspace.interactiveRange,
											rememberDetailScroll: true,
											reveal: Option.getOrUndefined(scroll),
											scrollRows: true
										}
									)
								)
							},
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
						const ranges = Array.filter(workspace.detailToolbar, action => action.id === 'ranges')
						const edge = Array.map(TimeFrame.literals, frame => ({
							id: `range:${frame}`,
							label: frame,
							nativeText: frame,
							selected: frame === workspace.range
						}))
						return Workspace(
							h,
							{
								...workspace,
								detailToolbar: Boolean.match(flat, {
									onFalse: () =>
										Array.map(workspace.detailToolbar, action => {
											if (action.id === 'ranges') return {...action, repeatsList: true}
											return action
										}),
									onTrue: () => Array.filter(workspace.detailToolbar, action => action.id !== 'ranges')
								}),
								toolbar: {
									...workspace.toolbar,
									actions: Boolean.match(flat, {
										onFalse: () => [...workspace.toolbar.actions, ...ranges],
										onTrue: () => [
											...edge,
											...Array.filter(workspace.toolbar.actions, action => action.id !== 'ranges')
										]
									})
								}
							},
							drawing,
							filter
						)
					}
				})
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
