import {Effect, Function, Layer, Option, Stream} from 'effect'

import {Router} from 'effect/ui'

import {dropTarget} from '@deslop/components/web/drop'
import {mountPage, mountWeb} from '@deslop/components/web/page'
import {WallRoute} from '@deslop/runtime/shared/wall'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {StashApp} from '#app.ts'
import {Device, layerStash} from '#reads.ts'

import {Stash} from '#home/web.ts'
import {CaptureInput, droppedLink} from '#notes/shared.ts'

// The page reads drops, and has no share extension whose saves it hands over.
const layerDevice = Layer.succeed(Device, {
	activation: Stream.map(Stream.fromEventListener(window, 'online'), Function.constUndefined),
	discardShare: Function.constant(Effect.void),
	drop: Option.some((available: boolean) =>
		Stream.map(dropTarget('Drop a link to save', {available}), link => new CaptureInput(droppedLink(link)))
	),
	settleShares: Effect.succeed([]),
	// The browser sends the session with every picture it draws.
	thumbnail: Option.none()
})

mountPage(WallRoute, root =>
	Layer.provide(
		mountWeb(elements => StashApp(elements, Stash), Router.props(WallRoute), root),
		Layer.provideMerge(
			layerStash,
			Layer.mergeAll(layerDevice, layerWebShell('stash', {signIn: 'manual', snapshots: ['/']}))
		)
	)
)
