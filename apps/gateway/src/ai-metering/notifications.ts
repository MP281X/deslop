import {Array, Clock, Duration, Effect, Layer, Option, Schema, pipe} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import type {Tile} from '@deslop/components/wall'
import {Notice, NoticeId, layerNotifications} from '@deslop/runtime/server/notifications'
import {SessionId} from '@deslop/runtime/shared/auth'
import type {UserId} from '@deslop/runtime/shared/auth'
import {tilePath} from '@deslop/runtime/shared/wall'

import {AiMetering} from './server.ts'

import {AiProvider, PROVIDERS, keyTile} from '#ai-proxy/contract.ts'
import {ownerId} from '#github/server.ts'
import {Sessions} from '#sessions/server.ts'
import {browserOf, deviceOf} from '#sessions/shared.ts'
import {isTailnetAddress} from '#tailnet/server.ts'
import {appTiles} from '#wall/apps.ts'
import {MONTH_HOURS} from '#wall/shared.ts'

// A browser session made in the last day, wherever it signed in from.
export class NewSession extends Schema.Class<NewSession, {readonly brand: unique symbol}>('gateway/NewSession')({
	address: Schema.OptionFromNullOr(Schema.String),
	browser: Schema.String,
	id: SessionId
}) {}

export class RefusedKey extends Schema.Class<RefusedKey, {readonly brand: unique symbol}>('gateway/RefusedKey')({
	provider: AiProvider
}) {}

// How long a new browser sign-in stays news.
const NEW_SIGN_IN = Duration.days(1)

// What Gateway owes its owner now: apps that use far more than their usual, refused keys and sign-ins from outside the tailnet.
export function gatewayNotices(state: {
	readonly apps: readonly Tile[]
	readonly keys: readonly RefusedKey[]
	readonly sessions: readonly NewSession[]
}) {
	return [
		...pipe(
			state.apps,
			Array.filter(app => app.health === 'odd'),
			Array.map(app =>
				Notice.make({
					// The running amount stays here, so the day's calls never sound it again.
					body: Array.join([...Option.toArray(app.cause), `${app.figure} ${app.words}`], ' · '),
					id: NoticeId.make(`spend:${app.id}`),
					path: Option.some(tilePath(app.id)),
					reopen: Option.some(Duration.days(1)),
					thread: 'spend',
					title: `${app.name} uses far more AI than usual`
				})
			)
		),
		...Array.map(state.keys, key =>
			Notice.make({
				body: `Calls with it fail until you paste a new ${PROVIDERS[key.provider].name} key.`,
				id: NoticeId.make(`key:${key.provider}`),
				path: Option.some(tilePath(keyTile(key.provider))),
				thread: 'keys',
				title: `${PROVIDERS[key.provider].name} key stopped working`
			})
		),
		...pipe(
			state.sessions,
			Array.filter(session => Option.exists(session.address, address => !isTailnetAddress(address))),
			Array.map(session =>
				Notice.make({
					actions: Option.some('session'),
					body: 'Your account, outside the tailnet · not you? Sign it out.',
					except: Option.some(session.id),
					id: NoticeId.make(`session:${session.id}`),
					path: Option.some(tilePath(session.id)),
					subject: Option.some(session.id),
					thread: 'sessions',
					title: `New sign-in on ${Array.join(
						[browserOf(session.browser), ...Option.toArray(deviceOf(session.browser))],
						', '
					)}`
				})
			)
		)
	]
}

export const readState = Effect.fn('Notifications.readState')(function* (owner: UserId) {
	const sql = yield* SqlClient.SqlClient
	const now = yield* Clock.currentTimeMillis
	const keys = yield* SqlSchema.findAll({
		Request: Schema.Void,
		Result: RefusedKey,
		execute: () => sql`SELECT provider FROM ai_keys WHERE owner = ${owner} AND refusedCalls > 0`
	})()
	const sessions = yield* SqlSchema.findAll({
		Request: Schema.Void,
		Result: NewSession,
		execute: () => sql`SELECT id, address, browser FROM cookie_sessions
			WHERE userId = ${owner} AND createdAt >= ${now - Duration.toMillis(NEW_SIGN_IN)}`
	})()
	return {keys, sessions}
})

// Sign out on a notification ends the one session it tells of.
export const gatewayNotifications = Layer.unwrap(
	Effect.gen(function* () {
		const sessions = yield* Sessions
		const metering = yield* AiMetering
		const owner = yield* ownerId
		return layerNotifications({
			act: Effect.fnUntraced(function* (request) {
				if (request.action !== 'sign-out') return
				yield* sessions.remove(yield* Effect.fromOption(request.notice.subject))
			}),
			app: 'gateway',
			cooldown: '15 minutes',
			every: '30 seconds',
			read: () =>
				Effect.zipWith(readState(owner), metering.hours(owner, MONTH_HOURS), (state, calls) =>
					gatewayNotices({...state, apps: appTiles(calls)})
				)
		})
	})
)
