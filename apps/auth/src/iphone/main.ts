// oxlint-disable-next-line import/no-unassigned-import -- Effect UI native skips React Native's renderer, so iPhone code starts its XHR itself.
import 'react-native/Libraries/Core/setUpXHR'

import {Effect, Layer, Option} from 'effect'

import {Router} from 'effect/ui'

import {registerPhone} from '@deslop/components/native/app'
import {NativeTheme} from '@deslop/components/native/theme'
import {Authenticate} from '@deslop/runtime/client/shell'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {App} from '#app'
import {AuthRoute, isHome, ReturnTo, StartSignIn, layerAuth} from '#reads'

import {Workspace} from '#identity/iphone.ts'
import {withSignOut} from '#identity/screen.ts'

// Auth keeps its own sign-in button; the shell owns the iPhone session.
const layerActions = Layer.provideMerge(
	Layer.mergeAll(
		StartSignIn.toLayer(Effect.map(Authenticate, authenticate => () => Effect.asVoid(authenticate({})))),
		ReturnTo.toLayer(() => Effect.void)
	),
	layerAuth
)

registerPhone(
	elements => App(elements, (h, screen) => NativeTheme(h, scheme => Workspace(h, withSignOut(screen), scheme))),
	Router.props(AuthRoute),
	app =>
		Layer.provide(
			app,
			Layer.provideMerge(
				layerActions,
				layerIPhoneShell({
					keepView: true,
					name: 'auth',
					replace: person => isHome(person) && Option.isSome(person.search.person),
					route: AuthRoute
				})
			)
		)
)
