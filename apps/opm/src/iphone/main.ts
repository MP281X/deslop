// oxlint-disable-next-line import/no-unassigned-import -- Effect UI native skips React Native's renderer, so iPhone code starts its XHR itself.
import 'react-native/Libraries/Core/setUpXHR'

import {Native, NativeApp} from '@effect/ui-native'

import {Effect, Layer} from 'effect'

import type {AtomRegistry} from 'effect/reactivity'
import {Router} from 'effect/ui'
import {Directory, File, Paths} from 'expo-file-system'
import Linking from 'react-native/Libraries/Linking/Linking'

import {NativeTheme} from '@deslop/components/native/theme'
import {completedFiles} from '@deslop/runtime/iphone/completed-files'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {OpmApp} from '#app'
import type {OpmReads} from '#reads'
import {layerOpm, ChapterTokens} from '#reads'

import {linkScheme, tokens} from '#activities/iphone.ts'
import {OpmDuo} from '#bookshelf/iphone.ts'
import {layerPageFiles} from '#downloads/screen.ts'
import {OpmRoute, chapterLink, targetOf} from '#library/screen.ts'

const App = OpmApp(Native.vocabulary, (h, screen) =>
	NativeTheme<never, AtomRegistry.AtomRegistry | OpmReads>(h, scheme => OpmDuo(h, screen, scheme))
)

const files = completedFiles(
	{Directory, File, folder: 'pages', root: new Directory(Paths.cache, 'opm-offline')},
	{bytes: 512 * 1024 * 1024, fileBytes: 32 * 1024 * 1024, files: 512}
)
const layerPages = layerPageFiles(files, {
	reopenDefault: Effect.map(
		Effect.promise(() => Linking.getInitialURL()),
		url => url === null
	)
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
