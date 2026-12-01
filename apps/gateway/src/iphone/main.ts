import 'react-native/Libraries/Core/setUpXHR'

import {Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {Native, NativeApp} from '@effect/ui-native'

import {Effect, Layer, Option, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {WebBrowserResultType, openAuthSessionAsync} from 'expo-web-browser'
import Clipboard from 'react-native/Libraries/Components/Clipboard/Clipboard'

import type {PaneLeaf} from '@deslop/components/model'
import {ListDetail} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {expoUi} from '@deslop/components/native/expo-ui'
import {NativeImage} from '@deslop/components/native/host'
import {symbols} from '@deslop/components/native/symbols.gen'
import {NativeTheme, nativeColor, nativeStyles} from '@deslop/components/native/theme'
import {colors, hues} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'
import {AuthError} from '@deslop/runtime/shared/auth'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import {GatewayApp} from '#app'
import type {GatewayScreen} from '#app'
import {Copy, GatewayRoute, Open, layerGateway} from '#reads'
import {ADD_LABEL, ADD_PLACEHOLDER, Workspace, inputValue} from '#view'
import type {GatewayUi} from '#view'

import {KEY_LABEL, marks} from '#ai-proxy/view.ts'
import {readNativeConnectReturn} from '#grants/contract.ts'

const origins = iphoneOrigins('gateway')

function PasteField<M>(h: Native.H<M>, screen: GatewayScreen, scheme: Scheme) {
	const styles = nativeStyles(scheme)
	const secondary = nativeColor(scheme, colors.secondary)
	return h.view.children(
		h.view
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
				NativeImage<M>()
					.style({height: 17, width: 17})
					.prop('resizeMode', 'contain')
					.prop('source', [{height: 17, scale: 1, uri: symbols['document.on.clipboard'], width: 17}])
					.prop('tintColor', secondary),
				screen
					.submit(screen.clear(h.input, 'input'), 'submit', inputValue)
					.key(screen.fieldVersion)
					.style({...styles.body, flex: 1, fontSize: 16, minHeight: 44})
					.prop('accessibilityLabel', ADD_LABEL)
					.prop('autoCapitalize', 'none')
					.prop('autoCorrect', false)
					.prop('editable', !screen.busy)
					.prop('placeholderTextColor', secondary)
					.prop('returnKeyType', 'go')
					.placeholder(ADD_PLACEHOLDER)
			),
		screen.fieldError !== undefined &&
			h.text
				.style({...styles.line, paddingHorizontal: 14, paddingTop: 6})
				.prop('role', 'alert')
				.children(screen.fieldError)
	)
}

function KeySheet<M>(
	h: Native.H<M>,
	screen: GatewayScreen,
	actions: {cancel: PaneLeaf<Native.NoTextInput<M>>; save: PaneLeaf<Native.NoTextInput<M>>},
	scheme: Scheme
) {
	if (screen.dialog === undefined) return undefined
	const styles = nativeStyles(scheme)
	return {
		body: h.view.style({gap: 8}).children(
			h.text.style(styles.body).children(KEY_LABEL),
			screen
				.save(screen.edit(h.input, 'input', inputValue), 'submit')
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
				.prop('editable', !screen.busy)
				.prop('returnKeyType', 'go')
				.prop('secureTextEntry', true)
				.value(screen.dialog.secret),
			screen.dialog.error !== undefined &&
				h.text.style(styles.line).prop('role', 'alert').children(screen.dialog.error),
			h.view.style(styles.sheetActions).children(actions.cancel, actions.save)
		),
		dismiss: screen.cancel,
		height: 0.55,
		label: KEY_LABEL,
		open: true,
		pending: screen.busy
	}
}

const system = expoUi(expoUiPackage.version)

const App = GatewayApp(Native.vocabulary, (h, screen) =>
	NativeTheme(h, scheme => {
		const drawing: GatewayUi<Native.H<never>, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>> = {
			...nativeComponents<never>({hue: hues.gateway, scheme}),
			keySheet: (host, current, actions) => KeySheet(host, current, actions, scheme),
			listDetail: (host, options) =>
				ListDetail(host, options, scheme, system, {
					avoidHinge: true,
					duo: true,
					scrollRows: true,
					sheetKeyboardInsets: false
				}),
			logos: marks(scheme),
			mark: undefined,
			pasteField: (host, current) => PasteField(host, current, scheme)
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
