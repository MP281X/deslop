import {ByteSize, Effect, Layer} from 'effect'

import {McpServer} from 'effect/ai'

import {runApp} from '@deslop/runtime/server/cli'
import {GuestSessions} from '@deslop/runtime/server/guests'
import {layerMcp, layerRpc} from '@deslop/runtime/server/http'

import icon from './web/icon.svg'

import {CommitRpcs} from '#commits/contract.ts'
import {Commits} from '#commits/server.ts'
import {PresenceRpcs} from '#presence/contract.ts'
import {visitorNotifications} from '#presence/notifications.ts'
import {Presence} from '#presence/server.ts'
import {pages} from '#profile/handlers.ts'
import {profileResource} from '#profile/mcp-app.ts'
import {profileToolHandlers, profileTools} from '#profile/mcp.ts'

const ROOM = PresenceRpcs.merge(CommitRpcs)

runApp({
	icon,
	// Anyone may open the room's socket, and its largest frame, a join, is a few hundred bytes.
	maxFrameSize: ByteSize.kibibytes(4),
	routes: layerRpc({
		disableTracing: true,
		group: ROOM,
		handlers: ROOM.toLayer(
			Effect.gen(function* () {
				const commits = yield* Commits
				const presence = yield* Presence
				const guests = yield* GuestSessions
				return ROOM.of({
					'commits.watch': () => commits.latest,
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
		Layer.provide(Commits.layer),
		Layer.merge(visitorNotifications),
		Layer.provide(Presence.layer),
		Layer.merge(pages),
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
