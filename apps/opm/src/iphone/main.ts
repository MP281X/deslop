import 'react-native/Libraries/Core/setUpXHR'

import {Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {Native, NativeApp} from '@effect/ui-native'

import {Effect, Layer} from 'effect'

import {setImageAsync} from 'expo-clipboard'
import {Directory, File, Paths} from 'expo-file-system'
import Linking from 'react-native/Libraries/Linking/Linking'
import Share from 'react-native/Libraries/Share/Share'

import {NativeTheme} from '@deslop/components/native/theme'
import {completedFiles} from '@deslop/runtime/iphone/completed-files'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {OpmApp} from '#app'
import {layerOpm, ChapterTokens} from '#reads'
import {Workspace} from '#view'

import {drawingFor} from '#bookshelf/view.ts'
import type {ChapterLeaf, ReaderNeeds} from '#bookshelf/view.ts'
import {layerPageFiles} from '#downloads/screen.ts'
import {OpmRoute, chapterLink, targetOf} from '#library/screen.ts'
import {linkScheme, tokens} from '#push/view.ts'

const App = OpmApp(Native.vocabulary, (h, screen) =>
	NativeTheme(h, scheme =>
		Workspace<Native.H<never>, ChapterLeaf, View.Content<never, ReaderNeeds>>(h, screen, drawingFor(scheme))
	)
)

const files = completedFiles(
	{Directory, File, folder: 'pages', root: new Directory(Paths.cache, 'opm-offline')},
	{bytes: 512 * 1024 * 1024, fileBytes: 32 * 1024 * 1024, files: 512}
)
const layerPages = layerPageFiles(files, {
	copy: setImageAsync,
	reopenDefault: Effect.map(
		Effect.promise(() => Linking.getInitialURL()),
		url => url === null
	),
	share: uri => Share.share({url: uri})
})

const layerShell = layerIPhoneShell({
	link: chapterLink(linkScheme),
	linkScheme,
	name: 'opm',
	replace: route => targetOf(route) !== undefined,
	route: OpmRoute,
	snapshots: files.storage
})

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(OpmRoute)),
		Layer.provideMerge(layerOpm, Layer.mergeAll(Layer.succeed(ChapterTokens, tokens), layerShell, layerPages))
	)
)
