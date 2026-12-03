import 'react-native/Libraries/Core/setUpXHR'

import {Native, NativeApp} from '@effect/ui-native'
import {Pan} from '@effect/ui-native/kit'
import type {Gesture} from '@effect/ui-native/kit'

import {Array, Boolean, Effect, Function, Layer, Option, Schema, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {Router} from 'effect/ui'
import type {View} from 'effect/ui'
import {WebBrowserResultType, openAuthSessionAsync} from 'expo-web-browser'
import Clipboard from 'react-native/Libraries/Components/Clipboard/Clipboard'

import {PERCENT, PointMessage, pointNear} from '@deslop/components/chart'
import type {SamplePoint} from '@deslop/components/chart'
import {paneChildren, type PaneLeaf} from '@deslop/components/model'
import {Measured, updateBar} from '@deslop/components/native'
import {plotPointer} from '@deslop/components/native/chart'
import {nativeComponents} from '@deslop/components/native/components'
import {expoUi, hosted} from '@deslop/components/native/expo-ui'
import {NativeImage} from '@deslop/components/native/host'
import {noteSplit, systemSheet, unavailable} from '@deslop/components/native/navigation'
import {symbols} from '@deslop/components/native/symbols.gen'
import {NativeTheme, nativeColor, nativeStyles} from '@deslop/components/native/theme'
import {colors, hues, palettes} from '@deslop/components/styles'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'
import {AuthError} from '@deslop/runtime/shared/auth'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import {GatewayApp} from '#app'
import {Copy, GatewayRoute, Open, layerGateway} from '#reads'
import {ADD_LABEL, ADD_PLACEHOLDER, inputValue} from '#view'
import type {GatewayUi} from '#view'

import {costReadout} from '#ai-metering/screen.ts'
import {marks} from '#ai-proxy/view.ts'
import {Directory, nativeActions} from '#gateway/view.ts'
import {readNativeConnectReturn} from '#grants/contract.ts'

const HEIGHT = 96
const ABSOLUTE = 'absolute'
const ARTWORK =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEsAAABOCAMAAABfXRtrAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAADAUExURQAAABERIiIiMzMzREREREREVVVVZmZVZmZmZmZmdyIiIjMzVVVVdzMzM0REZqpmiMx3mUQzRIhVZqpVd5lVd5lmd4hVd1VEZlUiRGYzVapmd913mbt3mXdVd2YiRJlVZt2ImZlmiIhmd7t3iHdVZt2IqplEZrtmiMx3iIhEZndEVXczVWYzRFUiM8yImd2Zqu6ZqjMiRFVEVVUzVTMiMxEiImZEVXdEZmZVdxEREUQzVap3iAAAAFUzRBEiMwAAEcAKnvoAAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oMAg0NJnuJ3y0AAAMKSURBVFjD7ZhtV5swGIZJYmjBrcVCLX2xxVVErGur67qxue3//6vlhdIAEQJhZ2fn7P7gB0+8fK7kyWOsYfyJAJ4uUBChC4zxBdQGQYhNs9fvW6YmCwBkmqZlYYQQtLVQCGMCMjFGpDyotWPgwrKsfh/DLBosIkjsTiBs4va1AZTakaBLbL5jZG0WPQKe9+1MKQtf8q4Q0soUoMFgQLQu6WGKsBamrC6SgZVntTKlG8VgA7OEa2wKqCarjbW/ninTHJg9swtT1g9DZ2h2YwqvRq43Hl9PujC1fX86my9uzC5MfX85dZ3FohNT3/dX8yBwbscf9E0pi8Kc9Z22KWOFwdB119pnylmhe+9FUTTWMz2xPBL3wRnqmIosz40fdbo3x/I2T/eeN75taVpg+bR7H1qallnL6aalqXCOQwJbPX0kODVTIGeR/opCx3WdbbzZLP16U+lfVd73c2cb7nZBsNttt2sqWm06YF/7xYdIeoeiyAn2JLv9PpyN60wt9n7AGMr3a+U+0NJY9rWm6fsByFmkUd2hw2n7t00tFvz8DCtZJNFsRk13JdNs9vbpSWbvhyoW6fuZc1IVTbPZK4BqWUQqlpieZ68665H+ZOyVTIXZe2bZdnVdvs+lcqbTZTp7o97LZJJtVukyFVlGenw50+lp9nqj0eiTHCRjse8VTSPeg3zNAX62pfdbxjJKpmFuT+03RoWUZRRNQ9maYq6Oo0hY9+UFCr/lbKrCgujrYi6su8NCzwimCizyoOstAmHdkXSNsBeZaVDLAvRxeL0O0nXu6vhcamZuGqmwEMI363VA18Xx4wHm68pMV7WshLLQt5fJd7IuvjoceBO+lo5agfXKCiPpXR+nP+BPVhVIiixDhXWGoeyKgUS5B8swCFMY/3/5l9GWRfY/sRmN2oEkUb9n0iSAmrKyXuUr1Fnc1JbaNWfxDxeMjljV+c/6a6yK2ds0lbO3Kap69jaIyuxtwKqfvYpRnL1KUZ29zWDVs1cZpjB7VaMye9VTP3ubmtpadjnTjj7V/efyG3KCsTMTbZJeAAAAJXRFWHRkYXRlOmNyZWF0ZQAyMDI2LTEyLTAyVDEzOjEzOjM4KzAwOjAwXwKEWQAAACV0RVh0ZGF0ZTptb2RpZnkAMjAyNi0xMi0wMlQxMzoxMzozOCswMDowMC5fPOUAAAAodEVYdGRhdGU6dGltZXN0YW1wADIwMjYtMTItMDJUMTM6MTM6MzgrMDA6MDB5Sh06AAAAAElFTkSuQmCC'

const origins = iphoneOrigins('gateway')

const system = expoUi(expoUiPackage.version)

const Cursor = Native.component({
	message: PointMessage,
	model: Schema.UndefinedOr(Schema.Finite),
	name: 'GatewayNativeCost'
}).make({
	init: Function.constUndefined,
	parts: (p, at) => ({
		at,
		track: p.part('view', (plot, points: readonly SamplePoint[]) => {
			const pointer = plotPointer(plot)
			function move(gesture: Gesture) {
				const hit = pointer.point(gesture)
				if (hit === undefined || !hit.inside) return undefined
				const selected = Option.getOrUndefined(pointNear(points, PERCENT * hit.fraction))
				if (selected?.at === at) return undefined
				return PointMessage.Point({at: selected?.at})
			}
			return Pan(
				{view: pointer.element},
				{
					element: pointer.element,
					onCancel: () => PointMessage.Point({}),
					onEnd: () => PointMessage.Point({}),
					onMove: move,
					onStart: move,
					props: {axis: 'x', threshold: 6}
				}
			)
		})
	}),
	update: {Point: ($, message) => $.set(message.at)}
})

const App = GatewayApp(Native.vocabulary, (h, screen) =>
	NativeTheme(h, scheme => {
		const drawing: GatewayUi<Native.H<never>, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>> = {
			...nativeComponents<never>({hue: hues.gateway, scheme}),
			costTrace: (host, chart, key) => {
				const palette = palettes[scheme]
				const style = nativeStyles(scheme)
				const green = Boolean.match(scheme === 'dark', {
					onFalse: Function.constant('#426b5b'),
					onTrue: Function.constant('#88a69a')
				})
				return Measured(host, {
					view: size =>
						Cursor(host, {
							key,
							view: cursor => {
								const point = Option.getOrUndefined(Array.findFirst(chart.points, reading => reading.at === cursor.at))
								function x(percent: number) {
									return (size.width * percent) / PERCENT
								}
								function y(percent: number) {
									return ((HEIGHT - 2) * percent) / PERCENT
								}
								const plot = size
									.measure(host.view, 'layout')
									.style({
										borderBottomColor: palette.rule,
										borderBottomWidth: 1,
										borderTopColor: palette.rule,
										borderTopWidth: 1,
										flex: 1,
										height: HEIGHT
									})
								return cursor.track(plot, chart.points).children(
									Array.map(chart.lines, line => {
										const run = x(line.to.x - line.from.x)
										const rise = y(line.to.y - line.from.y)
										const length = Math.hypot(run, rise)
										return host.view
											.key(`${line.to.x}`)
											.style({
												backgroundColor: green,
												height: 1.5,
												left: (x(line.from.x + line.to.x) - length) / 2,
												position: ABSOLUTE,
												top: y((line.from.y + line.to.y) / 2) - 0.75,
												transform: [{rotate: `${Math.atan2(rise, run)}rad`}],
												width: length
											})
									}),
									Array.map(chart.dots, dot =>
										host.view
											.key(`dot:${dot.x}`)
											.style({
												backgroundColor: green,
												borderRadius: 2,
												height: 4,
												left: x(dot.x) - 2,
												position: ABSOLUTE,
												top: y(dot.y) - 2,
												width: 4
											})
									),
									point !== undefined &&
										host.view.style({
											backgroundColor: palette.secondary,
											bottom: 0,
											left: x(point.left),
											position: ABSOLUTE,
											top: 0,
											width: 1
										}),
									point !== undefined &&
										host.text
											.style({
												...style.scale,
												backgroundColor: palette.surface,
												left: 4,
												padding: 3,
												position: ABSOLUTE,
												top: 3
											})
											.children(costReadout(point, chart))
								)
							}
						})
				})
			},
			listDetail: (host, options) => {
				const directory = screen.directory
				const toolbar = options.list.toolbar
				function controls(edge: boolean) {
					if (toolbar === undefined) return undefined
					return {
						actions: nativeActions(
							toolbar.actions,
							directory.period,
							directory.focused,
							directory.draft,
							screen.busy,
							edge
						),
						choose: toolbar.choose
					}
				}

				const rows = Array.map(paneChildren(options.list.rows?.(options.selection.id, false, false)), row =>
					hosted(host, system, row)
				)
				const detail = Boolean.match(options.detail === undefined, {
					onFalse: () =>
						system.Scroll<never>().children(
							system
								.Column<never>()
								.prop('alignment', 'leading')
								.prop('spacing', 12)
								.prop('modifiers', [{$type: 'padding', all: 16}])
								.children(Array.map(paneChildren(options.detail?.content), row => hosted(host, system, row)))
						),
					onTrue: () => unavailable(system, 'Select a key or server')
				})
				return host.view.style({flex: 1}).children(
					noteSplit(
						host,
						system,
						options.selection,
						open =>
							system
								.Column<never>()
								.prop('spacing', 0)
								.children(
									system
										.List<never>()
										.prop('modifiers', [
											{$type: 'listStyle', style: 'plain'},
											...Boolean.match(open, {
												onFalse: () => [{$type: 'navigationTitle', title: options.list.title}],
												onTrue: Array.empty
											})
										])
										.children(options.list.top !== undefined && hosted(host, system, options.list.top), rows),
									options.list.bottom !== undefined && hosted(host, system, options.list.bottom)
								),
						detail,
						{
							accent: palettes[scheme].accent.gateway,
							duoArtwork: ARTWORK,
							duoToolbar: controls(true),
							list: controls(false)
						}
					),
					options.sheet !== undefined &&
						system
							.Host<never>()
							.style({height: 1, position: 'absolute', width: 1})
							.children(
								systemSheet(system, options.sheet, [
									...Array.map(paneChildren(options.sheet.body), child => hosted(host, system, child)),
									...Array.map(paneChildren(options.sheet.actions), child => hosted(host, system, child))
								])
							),
					updateBar(host, system)
				)
			},
			logos: marks(scheme),
			mark: undefined,
			pasteField: (host, current) => {
				const styles = nativeStyles(scheme)
				const secondary = nativeColor(scheme, colors.secondary)
				const input = current.directory.submit(
					current.directory.edit(
						current.directory.focus(current.directory.focus(host.input, 'focus', true), 'blur', false),
						'input',
						inputValue
					),
					'submit',
					inputValue
				)
				return host.view.style({padding: 10}).children(
					host.view
						.style({
							alignItems: 'center',
							backgroundColor: nativeColor(scheme, colors.surface),
							borderRadius: 14,
							flexDirection: 'row',
							gap: 6,
							minHeight: 44,
							paddingHorizontal: 10
						})
						.children(
							NativeImage<never>()
								.style({height: 15, width: 15})
								.prop('resizeMode', 'contain')
								.prop('source', [{height: 15, scale: 1, uri: symbols.link, width: 15}])
								.prop('tintColor', secondary),
							input
								.key(current.fieldVersion)
								.style({...styles.body, flex: 1, fontSize: 14, minHeight: 44})
								.prop('accessibilityLabel', ADD_LABEL)
								.prop('autoCapitalize', 'none')
								.prop('autoCorrect', false)
								.prop('editable', !current.busy)
								.prop('placeholderTextColor', secondary)
								.prop('returnKeyType', 'go')
								.prop('secureTextEntry', true)
								.prop('submitBehavior', 'submit')
								.placeholder(ADD_PLACEHOLDER)
								.value(current.directory.draft)
						),
					current.fieldError !== undefined &&
						host.text
							.style({...styles.line, paddingTop: 6})
							.prop('role', 'alert')
							.children(current.fieldError),
					current.adding && host.text.style(styles.line).children('Saving…')
				)
			},
			tokenMark: () =>
				system
					.Host<never>()
					.style({height: 15, width: 15})
					.children(
						system
							.Image<never>()
							.prop('color', nativeColor(scheme, colors.secondary))
							.prop('size', 14)
							.prop('systemName', 'square.stack.3d.up')
					)
		}
		return Directory(h, screen, drawing)
	})
)

// Use Gateway’s existing callback to finish the browser session on this row and range.
const layerActions = Layer.mergeAll(
	Open.toLayer(request => {
		const start = new URL(`${origins.appOrigin}${request.path}`)
		start.searchParams.set('native', '1')
		return Effect.gen(function* () {
			const result = yield* Effect.tryPromise({
				catch: cause => AuthError.make({cause, message: 'Could not open the server’s authorization page'}),
				try: () => openAuthSessionAsync(start.href, `${origins.scheme}://`)
			})
			if (result.type === WebBrowserResultType.CANCEL || result.type === WebBrowserResultType.DISMISS) {
				return {connection: request.id, outcome: 'cancelled', period: request.period} as const
			}
			if (result.type !== 'success') return yield* AuthError.make({message: 'Gateway could not confirm the connection'})
			return yield* pipe(
				readNativeConnectReturn(result.url),
				Option.filter(returned => returned.connection === request.id && returned.period === request.period),
				Option.match({
					onNone: () => AuthError.make({message: 'Gateway could not confirm the connection'}),
					onSome: Effect.succeed
				})
			)
		})
	}),
	Copy.toLayer(() =>
		Effect.try({
			catch: cause => AuthError.make({cause, message: 'Couldn’t copy MCP URL'}),
			try: () => Clipboard.setString(`${origins.appOrigin}/mcp`)
		})
	)
)

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(GatewayRoute)),
		pipe(
			layerGateway,
			Layer.provideMerge(layerActions),
			Layer.provideMerge(layerIPhoneShell({keepView: true, name: 'gateway', route: GatewayRoute}))
		)
	)
)
