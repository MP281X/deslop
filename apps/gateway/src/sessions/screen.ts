import {Array, DateTime, HashSet, Option, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {agoOf, inZone} from '@deslop/components/format'
import {SessionId, UserId} from '@deslop/runtime/shared/auth'
import {ListedSession, SlotRequests} from '@deslop/runtime/shared/identity'

import {GatewayReadFailure, readValue} from '#reads'

import {browserOf, deviceOf} from './shared.ts'

export type SessionsRead = typeof SessionsRead.Type
export const SessionsRead = AsyncResult.Schema({error: GatewayReadFailure, success: Schema.Array(ListedSession)})
export type RequestsRead = typeof RequestsRead.Type
export const RequestsRead = AsyncResult.Schema({error: GatewayReadFailure, success: Schema.Array(SlotRequests)})

// Older sessions predate activity tracking. A sign-in is known, even when no app request was recorded.
export function sessionTime(session: ListedSession, now: DateTime.Utc) {
	const at = Option.getOrElse(session.lastActivityAt, () => session.createdAt)
	const signedIn = Option.isNone(session.lastActivityAt) || DateTime.Equivalence(at, session.createdAt)
	const age = agoOf(at, now)
	const label = signedIn ? 'Signed in' : 'Last active'
	return {
		label,
		short: age,
		spoken: `${label} ${age === 'Just now' ? 'just now' : age}`,
		value: `${inZone(at, 'day')} · ${inZone(at, 'minute')}`
	}
}

// The browser sessions of whoever is signed in, the one they are asked to end, with the messages that fill them.
export const sessionsFields = {
	// The session whose end failed, which its page says until another is chosen or asked to end.
	endFailed: Schema.OptionFromOptional(Schema.Struct({error: Schema.String, id: SessionId})),
	// The sessions whose end is on its way: each row waits in place until the read drops it or its end fails.
	endPending: Schema.HashSet(SessionId),
	ending: Schema.OptionFromOptional(SessionId),
	expanded: Schema.OptionFromOptional(SessionId),
	requests: RequestsRead,
	sessions: SessionsRead
}
export const sessionsMessages = {
	AskEndSession: {id: SessionId},
	CancelEndSession: {},
	EndSession: {id: SessionId},
	Requests: {result: RequestsRead, viewer: UserId},
	SessionEndFailed: {error: Schema.String, id: SessionId, viewer: UserId},
	SessionEnded: {viewer: UserId},
	Sessions: {result: SessionsRead, viewer: UserId},
	ToggleActivity: {id: SessionId}
}

export function isListed(sessions: SessionsRead, id: string) {
	return Option.exists(readValue(sessions), rows => Array.some(rows, session => session.id === id))
}

// A current session can sign out through the account menu only.
export function endable(sessions: SessionsRead, pending: HashSet.HashSet<SessionId>, id: SessionId) {
	if (!AsyncResult.isSuccess(sessions) || HashSet.has(pending, id)) return Option.none<ListedSession>()
	return Array.findFirst(sessions.value, session => session.id === id && !session.current)
}

export function endingOf(ending: Option.Option<SessionId>, sessions: SessionsRead, now: DateTime.Utc) {
	return pipe(
		ending,
		Option.flatMap(id =>
			Option.flatMap(readValue(sessions), rows =>
				Array.findFirst(rows, session => session.id === id && !session.current)
			)
		),
		Option.map(session => ({
			description: Array.join(
				[
					browserOf(session.browser),
					...Option.toArray(deviceOf(session.browser)),
					...Option.toArray(session.host),
					...Option.toArray(session.address),
					sessionTime(session, now).spoken
				],
				' · '
			),
			id: session.id
		}))
	)
}
