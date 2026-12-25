import {Layer} from 'effect'

import {Router} from 'effect/ui'

import {registerPhone} from '@deslop/components/native/app'
import {wallPage} from '@deslop/components/native/wall'

import {isTileOpen, layerWall, wallApp} from '#client/wall.ts'
import {layerIPhoneShell} from '#iphone/shell.ts'
import {WallRoute} from '#shared/wall.ts'

// Registers the iPhone app whose screen is a wall.
export function registerWall(options: {
	readonly app: string
	readonly name: string
	// The ids of its rows, where it draws rows of squares.
	readonly squares?: readonly string[]
}) {
	const looks = {ranges: false}
	const App = wallApp(options.name, looks)
	registerPhone(
		elements => App(elements, (h, screen) => wallPage(h, {...options, screen})),
		Router.props(WallRoute),
		app =>
			Layer.provide(
				app,
				Layer.provideMerge(
					layerWall(looks),
					layerIPhoneShell({name: options.app, notifications: true, replace: isTileOpen, route: WallRoute})
				)
			)
	)
}
