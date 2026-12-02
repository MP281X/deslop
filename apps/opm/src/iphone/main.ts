import 'react-native/Libraries/Core/setUpXHR'

import {Native, NativeApp} from '@effect/ui-native'

import {Array, Effect, Layer} from 'effect'

import {Router} from 'effect/ui'
import type {View} from 'effect/ui'
import {setImageAsync} from 'expo-clipboard'
import {Directory, File, Paths} from 'expo-file-system'
import Linking from 'react-native/Libraries/Linking/Linking'
import Share from 'react-native/Libraries/Share/Share'

import {spotlight} from '@deslop/components/native/spotlight'
import {NativeTheme} from '@deslop/components/native/theme'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {completedFiles} from '@deslop/runtime/iphone/completed-files'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {OpmApp} from '#app'
import {OpmReads, layerOpm, ChapterTokens} from '#reads'
import {Workspace} from '#view'

import {linkScheme, tokens} from '#activities/view.ts'
import {drawingFor} from '#bookshelf/view.ts'
import type {ChapterLeaf, ReaderNeeds} from '#bookshelf/view.ts'
import {layerPageFiles} from '#downloads/screen.ts'
import {OpmRoute, chapterLink, targetOf} from '#library/screen.ts'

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

const indexed = Layer.provideMerge(
	spotlight(
		OpmRoute,
		Shell,
		isDeniedCause,
		OpmReads.useSync(reads => get => get(reads.liveChaptersAtom)),
		chapters =>
			Array.map(chapters, chapter => ({
				id: OpmRoute.print(OpmRoute.Library({search: {chapter: chapter.number, series: chapter.series}})),
				title: `Chapter ${chapter.number}`
			}))
	),
	layerOpm
)

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(OpmRoute)),
		Layer.provideMerge(indexed, Layer.mergeAll(Layer.succeed(ChapterTokens, tokens), layerShell, layerPages))
	)
)
