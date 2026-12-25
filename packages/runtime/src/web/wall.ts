import {Layer, Struct} from 'effect'

import {Router} from 'effect/ui'

import {mountPage, mountWeb} from '@deslop/components/web/page'
import {WallPage} from '@deslop/components/web/wall'

import {layerWall, wallApp} from '#client/wall.ts'
import {WallRoute} from '#shared/wall.ts'
import {layerWebShell} from '#web/shell.ts'

// Mounts an app whose screen is a wall. `tiles` is about how many it has, for the shapes before its first answer.
export function mountWall(options: {
	readonly app: string
	readonly name: string
	readonly ranges?: true
	// The ids of its rows, where it draws rows of squares.
	readonly squares?: readonly string[]
	readonly telemetry?: false
	readonly tiles: number
}) {
	const looks = {ranges: options.ranges === true}
	const App = wallApp(options.name, looks)
	mountPage(WallRoute, root =>
		Layer.provide(
			mountWeb(
				elements => App(elements, (h, screen) => WallPage(h, {...options, screen})),
				Router.props(WallRoute),
				root
			),
			Layer.provideMerge(
				layerWall(looks),
				layerWebShell(options.app, {snapshots: ['/'], ...Struct.pick(options, ['telemetry'])})
			)
		)
	)
}
