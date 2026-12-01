import {Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {Native, NativeApp} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Effect, Layer, Schema, pipe} from 'effect'

import Linking from 'react-native/Libraries/Linking/Linking'

import {Layout, Measured} from '@deslop/components/native'
import {NativeImage} from '@deslop/components/native/host'
import {iphoneRouter} from '@deslop/components/native/router'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import {OpenLink, PortfolioApp, PortfolioRoute} from '#app'
import type {Message} from '#app'
import {portfolioView} from '#view'

import {NativeCv} from '#cv/view.ts'
import {ProfileScreen} from '#profile/screen.ts'
import {NativeProfile} from '#profile/view.ts'
import type {NativeDrawing} from '#profile/view.ts'

class OpenLinkError extends Schema.TaggedError<OpenLinkError>()('OpenLinkError', {cause: Schema.Unknown}) {}

const origins = iphoneOrigins('portfolio')
const printUrl = `${origins.appOrigin}${ProfileScreen.cvPath}`

const drawing = {image: NativeImage, layout: Layout, measured: Measured, pressable: Pressable} satisfies NativeDrawing

const App = PortfolioApp(Native.vocabulary, (h, route) =>
	portfolioView<View.Content<Message>>(route, {
		cv: () => NativeCv(h, drawing, printUrl),
		profile: () => NativeProfile(h, drawing)
	})
)

NativeApp.register(
	pipe(
		NativeApp.mount(App, Router.props(PortfolioRoute)),
		Layer.provide(Router.Replace.layer),
		Layer.provide(iphoneRouter(PortfolioRoute, origins.appOrigin, origins.scheme, {validateInitial: true})),
		Layer.provide(
			OpenLink.toLayer(input =>
				Effect.ignore(
					Effect.tryPromise({catch: cause => OpenLinkError.make({cause}), try: () => Linking.openURL(input.url)}),
					{log: 'Warn', message: 'Could not open the link'}
				)
			)
		)
	)
)
