import {Layer, Predicate} from 'effect'

import {Router} from 'effect/ui'
import {Directory, File, Paths} from 'expo-file-system'

import {registerPhone} from '@deslop/components/native/app'
import {completedFiles} from '@deslop/runtime/iphone/completed-files'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {OpmApp} from '#app'
import {layerOpm, ChapterTokens} from '#reads'

import {OpmDirectory} from '#bookshelf/iphone.ts'
import {layerPageFiles} from '#downloads/screen.ts'
import {OpmRoute, chapterLink, targetOf} from '#library/screen.ts'
import {notifications} from '#push/iphone.ts'
import {variant} from '#push/shared.ts'

const root = new Directory(Paths.document, 'opm-offline')
const files = completedFiles(
	{Directory, File, epoch: new File(Paths.document, 'opm.snapshot.epoch'), folder: 'pages', root},
	{bytes: 512 * 1024 * 1024, fileBytes: 32 * 1024 * 1024, files: 512}
)
const layerPages = layerPageFiles(files)

const layerShell = layerIPhoneShell({
	files: {clear: files.clear, folder: root.name},

	link: chapterLink(variant.scheme),
	linkScheme: variant.scheme,
	name: 'opm',
	replace: route => Predicate.isNotUndefined(targetOf(route)),
	route: OpmRoute
})

registerPhone(
	elements => OpmApp(elements, OpmDirectory),
	Router.props(OpmRoute),
	app =>
		Layer.provide(
			app,
			Layer.provideMerge(layerOpm, Layer.mergeAll(Layer.succeed(ChapterTokens, notifications), layerShell, layerPages))
		)
)
