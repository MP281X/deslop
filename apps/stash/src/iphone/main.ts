import {Effect, Layer, Option, Schema} from 'effect'

import {Router} from 'effect/ui'

import {registerPhone} from '@deslop/components/native/app'
import {isTileOpen} from '@deslop/runtime/client/wall'
import {activation} from '@deslop/runtime/iphone/notifications'
import {nativeSession} from '@deslop/runtime/iphone/session'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'
import {WallRoute} from '@deslop/runtime/shared/wall'

import {StashApp} from '#app.ts'
import type {ShareId} from '#reads.ts'
import {Device, Refused, layerStash} from '#reads.ts'

import {StashPhone} from '#home/iphone.ts'
import {StashNative} from '#media/iphone.ts'
import {NotesError} from '#notes/contract.ts'
import {atDevice} from '#notes/shared.ts'

// The phone hands over, resends or lets go of the saves the share extension queued; saves arrive only by share.
const layerDevice = Layer.succeed(Device, {
	activation,
	discardShare: Effect.fnUntraced(function* (id: ShareId) {
		return yield* atDevice('The share could not be deleted.', () => StashNative.discardShare(id))
	}),
	drop: Option.none(),
	savePhoto: Option.none(),
	settleShares: Effect.flatMap(atDevice('Queued shares could not be sent.', StashNative.settleShares), reply =>
		Effect.mapError(Schema.decodeUnknownEffect(Schema.Array(Refused))(reply), cause =>
			NotesError.make({cause: Option.some(cause), message: 'Queued shares could not be read.', reason: Option.none()})
		)
	),
	// The picture view has no session, so Stash's pictures are fetched here with it and drawn from the caches.
	thumbnail: Option.some((path: string) =>
		atDevice('The picture could not be kept.', () => StashNative.thumbnail(path))
	)
})

// The share extension reads the session this module keeps, so the shell signs in to it, and an app that cannot reach Gateway is still signed out here.
const layerShell = layerIPhoneShell({
	name: 'stash',
	notifications: true,
	replace: isTileOpen,
	route: WallRoute,
	store: nativeSession(StashNative)
})

registerPhone(
	elements => StashApp(elements, StashPhone),
	Router.props(WallRoute),
	app => Layer.provide(app, Layer.provideMerge(layerStash, Layer.merge(layerDevice, layerShell)))
)
