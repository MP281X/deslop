import {Effect, Layer, Schema} from 'effect'

import {McpServer} from 'effect/ai'

import {Apns, layerApnsClient} from '@deslop/runtime/server/apns'
import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp, layerRpc} from '@deslop/runtime/server/http'

import {RpcContracts} from '#contracts'

import {latestResource} from '#chapters/mcp-app.ts'
import {latestToolHandlers, latestTools} from '#chapters/mcp.ts'
import {Chapters} from '#chapters/server.ts'
import {Push} from '#push/server.ts'
import {scans} from '#reader/server.ts'
import icon from '#web/icon.svg'

const handlers = RpcContracts.toLayer(
	Effect.gen(function* () {
		const chapters = yield* Chapters
		const push = yield* Push
		return RpcContracts.of({
			'chapters.events': () => chapters.events,
			'chapters.manifest': chapters.manifest,
			'chapters.progress': () => chapters.progress,
			'chapters.repair': chapters.repair,
			'chapters.write': chapters.write,
			'push.register': push.register
		})
	})
)

runApp({
	icon,
	routes: layerRpc({group: RpcContracts, handlers}).pipe(
		Layer.merge(scans),
		Layer.merge(
			layerMcp({
				instructions:
					'latest_chapters shows the newest manga and webcomic chapters and which are new; mark_chapter marks one read or unread when the user asks.',
				registrations: McpServer.toolkit(latestTools).pipe(
					Layer.provide(latestToolHandlers),
					Layer.merge(latestResource)
				)
			})
		),
		Layer.provide(
			Chapters.layer.pipe(
				Layer.provideMerge(Push.layer),
				Layer.provide([Chapters.migrations, Layer.provide(Apns.layer, layerApnsClient)])
			)
		)
	),
	settings: {
		APNS_KEY_ID: {description: "The APNs signing key's id", flag: 'apns-key-id', schema: Schema.NonEmptyString},
		APNS_TEAM_ID: {
			description: 'The Apple team that owns the APNs key',
			flag: 'apns-team-id',
			schema: Schema.NonEmptyString
		}
	}
})
