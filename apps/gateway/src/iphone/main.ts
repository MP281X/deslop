import 'react-native/Libraries/Core/setUpXHR'

import {Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {Native, NativeApp} from '@effect/ui-native'

import {Array, Boolean, Effect, Function, Layer, Option, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {WebBrowserResultType, openAuthSessionAsync} from 'expo-web-browser'
import Clipboard from 'react-native/Libraries/Components/Clipboard/Clipboard'

import {paneChildren, type PaneLeaf} from '@deslop/components/model'
import {updateBar} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {expoUi, hosted} from '@deslop/components/native/expo-ui'
import {NativeImage} from '@deslop/components/native/host'
import {placedToolbar, systemSheet} from '@deslop/components/native/navigation'
import {symbols} from '@deslop/components/native/symbols.gen'
import {NativeTheme, nativeColor, nativeStyles} from '@deslop/components/native/theme'
import {colors, hues, palettes} from '@deslop/components/styles'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'
import {AuthError} from '@deslop/runtime/shared/auth'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import {GatewayApp} from '#app'
import {Copy, GatewayRoute, Open, layerGateway} from '#reads'
import {ADD_LABEL, ADD_PLACEHOLDER, Workspace, inputValue} from '#view'
import type {GatewayUi} from '#view'

import {KEY_LABEL, marks} from '#ai-proxy/view.ts'
import {readNativeConnectReturn} from '#grants/contract.ts'

const origins = iphoneOrigins('gateway')

const system = expoUi(expoUiPackage.version)

const App = GatewayApp(Native.vocabulary, (h, screen) =>
	NativeTheme(h, scheme => {
		const drawing: GatewayUi<Native.H<never>, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>> = {
			...nativeComponents<never>({hue: hues.gateway, scheme}),
			keySheet: (host, current, actions) => {
				if (current.dialog === undefined) return undefined
				const styles = nativeStyles(scheme)
				return {
					body: host.view.style({gap: 8}).children(
						host.text.style(styles.body).children(KEY_LABEL),
						current
							.save(current.edit(host.input, 'input', inputValue), 'submit')
							.style({
								...styles.body,
								backgroundColor: styles.control.backgroundColor,
								borderRadius: 8,
								minHeight: 44,
								paddingHorizontal: 12
							})
							.prop('accessibilityLabel', KEY_LABEL)
							.prop('autoCapitalize', 'none')
							.prop('autoCorrect', false)
							.prop('autoFocus', true)
							.prop('editable', !current.busy)
							.prop('returnKeyType', 'go')
							.prop('secureTextEntry', true)
							.value(current.dialog.secret),
						current.dialog.error !== undefined &&
							host.text.style(styles.line).prop('role', 'alert').children(current.dialog.error),
						host.view.style(styles.sheetActions).children(actions.cancel, actions.save)
					),
					dismiss: current.cancel,
					height: 0.55,
					label: KEY_LABEL,
					open: true,
					pending: current.busy
				}
			},
			listDetail: (host, options) => {
				function tab(label: string, icon: string, rows: readonly Native.NoTextInput<never>[]) {
					return system
						.Tab<never>()
						.prop('value', label)
						.prop('label', label)
						.prop('systemImage', icon)
						.children(
							system.Navigation<never>().children(
								placedToolbar(
									system,
									system
										.List<never>()
										.prop('modifiers', [{$type: 'navigationTitle', title: label}])
										.children(Array.map(rows, row => hosted(host, system, row))),
									options.list.toolbar,
									'topBarTrailing'
								)
							)
						)
				}
				return host.view.style({flex: 1}).children(
					system
						.Host<never>()
						.prop('seedColor', palettes[scheme].accent.gateway)
						.style({flex: 1})
						.children(
							system
								.Tabs<never>()
								.prop('defaultSelection', 'Connections')
								.children(
									tab('Connections', 'link', [
										...paneChildren(options.list.top),
										...paneChildren(options.list.rows?.(undefined, false, false))
									]),
									tab('Spend', 'chart.bar', paneChildren(options.region))
								),
							options.sheet !== undefined &&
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
				return host.view.children(
					host.view
						.style({
							alignItems: 'center',
							backgroundColor: nativeColor(scheme, colors.surface),
							borderRadius: 14,
							flexDirection: 'row',
							gap: 10,
							minHeight: 44,
							paddingHorizontal: 14
						})
						.children(
							NativeImage<never>()
								.style({height: 17, width: 17})
								.prop('resizeMode', 'contain')
								.prop('source', [{height: 17, scale: 1, uri: symbols['document.on.clipboard'], width: 17}])
								.prop('tintColor', secondary),
							current
								.submit(current.clear(host.input, 'input'), 'submit', inputValue)
								.key(current.fieldVersion)
								.style({...styles.body, flex: 1, fontSize: 16, minHeight: 44})
								.prop('accessibilityLabel', ADD_LABEL)
								.prop('autoCapitalize', 'none')
								.prop('autoCorrect', false)
								.prop('editable', !current.busy)
								.prop('placeholderTextColor', secondary)
								.prop('returnKeyType', 'go')
								.placeholder(ADD_PLACEHOLDER)
						),
					current.fieldError !== undefined &&
						host.text
							.style({...styles.line, paddingHorizontal: 14, paddingTop: 6})
							.prop('role', 'alert')
							.children(current.fieldError)
				)
			},
			spendPicker: (items, label, selected, segmented) =>
				system
					.Host<never>()
					.prop('matchContentsVertical', true)
					.children(
						screen.aiUsage
							.pick(
								system
									.Picker<never>()
									.prop('label', label)
									.prop('selection', selected)
									.prop('modifiers', [
										{
											$type: 'pickerStyle',
											style: Boolean.match(segmented, {
												onFalse: Function.constant('menu'),
												onTrue: Function.constant('segmented')
											})
										}
									]),
								'selectionChange'
							)
							.children(
								system
									.Slot<never>()
									.prop('name', 'content')
									.children(
										Array.map(items, item =>
											system
												.Text<never>()
												.prop('text', item)
												.prop('modifiers', [{$type: 'tag', tag: item}])
										)
									)
							)
					)
		}
		return Workspace(h, screen, drawing)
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
