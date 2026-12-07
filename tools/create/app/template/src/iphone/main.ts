import {Native, NativeApp} from '@effect/ui-native'

import {Layer} from 'effect'

import {Router} from 'effect/ui'

import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {ItemsApp} from '#app'
import {AppRoute, isDetail, layerReads} from '#reads'

import {Workspace} from '#items/iphone.ts'

const App = ItemsApp(Native.vocabulary, (h, screen) => Workspace(h, screen))

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(AppRoute)),
		Layer.provideMerge(layerReads, layerIPhoneShell({name: 'template-app', replace: isDetail, route: AppRoute}))
	)
)
