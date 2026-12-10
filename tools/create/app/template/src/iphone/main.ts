import {Layer} from 'effect'

import {Router} from 'effect/ui'

import {registerPhone} from '@deslop/components/native/app'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {ItemsApp} from '#app'
import {AppRoute, isDetail, layerReads} from '#reads'

import {Workspace} from '#items/iphone.ts'

registerPhone(
	elements => ItemsApp(elements, (h, screen) => Workspace(h, screen)),
	Router.props(AppRoute),
	app =>
		Layer.provide(
			app,
			Layer.provideMerge(layerReads, layerIPhoneShell({name: 'template-app', replace: isDetail, route: AppRoute}))
		)
)
