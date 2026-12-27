import {Layer, Predicate, MutableRef, Effect} from 'effect'

import {Digest} from 'effect/crypto'
import {Router} from 'effect/ui'
import {Directory, Paths} from 'expo-file-system'

import {registerPhone} from '@deslop/components/native/app'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {OpmApp} from '#app.ts'
import {layerOpm} from '#reads.ts'

import {OpmDirectory} from '#bookshelf/iphone.ts'
import {PageDevice} from '#chapters/shared.ts'
import {clearPages, pageDevice} from '#downloads/iphone.ts'
import {OpmRoute, targetOf} from '#library/screen.ts'

const root = new Directory(Paths.document, 'opm-offline')
const cleared = MutableRef.make(0)
const layerPages = Layer.provide(Layer.effect(PageDevice, pageDevice(root, cleared)), Digest.layerWebCrypto)

function isChapter(route: OpmRoute) {
	return Predicate.isNotUndefined(targetOf(route))
}

const layerShell = layerIPhoneShell({
	files: {
		clear: Effect.andThen(
			Effect.sync(() => MutableRef.increment(cleared)),
			clearPages(root)
		),
		folder: root.name
	},
	name: 'opm',
	notifications: true,
	reopens: isChapter,
	replace: isChapter,
	route: OpmRoute
})

registerPhone(
	elements => OpmApp(elements, OpmDirectory),
	Router.props(OpmRoute),
	app => Layer.provide(app, Layer.provideMerge(layerOpm, Layer.merge(layerShell, layerPages)))
)
