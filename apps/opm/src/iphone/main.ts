import {Layer, Predicate} from 'effect'

import {Router} from 'effect/ui'
import {Directory, File, Paths} from 'expo-file-system'

import {registerPhone} from '@deslop/components/native/app'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {OpmApp} from '#app.ts'
import {layerOpm} from '#reads.ts'

import {OpmDirectory} from '#bookshelf/iphone.ts'
import {PageDevice} from '#chapters/shared.ts'
import {clearPages, pageDevice} from '#downloads/iphone.ts'
import {OpmRoute, targetOf} from '#library/screen.ts'

const root = new Directory(Paths.document, 'opm-offline')
const layerPages = Layer.effect(PageDevice, pageDevice(root, new File(Paths.document, 'opm.snapshot.epoch')))

function isChapter(route: OpmRoute) {
	return Predicate.isNotUndefined(targetOf(route))
}

const layerShell = layerIPhoneShell({
	files: {clear: clearPages(root), folder: root.name},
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
