import {ByteSize, Effect, FileSystem, Layer, Path} from 'effect'

import {McpServer} from 'effect/ai'
import {HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {runApp} from '@deslop/runtime/server/cli'
import {GuestSessions} from '@deslop/runtime/server/guests'
import {layerHttp, layerMcp, layerRpc} from '@deslop/runtime/server/http'

import icon from './web/icon.svg'

import {PresenceRpcs} from '#presence/contract.ts'
import {visitorNotifications} from '#presence/notifications.ts'
import {Presence} from '#presence/server.ts'
import {profileResource} from '#profile/mcp-app.ts'
import {profileToolHandlers, profileTools} from '#profile/mcp.ts'

// The CV's own document, built beside the profile's so link previews and no-script readers see it.
const cvPage = layerHttp(
	Effect.gen(function* () {
		const html = yield* (yield* FileSystem.FileSystem).readFileString(
			(yield* Path.Path).join(import.meta.dirname, 'client', 'cv.html')
		)
		return [
			route.public(
				'GET',
				'/cv',
				Effect.succeed(
					HttpServerResponse.text(html, {
						contentType: 'text/html; charset=utf-8',
						headers: {'cache-control': 'no-cache'}
					})
				)
			)
		]
	})
)

runApp({
	icon,
	// Anyone may open the room's socket, and its largest frame, a join, is a few hundred bytes.
	maxFrameSize: ByteSize.kibibytes(4),
	routes: layerRpc({
		disableTracing: true,
		group: PresenceRpcs,
		handlers: PresenceRpcs.toLayer(
			Effect.gen(function* () {
				const presence = yield* Presence
				const guests = yield* GuestSessions
				return PresenceRpcs.of({
					'presence.join': (payload, options) =>
						presence.join(payload, options.client.id, guests.watch(options.headers)),
					'presence.move': (payload, options) => presence.move(payload, options.client.id),
					'presence.report': (payload, options) => presence.report(payload, options.client.id),
					// Only Gateway's admin reaches this: the owner's iPhone, live, never stored.
					'presence.watch': () => presence.looking
				})
			})
		)
	}).pipe(
		Layer.provide(GuestSessions.layer),
		Layer.merge(visitorNotifications),
		Layer.provide(Presence.layer),
		Layer.merge(cvPage),
		Layer.merge(
			layerMcp({
				instructions:
					'show_profile shows the public portfolio: current role, work history, projects, skills, education and the CV link.',
				registrations: McpServer.toolkit(profileTools).pipe(
					Layer.provide(profileToolHandlers),
					Layer.merge(profileResource)
				)
			})
		)
	)
})
