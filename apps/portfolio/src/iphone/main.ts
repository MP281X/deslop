import {Effect, Layer} from 'effect'

import {Router} from 'effect/ui'
import {requireNativeModule} from 'expo'
import {Linking} from 'react-native'

import {registerPhone} from '@deslop/components/native/app'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {OpenLink, OpenLinkError, PortfolioApp, PortfolioReads, PortfolioRoute, PrintCv, PrintCvError} from '#app'

import {CvScreen, cvDocument} from '#cv/screen.ts'
import {Directory} from '#profile/iphone.ts'

// Prints HTML through the system print sheet; it settles when the sheet closes.
declare type PortfolioNativeModule = {print: (html: string, title: string) => PromiseLike<void>}

const PortfolioNative = requireNativeModule<PortfolioNativeModule>('PortfolioNative')

// The shell gives the owner's account, the socket that reads who is looking and the visitor alerts, whose tap opens this one screen.
registerPhone(
	elements => PortfolioApp(elements, Directory),
	Router.props(PortfolioRoute),
	app =>
		Layer.provide(
			app,
			Layer.mergeAll(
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
			).pipe(
				Layer.merge(PortfolioReads.layer),
				Layer.provideMerge(
					layerIPhoneShell({name: 'portfolio', notifications: true, quietNotifications: true, route: PortfolioRoute})
				)
			)
		)
)
