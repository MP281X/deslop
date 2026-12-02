import 'react-native/Libraries/Core/setUpXHR'

import {Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {Native, NativeApp} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Array, Boolean, Effect, Function, Layer, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import Clipboard from 'react-native/Libraries/Components/Clipboard/Clipboard'
import Dimensions from 'react-native/Libraries/Utilities/Dimensions'

import type {PaneLeaf} from '@deslop/components/model'
import {ListDetail} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {expoUi} from '@deslop/components/native/expo-ui'
import {NativeImage} from '@deslop/components/native/host'
import {symbols} from '@deslop/components/native/symbols.gen'
import {NativeTheme, nativeColor, nativeStyle} from '@deslop/components/native/theme'
import {colors, hues} from '@deslop/components/styles'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import {scopeApp} from '#app'
import {CopyTrace, ScopeRoute, layerScope, levelOf} from '#reads'
import {Workspace} from '#view'
import type {ScopeUi} from '#view'

import {TelemetryError, locatorOf, spanKey} from '#telemetry/contract.ts'
import {BAR, BAR_FILL, LANE, SCALE} from '#traces/screen.ts'

const SCALE_STYLE = {
	fontFamily: 'ui-monospace',
	fontSize: SCALE,
	fontVariant: ['tabular-nums'],
	lineHeight: 16
} as const satisfies Native.TextStyle

const system = expoUi(expoUiPackage.version)

const App = scopeApp(true)(Native.vocabulary, (h, workspace) =>
	NativeTheme(h, scheme => {
		const drawing: ScopeUi<Native.H<never>, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>> = {
			...nativeComponents<never>({hue: hues.scope, scheme}),
			chart: (host, screen, chart) => {
				const ink = nativeColor(scheme, colors.ink)
				const canvas = nativeColor(scheme, colors.canvas)
				const error = nativeColor(scheme, colors.error)
				const fill = Boolean.match(scheme === 'light', {
					onFalse: Function.constant(BAR_FILL),
					onTrue: () => nativeColor(scheme, colors.accent.scope)
				})
				const axis = {...SCALE_STYLE, color: nativeColor(scheme, colors.quiet)}
				return host.view.style({gap: 3, paddingBlock: 12, paddingInline: 14}).children(
					host.view
						.style({flexDirection: 'row', justifyContent: 'space-between', paddingTop: 3})
						.prop('accessibilityElementsHidden', true)
						.children(
							pipe(
								chart.ticks,
								Array.filter((_tick, index) => index % 2 === 0 || Dimensions.get('window').width >= 600),
								Array.map(tick =>
									host.text.key(`${tick.ratio}`).style(axis).prop('numberOfLines', 1).children(tick.label)
								)
							)
						),
					screen
						.resize(host.view, 'layout')
						.style({height: chart.height, position: 'relative'})
						.prop('accessibilityLabel', 'Spans')
						.children(
							Array.map(chart.bars, bar => {
								const label = Boolean.match(bar.failed || scheme === 'light', {
									onFalse: Function.constant(ink),
									onTrue: Function.constant(canvas)
								})
								return Pressable(host, {
									element: screen.selectSpan(
										screen.selectSpan(host.view, 'accessibilityTap', locatorOf(bar.span)),
										'press',
										locatorOf(bar.span)
									),
									props: {pressedStyle: {opacity: 0.68}}
								})
									.key(spanKey(bar.span))
									.prop('accessible', true)
									.prop('accessibilityRole', 'button')
									.prop('accessibilityLabel', bar.description)
									.prop('accessibilityState', {selected: bar.selected})
									.style({
										height: BAR,
										left: bar.hit.left,
										position: 'absolute',
										top: bar.lane * LANE,
										width: bar.hit.width
									})
									.children(
										host.view
											.style({
												alignItems: 'flex-start',
												backgroundColor: Boolean.match(bar.failed, {
													onFalse: Function.constant(fill),
													onTrue: Function.constant(error)
												}),
												borderColor: label,
												borderRadius: 4,
												borderWidth: Boolean.match(bar.selected, {
													onFalse: Function.constant(0),
													onTrue: Function.constant(1)
												}),
												height: BAR,
												justifyContent: 'center',
												left: bar.left - bar.hit.left,
												overflow: 'hidden',
												position: 'absolute',
												width: bar.bar
											})
											.prop('pointerEvents', 'none')
											.children(
												bar.place === 'inside' &&
													host.text
														.style({...SCALE_STYLE, color: label, paddingInline: 5})
														.prop('numberOfLines', 1)
														.children(bar.label)
											),
										bar.place !== 'inside' &&
											host.text
												.style({
													...SCALE_STYLE,
													color: ink,
													position: 'absolute',
													top: 3,
													width: bar.labelWidth,
													...Boolean.match(bar.place === 'before', {
														onFalse: () => ({left: bar.left - bar.hit.left + bar.bar + 4}),
														onTrue: () => ({right: bar.hit.width - (bar.left - bar.hit.left) + 4})
													})
												})
												.prop('numberOfLines', 1)
												.children(bar.label)
									)
							})
						)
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
				ListDetail(host, options, scheme, system, {
					duo: true,
					duoMenu: 'traces',
					rememberDetailScroll: true,
					scrollRows: true
				})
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
			drawing
		)
	})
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
