import {Array, Clock, Duration, Effect, Layer, Option, Schema, Stream, String, pipe} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {figureText, usdFigure} from '@deslop/components/format'
import {Notice, NoticeId, layerNotifications} from '@deslop/runtime/server/notifications'
import {SessionId, UserId} from '@deslop/runtime/shared/auth'

import {AiProvider, PROVIDERS} from '#ai-proxy/contract.ts'
import {Sessions} from '#sessions/server.ts'
import {browserOf, deviceOf} from '#sessions/shared.ts'
import {isTailnetAddress} from '#tailnet/server.ts'

// Compare the last hour to the previous day's hourly average. Use only priced calls, including final provider estimates.
export function unusualSpend(recent: number, previous: number) {
	return recent >= 5 && recent > (3 * previous) / 24
}

// The last hour of priced spend against the day before, with what spent most of it.
export class Spend extends Schema.Class<Spend, {readonly brand: unique symbol}>('gateway/Spend')({
	app: Schema.OptionFromNullOr(Schema.String),
	estimated: Schema.BooleanFromBit,
	owner: UserId,
	previous: Schema.Finite,
	provider: Schema.OptionFromNullOr(AiProvider),
	recent: Schema.Finite
}) {}

// A browser session made in the last day, wherever it signed in from.
export class NewSession extends Schema.Class<NewSession, {readonly brand: unique symbol}>('gateway/NewSession')({
	address: Schema.OptionFromNullOr(Schema.String),
	browser: Schema.String,
	id: SessionId,
	userId: UserId
}) {}

export class RefusedKey extends Schema.Class<RefusedKey, {readonly brand: unique symbol}>('gateway/RefusedKey')({
	owner: UserId,
	provider: AiProvider
}) {}

// How long a new browser sign-in stays news.
const NEW_SIGN_IN = Duration.days(1)

// What Gateway owes its owner now: a spending spike, refused keys and sign-ins from outside the tailnet.
export function gatewayNotices(state: {
	readonly keys: readonly RefusedKey[]
	readonly sessions: readonly NewSession[]
	readonly spend: readonly Spend[]
}) {
	return [
		...pipe(
			state.spend,
			Array.filter(row => unusualSpend(row.recent, row.previous)),
			Array.map(row => {
				const usual = row.previous / 24
				const what = Array.getSomes([
					Option.map(row.provider, provider => `mostly ${PROVIDERS[provider].name}`),
					Option.map(row.app, app => `called by ${String.capitalize(app)}`)
				])
				return Notice.make({
					body: Array.join(
						[
							`${row.estimated ? '~' : ''}${figureText(usdFigure(row.recent))} in the last hour`,
							usual > 0 ? `${Math.floor(row.recent / usual)}× your usual` : 'above your usual',
							...what
						],
						' · '
					),
					id: NoticeId.make('spend'),
					// The spend over the day the spike is in.
					path: Option.some('/?range=24h'),
					reopen: Option.some(Duration.hours(3)),
					thread: 'spend',
					// The running amount stays in the body, so the hour's calls never sound it again.
					title: 'Unusual AI spend'
				})
			})
		),
		...Array.map(state.keys, key =>
			Notice.make({
				body: `Calls with it fail until you paste a new ${PROVIDERS[key.provider].name} key.`,
				id: NoticeId.make(`key:${key.provider}`),
				path: Option.some('/'),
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
					path: Option.some('/'),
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

const readState = Effect.fnUntraced(function* (owners: readonly UserId[]) {
	const sql = yield* SqlClient.SqlClient
	const now = yield* Clock.currentTimeMillis
	const since = now - 3_600_000
	const spend = yield* SqlSchema.findAll({
		Request: Schema.Void,
		Result: Spend,
		execute: () => sql`WITH calls AS (
				SELECT * FROM ai_calls WHERE owner IN ${sql.in(owners)} AND at >= ${since - 86_400_000} AND at <= ${now}
				AND costKnown AND spendSource IN ('balance', 'byok', 'openai')
			), lead AS (
				SELECT owner, provider, app, row_number() OVER (PARTITION BY owner ORDER BY total(costUsd) DESC) AS position
				FROM calls WHERE at >= ${since} GROUP BY owner, provider, app
			)
			SELECT calls.owner, max(estimated) AS estimated, total(costUsd) FILTER (WHERE at >= ${since}) AS recent,
				total(costUsd) FILTER (WHERE at < ${since}) AS previous, lead.provider, lead.app
			FROM calls LEFT JOIN lead ON lead.owner = calls.owner AND lead.position = 1 GROUP BY calls.owner`
	})()
	const keys = yield* SqlSchema.findAll({
		Request: Schema.Void,
		Result: RefusedKey,
		execute: () =>
			sql`SELECT owner, provider FROM ai_keys WHERE owner IN ${sql.in(owners)} AND lastStatus IN (401, 403)`
	})()
	// One waiting for Undo keeps its notice, so its owner can still end it for good.
	const sessions = yield* SqlSchema.findAll({
		Request: Schema.Void,
		Result: NewSession,
		execute: () => sql`SELECT id, userId, address, browser FROM (
				SELECT id, userId, address, browser, createdAt FROM cookie_sessions
				UNION ALL SELECT id, userId, address, browser, createdAt FROM revoked_sessions WHERE deleteAt > ${now}
			) WHERE userId IN ${sql.in(owners)} AND createdAt >= ${now - Duration.toMillis(NEW_SIGN_IN)}`
	})()
	return {keys, sessions, spend}
})

// Sign out on a notification ends the one session it tells of.
export const gatewayNotifications = Layer.unwrap(
	Effect.gen(function* () {
		const sessions = yield* Sessions
		return layerNotifications({
			act: Effect.fnUntraced(function* (request) {
				if (request.action !== 'sign-out') return
				yield* sessions.remove(yield* Effect.fromOption(request.notice.subject))
			}),
			app: 'gateway',
			cooldown: '15 minutes',
			events: Stream.tick('30 seconds'),
			read: owners => Effect.map(readState(owners), gatewayNotices)
		})
	})
)
