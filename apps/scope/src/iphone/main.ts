import 'react-native/Libraries/Core/setUpXHR'

import {Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {Native, NativeApp} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Array, Boolean, Function, Layer, pipe} from 'effect'

import Dimensions from 'react-native/Libraries/Utilities/Dimensions'

import type {PaneLeaf} from '@deslop/components/model'
import {NativeImage, black, ink, status, styles} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {symbols} from '@deslop/components/native/symbols.gen'
import {hues, muted} from '@deslop/components/styles'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {scopeApp} from '#app'
import type {ScopeScreen} from '#app'
import {ScopeRoute, layerScope, levelOf} from '#reads'
import {Workspace} from '#view'
import type {ScopeUi} from '#view'

import {BAR, BAR_FILL, LANE, SCALE} from '#traces/screen.ts'
import type {Chart} from '#traces/screen.ts'

const SCALE_STYLE = {
	color: styles.line.color,
	fontFamily: 'ui-monospace',
	fontSize: SCALE,
	fontVariant: ['tabular-nums'],
	lineHeight: 16
} as const satisfies Native.TextStyle

function Waterfall<M>(h: Native.H<M>, screen: ScopeScreen, chart: Chart) {
	return h.view.style({gap: 3, paddingBlock: 12, paddingInline: 14}).children(
		h.view
			.style({flexDirection: 'row', justifyContent: 'space-between', paddingTop: 3})
			.prop('accessibilityElementsHidden', true)
			.children(
				pipe(
					chart.ticks,
					Array.filter((_tick, index) => index % 2 === 0 || Dimensions.get('window').width >= 600),
					Array.map(tick =>
						h.text.key(`${tick.ratio}`).style(SCALE_STYLE).prop('numberOfLines', 1).children(tick.label)
					)
				)
			),
		screen
			.resize(h.view, 'layout')
			.style({height: chart.height, position: 'relative'})
			.prop('accessibilityLabel', 'Spans')
			.children(
				Array.map(chart.bars, bar =>
					Pressable(h, {
						element: screen.selectSpan(
							screen.selectSpan(h.view, 'accessibilityTap', bar.span.spanId),
							'press',
							bar.span.spanId
						),
						props: {pressedStyle: {opacity: 0.68}}
					})
						.key(`${bar.span.traceId}:${bar.span.spanId}`)
						.prop('accessible', true)
						.prop('accessibilityRole', 'button')
						.prop('accessibilityLabel', bar.description)
						.prop('accessibilityState', {selected: bar.selected})
						.style({height: BAR, left: bar.hit.left, position: 'absolute', top: bar.lane * LANE, width: bar.hit.width})
						.children(
							h.view
								.style({
									alignItems: 'flex-start',
									backgroundColor: Boolean.match(bar.failed, {
										onFalse: Function.constant(BAR_FILL),
										onTrue: Function.constant(status.error)
									}),
									borderColor: ink,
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
										h.text
											.style({
												...SCALE_STYLE,
												color: Boolean.match(bar.failed, {
													onFalse: Function.constant(ink),
													onTrue: Function.constant(black)
												}),
												paddingInline: 5
											})
											.prop('numberOfLines', 1)
											.children(bar.label)
								),
							bar.place !== 'inside' &&
								h.text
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
				)
			)
	)
}

const drawing: ScopeUi<Native.H<never>, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>> = {
	...nativeComponents<never>({hue: hues.scope}),
	chart: Waterfall,
	chevron: () =>
		NativeImage<never>()
			.style({height: 14, width: 14})
			.prop('resizeMode', 'contain')
			.prop('source', [{height: 14, scale: 1, uri: symbols['chevron.down'], width: 14}])
			.prop('tintColor', muted),
	code: {fontFamily: 'ui-monospace'},
	entry: (_h, _id, _title, row) => row,
	leaves: false,
	link: (h, screen, field, style) =>
		Pressable(h, {
			element: screen.openLink(screen.openLink(h.view, 'accessibilityTap', field.url), 'press', field.url),
			props: {pressedStyle: {opacity: 0.68}}
		})
			.prop('accessible', true)
			.prop('accessibilityRole', 'link')
			.children(h.text.style({...style, textDecorationLine: 'underline'}).children(field.value))
}

const App = scopeApp(true)(Native.vocabulary, (h, screen) => Workspace(h, screen, drawing))

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(ScopeRoute)),
		Layer.provideMerge(
			layerScope,
			layerIPhoneShell({name: 'scope', replace: route => levelOf(route.search) > 0, route: ScopeRoute})
		)
	)
)
