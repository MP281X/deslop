import {Effect, Layer} from 'effect'

import {runApp} from '@deslop/runtime/server/cli'
import {layerRpc} from '@deslop/runtime/server/http'

import {RpcContracts} from '#contracts.ts'

import icon from './icon.svg'

import {chapterNotifications} from '#chapters/notifications.ts'
import {Chapters} from '#chapters/server.ts'
import {scans} from '#reader/server.ts'

const handlers = RpcContracts.toLayer(
	Effect.gen(function* () {
		const chapters = yield* Chapters
		return RpcContracts.of({
			'chapters.events': chapters.events,
			'chapters.manifest': chapters.manifest,
			'chapters.progress': () => chapters.progress,
			'chapters.repair': chapters.repair,
			'chapters.write': chapters.write
		})
	})
)

runApp({
	icon,
	routes: layerRpc({group: RpcContracts, handlers}).pipe(
		Layer.merge(scans),
		Layer.merge(chapterNotifications),
		Layer.provide(Layer.provideMerge(Chapters.layer, Chapters.migrations))
	)
})
