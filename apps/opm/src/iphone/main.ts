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

const files = completedFiles(
	{Directory, File, folder: 'pages', root: new Directory(Paths.cache, 'opm-offline')},
	{bytes: 512 * 1024 * 1024, fileBytes: 32 * 1024 * 1024, files: 512}
)
const layerPages = layerPageFiles(files)

const layerShell = layerIPhoneShell({
	link: chapterLink(variant.scheme),
	linkScheme: variant.scheme,
	name: 'opm',
	replace: route => Predicate.isNotUndefined(targetOf(route)),
	route: OpmRoute,
	snapshots: files.storage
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
