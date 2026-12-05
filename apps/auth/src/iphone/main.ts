import 'react-native/Libraries/Core/setUpXHR'

import {Native, NativeApp} from '@effect/ui-native'

import {Effect, Layer} from 'effect'

import {Router} from 'effect/ui'

import {NativeTheme} from '@deslop/components/native/theme'
import {Authenticate} from '@deslop/runtime/client/shell'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {App as AuthShell} from '#app'
import {AuthRoute, isHome, ReturnTo, StartSignIn, layerAuth} from '#reads'

import {layerAlerts} from '#alerts/screen.ts'
import {Workspace} from '#identity/iphone.ts'
import {withSignOut} from '#identity/screen.ts'

const App = AuthShell(Native.vocabulary, (h, screen) =>
	NativeTheme(h, scheme => Workspace(h, withSignOut(screen, false), scheme))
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
