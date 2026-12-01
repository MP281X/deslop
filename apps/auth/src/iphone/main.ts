import 'react-native/Libraries/Core/setUpXHR'

import {Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {Native, NativeApp} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Boolean, Effect, Function, Layer, Number, Option} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}

import {ListDetail} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {expoUi} from '@deslop/components/native/expo-ui'
import {NativeTheme, nativeStyle, nativeStyles} from '@deslop/components/native/theme'
import {hues, palettes} from '@deslop/components/styles'
import {Authenticate} from '@deslop/runtime/client/shell'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {AuthApp} from '#app'
import {AuthRoute, isHome, ReturnTo, StartSignIn, layerAuth} from '#reads'
import {Workspace} from '#view'
import type {AuthUi} from '#view'

import {marks} from '#identity/view.ts'
import {avatarStyle} from '#people/view.ts'

const Image: <M>() => Native.ViewElement<M, never, Record<string, unknown>, 'authImage'> = Function.constant(
	Native.defineView(() => new Native.ViewElement<never, never, Record<string, unknown>, 'authImage'>('authImage'), {
		viewName: 'RCTImageView'
	})
)

function MarkImage<M>(uri: string, size: number, avatar = false) {
	return Image<M>()
		.style({flexShrink: 0, height: size, width: size, ...(avatar && {left: 0, position: 'absolute', top: 0})})
		.prop(
			'resizeMode',
			Boolean.match(avatar, {onFalse: Function.constant('contain'), onTrue: Function.constant('cover')})
		)
		.prop('source', [{height: size, scale: 1, uri, width: size}])
}

const system = expoUi(expoUiPackage.version)

const App = AuthApp(Native.vocabulary, (h, screen) =>
	NativeTheme(h, scheme => {
		const components = nativeComponents<never>({hue: hues.auth, scheme, system})
		const drawing: AuthUi<Native.H<never>, ReturnType<typeof components.view>, View.Content<never>> = {
			...components,
			avatar: (host, avatar, size) => {
				const styles = nativeStyles(scheme)
				return host.view
					.style(nativeStyle(scheme, avatarStyle(size)))
					.children(
						Option.match(Option.fromUndefinedOr(avatar.url), {
							onNone: () =>
								host.text
									.style({...styles.title, fontSize: Number.round(size * 0.4, 0), fontWeight: '700'})
									.children(avatar.initial),
							onSome: url => MarkImage<never>(url, size, true)
						})
					)
			},
			line: (host, text) => host.text.style(nativeStyles(scheme).line).children(text),
			listDetail: (host, options) => ListDetail(host, options, scheme, system, {scrollRows: true}),
			mark: undefined,
			// The GitHub sign-in is a button that carries the GitHub mark.
			signIn: (host, options) => {
				const styles = nativeStyles(scheme)
				const palette = palettes[scheme]
				return Pressable(host, {
					element: options.press(options.press(host.view, 'press'), 'accessibilityTap'),
					props: {pressedStyle: {backgroundColor: palette.control}}
				})
					.style({...styles.control, flexDirection: 'row', gap: 8})
					.prop('accessible', true)
					.prop('accessibilityRole', 'button')
					.children(
						MarkImage<never>(marks.github, 20).prop('tintColor', palette.ink),
						host.text.style(styles.body).children(options.label)
					)
			}
		}
		return Workspace(h, screen, drawing)
	})
)

// Auth keeps its own sign-in button; the shell owns the iPhone session.
const layerActions = Layer.provideMerge(
	Layer.mergeAll(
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
