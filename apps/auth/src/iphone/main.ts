import 'react-native/Libraries/Core/setUpXHR'

import {Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {Native, NativeApp} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Boolean, Effect, Function, Layer, Number, Option} from 'effect'

import type {Press} from '@deslop/components/model'
import {styles} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {hues} from '@deslop/components/styles'
import {Authenticate, SignOutSession} from '@deslop/runtime/client/shell'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {AuthApp} from '#app'
import {AuthRoute, RecoverSignIn, isHome, Refresh, ReturnTo, SignOut, StartSignIn, layerAuth} from '#reads'
import {Workspace} from '#view'
import type {AuthUi} from '#view'

import {marks} from '#identity/view.ts'
import type {Avatar} from '#people/screen.ts'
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

function Picture<M>(h: Native.H<M>, avatar: Avatar, size: number) {
	return h.view
		.style(avatarStyle(size))
		.children(
			Option.match(Option.fromUndefinedOr(avatar.url), {
				onNone: () =>
					h.text
						.style({...styles.title, fontSize: Number.round(size * 0.4, 0), fontWeight: '700'})
						.children(avatar.initial),
				onSome: url => MarkImage<M>(url, size, true)
			})
		)
}

function Line<M>(h: Native.H<M>, text: string) {
	return h.text.style(styles.line).children(text)
}

// The GitHub sign-in is a button that carries the GitHub mark.
function SignIn<M>(h: Native.H<M>, options: {label: string; press: Press}) {
	return Pressable(h, {
		element: options.press(options.press(h.view, 'press'), 'accessibilityTap'),
		props: {pressedStyle: {backgroundColor: '#2b2b2b'}}
	})
		.style({...styles.control, flexDirection: 'row', gap: 8})
		.prop('accessible', true)
		.prop('accessibilityRole', 'button')
		.children(MarkImage<M>(marks.github, 20), h.text.style(styles.body).children(options.label))
}

const components = nativeComponents<never>({hue: hues.auth})

const drawing: AuthUi<Native.H<never>, ReturnType<typeof components.view>, View.Content<never>> = {
	...components,
	avatar: Picture,
	line: Line,
	mark: undefined,
	signIn: SignIn
}

const App = AuthApp(Native.vocabulary, (h, screen) => Workspace(h, screen, drawing))

// Signing in and out go through the shell's session; an expired session sends the app back to read its account, which shows the sign-in.
const layerActions = Layer.provideMerge(
	Layer.mergeAll(
		StartSignIn.toLayer(Effect.map(Authenticate, authenticate => () => authenticate({}))),
		ReturnTo.toLayer(() => Effect.void),
		SignOut.toLayer(
			Effect.map(SignOutSession, signOut => () => Effect.as(signOut({failure: 'Couldn’t sign out'}), true))
		),
		RecoverSignIn.toLayer(Effect.map(Refresh, refresh => () => refresh({reader: 'account'})))
	),
	layerAuth
)

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(AuthRoute)),
		Layer.provideMerge(
			layerActions,
			layerIPhoneShell({
				name: 'auth',
				replace: person => isHome(person) && person.search.person !== undefined,
				route: AuthRoute
			})
		)
	)
)
