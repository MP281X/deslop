import {Array, Clock, DateTime, Duration, Effect, Layer, Option, Schema, Struct, pipe} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {Tile} from '@deslop/components/wall'
import {Notice, NoticeId, layerNotifications} from '@deslop/runtime/server/notifications'
import {AccountRefusal} from '@deslop/runtime/shared/ai'
import {SessionId} from '@deslop/runtime/shared/auth'
import type {UserId} from '@deslop/runtime/shared/auth'

import {AiMetering} from './server.ts'

import {AiProvider, PROVIDERS, REFUSALS, keyTile} from '#ai-proxy/contract.ts'
import {ownerId} from '#github/server.ts'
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
	lastStatus: AccountRefusal,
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
					path: Option.some(Tile.address(app.id)),
					reopen: Option.some(Duration.days(1)),
					thread: 'spend',
					title: `${app.name} uses far more AI than usual`
				})
			)
		),
		...Array.map(state.keys, key =>
			Notice.make({
				body: REFUSALS[key.lastStatus].cause(PROVIDERS[key.provider].name),
				id: NoticeId.make(`key:${key.provider}`),
				path: Option.some(Tile.address(keyTile(key.provider))),
				thread: 'keys',
				title: REFUSALS[key.lastStatus].title(PROVIDERS[key.provider].name)
			})
		),
		...pipe(
			state.sessions,
			Array.filter(session => Option.exists(session.address, address => !isTailnetAddress(address))),
			Array.map(session =>
				Notice.make({
					body: 'Your account, outside the tailnet · not you? Sign it out.',
					except: Option.some(session.id),
					id: NoticeId.make(`session:${session.id}`),
					path: Option.some(Tile.address(session.id)),
					thread: 'sessions',
					title: `New sign-in on ${pipe(
						[
							Option.getOrElse(browserOf(session.browser), () => ({name: 'Browser'})),
							...Option.toArray(deviceOf(session.browser))
						],
						Array.map(Struct.get('name')),
						Array.join(', ')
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
		execute: () => sql`SELECT lastStatus, provider FROM ai_keys WHERE owner = ${owner} AND refusedCalls > 0`
	})()
	const sessions = yield* SqlSchema.findAll({
		Request: Schema.Void,
		Result: NewSession,
		execute: () => sql`SELECT id, address, browser FROM cookie_sessions
			WHERE userId = ${owner} AND createdAt >= ${now - Duration.toMillis(NEW_SIGN_IN)}`
	})()
	return {keys, sessions}
})

export const gatewayNotifications = Layer.unwrap(
	Effect.gen(function* () {
		const metering = yield* AiMetering
		const owner = yield* ownerId
		return layerNotifications({
			cooldown: '15 minutes',
			every: '30 seconds',
			read: () =>
				Effect.map(
					Effect.all(
						{calls: metering.hours(owner, {hours: MONTH_HOURS}), now: DateTime.now, state: readState(owner)},
						{concurrency: 'unbounded'}
					),
					read => gatewayNotices({...read.state, apps: appTiles(read.calls, read.now)})
				)
		})
	})
)
