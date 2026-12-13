import {Effect, Layer} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {Linking} from 'react-native'

import {registerPhone} from '@deslop/components/native/app'
import {registerNotifications} from '@deslop/runtime/iphone/notifications'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import {OpenLink, OpenLinkError, PortfolioApp} from '#app'

import {Directory} from '#profile/iphone.ts'
import {ProfileScreen} from '#profile/shared.ts'

const origins = iphoneOrigins('portfolio')
const notifications = registerNotifications(origins.appOrigin, {quiet: true}).pipe(
	Effect.forkScoped,
	Layer.effectDiscard,
	Layer.provide(FetchHttpClient.layer)
)

registerPhone(
	elements => PortfolioApp(elements, Directory),
	{printUrl: `${origins.appOrigin}${ProfileScreen.cvPath}`},
	app =>
		Layer.provide(
			app,
			Layer.merge(
				notifications,
				OpenLink.toLayer(input =>
					Effect.tryPromise({
						catch: cause => OpenLinkError.make({cause, url: input.url}),
						try: () => Linking.openURL(input.url)
					})
				)
			)
		)
)
