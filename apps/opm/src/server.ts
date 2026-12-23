import {Effect, Layer, Schema} from 'effect'

import {McpServer} from 'effect/ai'

import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp, layerRpc} from '@deslop/runtime/server/http'

import {RpcContracts} from '#contracts'

import icon from './icon.svg'

import {latestResource} from '#chapters/mcp-app.ts'
import {latestToolHandlers, latestTools} from '#chapters/mcp.ts'
import {chapterNotifications} from '#chapters/notifications.ts'
import {Chapters} from '#chapters/server.ts'
import {scans} from '#reader/server.ts'

const handlers = RpcContracts.toLayer(
	Effect.gen(function* () {
		const chapters = yield* Chapters
		return RpcContracts.of({
			'chapters.events': chapters.events,
			'chapters.manifest': chapters.manifest,
			'chapters.progress': chapters.progress,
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
		Layer.provide(Layer.provideMerge(Chapters.layer, Chapters.migrations))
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
