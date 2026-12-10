import {Effect, Layer} from 'effect'

import Linking from 'react-native/Libraries/Linking/Linking'

import {registerPhone} from '@deslop/components/native/app'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import {OpenLink, OpenLinkError, PortfolioApp} from '#app'

import {Directory} from '#profile/iphone.ts'
import {ProfileScreen} from '#profile/screen.ts'

const origins = iphoneOrigins('portfolio')

registerPhone(
	elements => PortfolioApp(elements, Directory),
	{printUrl: `${origins.appOrigin}${ProfileScreen.cvPath}`},
	app =>
		Layer.provide(
			app,
			OpenLink.toLayer(input =>
				Effect.tryPromise({
					catch: cause => OpenLinkError.make({cause, url: input.url}),
					try: () => Linking.openURL(input.url)
				})
			)
		)
)
