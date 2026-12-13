import {Effect, Layer, Option, Schema} from 'effect'

import {Router} from 'effect/ui'
import {Linking} from 'react-native'

import {registerPhone} from '@deslop/components/native/app'
import {activation} from '@deslop/runtime/iphone/notifications'
import {nativeSession} from '@deslop/runtime/iphone/session'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {StashApp} from '#app'
import type {ShareId} from '#reads'
import {Device, Refused, StashRoute, layerStash} from '#reads'

import {StashPhone} from '#home/iphone.ts'
import {StashNative} from '#media/iphone.ts'
import {NotesError} from '#notes/contract.ts'
import {atDevice} from '#notes/shared.ts'

// The phone opens posts in their apps, and hands over, resends or lets go of the saves the share extension queued; saves arrive only by share.
const layerDevice = Layer.succeed(Device, {
	activation,
	discardShare: Effect.fnUntraced(function* (id: ShareId) {
		return yield* atDevice('The share could not be deleted.', () => StashNative.discardShare(id))
	}),
	drop: Option.none(),
	openLink: Effect.fnUntraced(function* (url: string) {
		yield* atDevice('The link could not be opened.', () => Linking.openURL(url))
	}),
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

// The share extension reads the session this module keeps, so the shell signs in to it, and an app that cannot reach Auth is still signed out here.
const layerShell = layerIPhoneShell({
	keepView: true,
	name: 'stash',
	notifications: true,
	replace: StashRoute.isAnyOf(['Tag', 'Article']),
	route: StashRoute,
	store: nativeSession(StashNative)
})

registerPhone(
	elements => StashApp(elements, StashPhone),
	Router.props(StashRoute),
	app => Layer.provide(app, Layer.provideMerge(layerStash, Layer.merge(layerDevice, layerShell)))
)
