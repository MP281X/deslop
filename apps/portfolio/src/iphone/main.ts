import {Native, NativeApp} from '@effect/ui-native'

import {Effect, Layer, pipe} from 'effect'

import {Router} from 'effect/ui'
import Linking from 'react-native/Libraries/Linking/Linking'

import {iphoneRouter} from '@deslop/components/native/router'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import {OpenLink, OpenLinkError, PortfolioApp, PortfolioRoute} from '#app'

import {NativePortfolio} from '#paper/view.ts'
import {ProfileScreen} from '#profile/screen.ts'

const origins = iphoneOrigins('portfolio')
const printUrl = `${origins.appOrigin}${ProfileScreen.cvPath}`

const App = PortfolioApp(Native.vocabulary, (h, model) => NativePortfolio(h, model, printUrl))

NativeApp.register(
	pipe(
		NativeApp.mount(App, Router.props(PortfolioRoute)),
		Layer.provide(Router.Replace.layer),
		Layer.provide(iphoneRouter(PortfolioRoute, origins.appOrigin, origins.scheme, {validateInitial: true})),
		Layer.provide(
			OpenLink.toLayer(input =>
				Effect.tryPromise({
					catch: cause => OpenLinkError.make({cause, url: input.url}),
					try: () => Linking.openURL(input.url)
				})
			)
		)
	)
)
