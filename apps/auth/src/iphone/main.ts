import 'react-native/Libraries/Core/setUpXHR'

import {Native, NativeApp} from '@effect/ui-native'

import {Boolean, Effect, Layer, Number, Option} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {Router} from 'effect/ui'
import type {View} from 'effect/ui'

import {ListDetail} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {expoUi, hosted} from '@deslop/components/native/expo-ui'
import {systemText} from '@deslop/components/native/recycled'
import {NativeTheme, nativeStyle, nativeStyles} from '@deslop/components/native/theme'
import {hues, palettes} from '@deslop/components/styles'
import {Authenticate} from '@deslop/runtime/client/shell'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {AuthApp} from '#app'
import {AuthRoute, isHome, ReturnTo, StartSignIn, layerAuth} from '#reads'
import {Workspace} from '#view'
import type {AuthUi} from '#view'

import {layerAlerts} from '#alerts/screen.ts'
import {marks} from '#identity/view.ts'
import {avatarStyle} from '#people/view.ts'
import {sessionDevice} from '#sessions/view.ts'

const system = expoUi(expoUiPackage.version)

const App = AuthApp(Native.vocabulary, (h, screen) =>
	NativeTheme(h, scheme => {
		const styles = nativeStyles(scheme)
		const foreground = {$type: 'foregroundStyle', style: {color: styles.body.color, type: 'color'}}
		const components = nativeComponents<never>({hue: hues.auth, scheme, system})
		const drawing: AuthUi<Native.H<never>, ReturnType<typeof components.view>, View.Content<never>> = {
			...components,
			avatar: (_host, avatar, size) => {
				const shape = nativeStyle(scheme, avatarStyle(size))
				return system
					.Host<never>()
					.style(shape)
					.children(
						system
							.Group<never>()
							.prop('modifiers', [
								{$type: 'frame', height: size, width: size},
								{$type: 'background', style: {color: shape.backgroundColor, type: 'color'}},
								{$type: 'clipShape', shape: 'circle'}
							])
							.children(
								Option.match(Option.fromUndefinedOr(avatar.url), {
									onNone: () =>
										system
											.Text<never>()
											.prop('text', avatar.initial)
											.prop('modifiers', [
												{$type: 'font', size: Number.round(size * 0.4, 0), weight: 'bold'},
												foreground
											]),
									onSome: url => system.sourceImage<never>(url, [{$type: 'aspectRatio', contentMode: 'fill'}])
								})
							)
					)
			},
			device: (host, id, session, current) =>
				sessionDevice(
					host,
					system,
					{
						address: session.address,
						color: Boolean.match(current, {
							onFalse: () => palettes[scheme].secondary,
							onTrue: () => palettes[scheme].accent.auth
						}),
						danger: palettes[scheme].error,
						device: session.device,
						id
					},
					(el, event) => screen.endSession(el, event, id)
				),
			headline: (host, options) =>
				system
					.Host<never>()
					.prop('matchContentsVertical', true)
					.children(
						system.Stack<never>().children(
							system.Spacer<never>(),
							system
								.Column<never>()
								.prop('spacing', 5)
								.children(
									options.lead !== undefined && hosted(host, system, options.lead),
									systemText<never>(system, options.title, 'title2'),
									options.line !== undefined && systemText<never>(system, options.line, 'subheadline')
								),
							system.Spacer<never>()
						)
					),
			hideColdPerson: screen.hideInitialPlaceholder,
			line: (host, text) => host.text.style(nativeStyles(scheme).line).children(text),
			listDetail: (host, options) =>
				ListDetail(host, options, scheme, system, {
					accent: palettes[scheme].accent.auth,
					hideInitialPlaceholder: screen.hideInitialPlaceholder,
					scrollRows: true
				}),
			mark: undefined,
			// The GitHub sign-in is a button that carries the GitHub mark.
			signIn: (_host, options) =>
				system
					.Host<never>()
					.prop('matchContentsVertical', true)
					.children(
						options
							.press(system.Button<never>(), 'buttonPress')
							.prop('modifiers', [
								{$type: 'buttonStyle', style: 'plain'},
								{$type: 'accessibilityLabel', label: options.label}
							])
							.children(
								system
									.Stack<never>()
									.prop('spacing', 8)
									.prop('modifiers', [
										foreground,
										{$type: 'padding', leading: styles.control.paddingInline, trailing: styles.control.paddingInline},
										{$type: 'frame', maxWidth: 10_000, minHeight: styles.control.minHeight},
										{
											$type: 'background',
											cornerRadius: styles.control.borderRadius,
											shape: 'roundedRectangle',
											style: {color: styles.control.backgroundColor, type: 'color'}
										}
									])
									.children(
										system.sourceImage<never>(marks.github, [{$type: 'frame', height: 20, width: 20}], true),
										system
											.Text<never>()
											.prop('text', options.label)
											.prop('modifiers', [{$type: 'font', size: styles.body.fontSize}])
									)
							)
					)
		}
		return Workspace(h, screen, drawing)
	})
)

// Auth keeps its own sign-in button; the shell owns the iPhone session.
const layerActions = Layer.provideMerge(
	Layer.mergeAll(
		layerAlerts,
		StartSignIn.toLayer(Effect.map(Authenticate, authenticate => () => Effect.asVoid(authenticate({})))),
		ReturnTo.toLayer(() => Effect.void)
	),
	layerAuth
)

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(AuthRoute)),
		Layer.provideMerge(
			layerActions,
			layerIPhoneShell({
				keepView: true,
				name: 'auth',
				replace: person => isHome(person) && person.search.person !== undefined,
				route: AuthRoute
			})
		)
	)
)
