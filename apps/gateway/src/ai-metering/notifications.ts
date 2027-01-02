import {Array, Cache, Clock, Duration, Effect, Exit, Layer, Option, Schema, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {appTitle} from '@deslop/components/components'
import {Tile} from '@deslop/components/wall'
import {isTailnetAddress} from '@deslop/runtime/server/machine'
import {Notice, NoticeId, layerNotifications} from '@deslop/runtime/server/notifications'
import {AccountRefusal} from '@deslop/runtime/shared/ai'
import {SessionId} from '@deslop/runtime/shared/auth'
import type {UserId} from '@deslop/runtime/shared/auth'

import type {AiHour} from './contract.ts'
import {AiMetering} from './server.ts'

import {AiProvider, PROVIDERS, REFUSALS, keyTile} from '#ai-proxy/contract.ts'
import {ownerId} from '#github/server.ts'
import {browserOf, deviceOf} from '#sessions/shared.ts'
import {spendOf} from '#wall/apps.ts'
import {MONTH_HOURS, byApp, spendText} from '#wall/shared.ts'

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

export function spendNotices(calls: readonly AiHour[]) {
	return pipe(
		calls,
		byApp,
		Array.flatMap(app => {
			const spend = spendOf(app.calls)
			if (!spend.odd) return []
			return [
				Notice.make({
					// The running amount stays here, so the day's calls never sound it again.
					body: Array.join(
						[
							`${spendText(spend.day)} in 24h`,
							...Option.toArray(Option.map(spend.multiple, times => `${times} its usual`))
						],
						' · '
					),
					id: NoticeId.make(`spend:${app.name}`),
					path: Option.some(Tile.address(app.name)),
					reopen: Option.some(Duration.days(1)),
					thread: 'spend',
					title: `${appTitle(app.name)} uses far more AI than usual`
				})
			]
		})
	)
}

// Refused keys and live sign-ins from outside the tailnet.
export function gatewayNotices(state: {
	readonly keys: readonly RefusedKey[]
	readonly sessions: readonly NewSession[]
}) {
	return [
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
			WHERE userId = ${owner} AND expiresAt > ${now} AND createdAt >= ${now - Duration.toMillis(NEW_SIGN_IN)}`
	})()
	return {keys, sessions}
})

export const gatewayNotifications = Layer.unwrap(
	Effect.gen(function* () {
		const metering = yield* AiMetering
		const owner = yield* ownerId
		// A saved call wakes delivery. Otherwise only a clock-hour boundary changes spend;
		// the sign-in, refusal and delivery retries keep their short interval.
		const spend = yield* Cache.makeWith(
			(_hour: number) => Effect.map(metering.hours(owner, {hours: MONTH_HOURS}), spendNotices),
			{capacity: 1, timeToLive: exit => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero)}
		)
		return layerNotifications({
			access: 'admin',
			cooldown: '15 minutes',
			every: '30 seconds',
			read: Effect.gen(function* () {
				const hour = Math.floor((yield* Clock.currentTimeMillis) / Duration.toMillis(Duration.hours(1)))
				const apps = yield* Cache.get(spend, hour)
				return [...apps, ...gatewayNotices(yield* readState(owner))]
			}),
			when: (yield* Reactivity.Reactivity).stream({aiUsage: [owner]}, Cache.invalidateAll(spend))
		})
	})
)
