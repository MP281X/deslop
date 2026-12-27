import {DateTime, Effect, Layer, Option, Stream} from 'effect'

import {PicturesScene} from '@deslop/components/widget'
import {runApp} from '@deslop/runtime/server/cli'
import {layerRpc} from '@deslop/runtime/server/http'
import {layerWidget, widgetOf} from '@deslop/runtime/server/widget'

import {RpcContracts} from '#contracts.ts'

import icon from './icon.svg'

import {chapterNotifications} from '#chapters/notifications.ts'
import {Chapters} from '#chapters/server.ts'
import {opmWidget} from '#chapters/widget.ts'
import {covers} from '#library/server.ts'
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

const widget = layerWidget(
	widgetOf(PicturesScene),
	Effect.map(Chapters, chapters =>
		Effect.gen(function* () {
			const shelf = yield* Effect.flatMap(Stream.runHead(chapters.events({held: Option.none()})), Effect.fromOption)
			const progress = yield* Effect.flatMap(Stream.runHead(chapters.progress), Effect.fromOption)
			return opmWidget(yield* Effect.fromOption(shelf.entries), progress, yield* DateTime.now)
		})
	)
)

runApp({
	icon,
	routes: layerRpc({group: RpcContracts, handlers}).pipe(
		Layer.merge(scans),
		Layer.merge(covers),
		Layer.merge(widget),
		Layer.merge(chapterNotifications),
		Layer.provide(Layer.provideMerge(Chapters.layer, Chapters.migrations))
	)
})
