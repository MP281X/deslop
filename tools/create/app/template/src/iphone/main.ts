import {Native, NativeApp} from '@effect/ui-native'

import {Layer} from 'effect'

import {Router} from 'effect/ui'

import {nativeComponents} from '@deslop/components/native/components'
import {NativeTheme} from '@deslop/components/native/theme'
import {hues} from '@deslop/components/styles'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {ItemsApp} from '#app'
import {AppRoute, isDetail, layerReads} from '#reads'

import {Workspace} from '#items/iphone.ts'

const App = ItemsApp(Native.vocabulary, (h, screen) =>
	NativeTheme(h, scheme => Workspace(h, screen, nativeComponents<never>({hue: hues.deploy, scheme})))
)

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(AppRoute)),
		Layer.provideMerge(layerReads, layerIPhoneShell({name: 'template-app', replace: isDetail, route: AppRoute}))
	)
)
