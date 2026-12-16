import {Effect, Layer, Option} from 'effect'

import {Router} from 'effect/ui'

import {registerPhone} from '@deslop/components/native/app'
import {NativeTheme} from '@deslop/components/native/theme'
import {Authenticate} from '@deslop/runtime/client/shell'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {App} from '#app'
import {GatewayRoute, isHome, ReturnTo, StartSignIn, layerGateway} from '#reads'

import {Workspace} from '#identity/iphone.ts'
import {withSignOut} from '#identity/screen.ts'

// Gateway owns the approval screen. The shell owns the iPhone session.
const layerActions = Layer.provideMerge(
	Layer.mergeAll(
		StartSignIn.toLayer(Effect.map(Authenticate, authenticate => () => Effect.asVoid(authenticate({})))),
		ReturnTo.toLayer(() => Effect.void)
	),
	layerGateway
)

registerPhone(
	elements => App(elements, (h, screen) => NativeTheme(h, theme => Workspace(h, withSignOut(screen), theme))),
	Router.props(GatewayRoute),
	app =>
		Layer.provide(
			app,
			Layer.provideMerge(
				layerActions,
				layerIPhoneShell({
					name: 'gateway',
					notifications: true,
					replace: person =>
						isHome(person) && (Option.isSome(person.search.person) || Option.contains(person.search.section, 'people')),
					route: GatewayRoute
				})
			)
		)
)
