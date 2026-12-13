import {Layer, Schema} from 'effect'

import {McpServer} from 'effect/ai'

import {Apns, layerApnsClient} from '@deslop/runtime/server/apns'
import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp, layerRpc} from '@deslop/runtime/server/http'

import {RpcContracts} from '#contracts'

import {chaptersHandlers} from '#chapters/handlers.ts'
import {latestResource} from '#chapters/mcp-app.ts'
import {latestToolHandlers, latestTools} from '#chapters/mcp.ts'
import {Chapters} from '#chapters/server.ts'
import {pushHandlers} from '#push/handlers.ts'
import {Push} from '#push/server.ts'
import icon from '#web/icon.svg'

runApp({
	icon,
	routes: layerRpc({group: RpcContracts, handlers: Layer.merge(chaptersHandlers, pushHandlers)}).pipe(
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
