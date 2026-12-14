import {Effect, Layer} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {requireNativeModule} from 'expo'
import {Linking} from 'react-native'

import {registerPhone} from '@deslop/components/native/app'
import {registerNotifications} from '@deslop/runtime/iphone/notifications'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import {OpenLink, OpenLinkError, PortfolioApp, PrintCv, PrintCvError} from '#app'

import {CvScreen, cvDocument} from '#cv/screen.ts'
import {Directory} from '#profile/iphone.ts'

// Prints HTML through the system print sheet; it settles when the sheet closes.
declare type PortfolioNativeModule = {print: (html: string, title: string) => PromiseLike<void>}

const PortfolioNative = requireNativeModule<PortfolioNativeModule>('PortfolioNative')

const origins = iphoneOrigins('portfolio')
const notifications = registerNotifications(origins.appOrigin, {quiet: true}).pipe(
	Effect.forkScoped,
	Layer.effectDiscard,
	Layer.provide(FetchHttpClient.layer)
)

registerPhone(
	elements => PortfolioApp(elements, Directory),
	{},
	app =>
		Layer.provide(
			app,
			Layer.mergeAll(
				notifications,
				OpenLink.toLayer(input =>
					Effect.tryPromise({
						catch: cause => OpenLinkError.make({cause, url: input.url}),
						try: () => Linking.openURL(input.url)
					})
				),
				PrintCv.toLayer(() =>
					Effect.tryPromise({
						catch: cause => PrintCvError.make({cause}),
						try: () => PortfolioNative.print(cvDocument(), CvScreen.title)
					})
				)
			)
		)
)
