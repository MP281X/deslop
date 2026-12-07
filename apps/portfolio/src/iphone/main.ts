import {Native, NativeApp} from '@effect/ui-native'

import {Effect, Layer} from 'effect'

import Linking from 'react-native/Libraries/Linking/Linking'

import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import {OpenLink, OpenLinkError, PortfolioApp} from '#app'

import {Directory} from '#profile/iphone.ts'
import {ProfileScreen} from '#profile/screen.ts'

const origins = iphoneOrigins('portfolio')

const App = PortfolioApp(Native.vocabulary, Directory)

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, {printUrl: `${origins.appOrigin}${ProfileScreen.cvPath}`}),
		OpenLink.toLayer(input =>
			Effect.tryPromise({
				catch: cause => OpenLinkError.make({cause, url: input.url}),
				try: () => Linking.openURL(input.url)
			})
		)
	)
)
