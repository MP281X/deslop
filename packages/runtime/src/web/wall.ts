import {Layer, Struct} from 'effect'

import {Router} from 'effect/ui'

import {mountPage, mountWeb} from '@deslop/components/web/page'
import {WallPage} from '@deslop/components/web/wall'

import type {SignInMode} from '#client/shell.ts'
import {layerWall, wallApp} from '#client/wall.ts'
import {WallRoute} from '#shared/wall.ts'
import {layerWebShell} from '#web/shell.ts'

// Mounts an app whose screen is a wall. `tiles` is about how many it has, for the shapes before its first answer.
export function mountWall(options: {
	readonly app: string
	readonly name: string
	readonly signIn?: SignInMode
	readonly telemetry?: false
	readonly tiles: number
}) {
	const App = wallApp(options.name)
	mountPage(WallRoute, root =>
		Layer.provide(
			mountWeb(
				elements => App(elements, (h, screen) => WallPage(h, {...options, screen})),
				Router.props(WallRoute),
				root
			),
			Layer.provideMerge(
				layerWall,
				layerWebShell(options.app, {snapshots: ['/'], ...Struct.pick(options, ['signIn', 'telemetry'])})
			)
		)
	)
}
